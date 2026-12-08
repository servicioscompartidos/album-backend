# Despliegue de album (backend + frontend)

Runbook para poner en marcha y operar los ambientes de **pruebas** y **producción**. Está escrito para alguien que nunca vio el proyecto. Se basa en la guía de despliegue reutilizable de la empresa (GitHub Actions → runner self-hosted → Portainer); acá está lo propio de album.

## 1. Cómo fluye un cambio

```
 dev (se prueba en local)  ──PR──►  main  ──merge──►  deploy a PRUEBAS  ──si queda sano──►  deploy a PRODUCCIÓN
```

- **`dev`** es la rama de trabajo. **El CI no corre sobre ella**: se prueba en local (`pnpm dev`, `pnpm test`, `pnpm test:e2e`).
- **`main`** es la única rama que mira el CI. Pruebas y producción no son ramas: son dos **GitHub Environments** y dos stacks de Portainer por repo, los dos desde `main`.

En cada repo (`album-backend` y `album-frontend`), el workflow `ci-cd`:
1. En cada PR a `main`: corre las pruebas y el build de Docker (sin publicar nada).
2. En cada merge (push) a `main`: el job `deploy-pruebas` despliega en pruebas; si termina bien, `deploy-prod` despliega **el mismo commit** en producción. Si pruebas falla, producción no se toca. Cada deploy corre en el **runner self-hosted**, dispara el **webhook de Portainer** del ambiente y espera a que el contenedor nuevo responda:
   - Backend: `GET /api/health/live` con un `uptimeSeconds` menor que el tiempo desde el webhook.
   - Frontend: `/version.json` con un `builtAt` posterior al webhook, y después `/api/health/live` a través de nginx (confirma que el proxy llega al backend).

Los pasos del deploy están en `.github/workflows/deploy.yml` (reutilizable, recibe el ambiente); `ci-cd.yml` lo llama dos veces.

Portainer clona el repo y buildea en el servidor: no hay registry de imágenes.

## 2. Qué corre en cada ambiente

| Stack de Portainer | Repo | Reference | Servicios |
|---|---|---|---|
| `album-backend-pruebas` | `album-backend` | `refs/heads/main` | `postgres`, `migrator` (corre las migraciones y termina), `backend` |
| `album-frontend-pruebas` | `album-frontend` | `refs/heads/main` | `frontend` (nginx) |
| `album-backend-prod` | `album-backend` | `refs/heads/main` | `postgres`, `migrator`, `backend` |
| `album-frontend-prod` | `album-frontend` | `refs/heads/main` | `frontend` (nginx) |

- Los cuatro usan la reference `refs/heads/main` y el compose path **`compose.deploy.yaml`**. Lo que cambia entre pruebas y producción son las variables del stack.
- El stack del backend crea la red `album-<APP_ENV>-net`; el del frontend se une a ella (red externa) y le pasa `/api` a `backend:3000`. **Por eso el stack del backend de un ambiente se crea antes que el del frontend.**
- Portainer prefija los volúmenes con el nombre del stack: la base (`pgdata`) y las fotos (`uploads`) de pruebas y de producción quedan separadas.
- PostgreSQL no publica puerto. El backend publica el suyo (lo usa el runner para el health); el frontend publica el puerto por el que entran los usuarios.

## 3. Valores por completar

| Dato | Pruebas | Producción |
|---|---|---|
| Host de Portainer | `<https://host:9443>` | `<igual u otro>` |
| Puerto publicado del backend (`BACKEND_HOST_PORT`) | `<p. ej. 3101>` | `<p. ej. 3001>` |
| Puerto publicado del frontend (`FRONTEND_HOST_PORT`) | `<p. ej. 8181>` | **`10076`** (definido) |
| URL pública del frontend (`PUBLIC_BASE_URL`, `FRONTEND_URL`) | `<http://host:8181>` | `<http://host:10076>` o el dominio que se defina |
| URL del health del backend (`BACKEND_HEALTH_URL`) | `<http://host:3101/api/health/live>` | `<http://host:3001/api/health/live>` |

> Pendiente de decidir (ver el contexto del proyecto): si los celulares entran solo por la red interna o también desde afuera, y con qué dominio y HTTPS.

## 4. Puesta en marcha (una sola vez)

### 4.1 Repos de GitHub
1. Crear los repos `album-backend` y `album-frontend` en GitHub (privados).
2. Hecho: `https://github.com/servicioscompartidos/album-backend` y `https://github.com/servicioscompartidos/album-frontend`, con `main` y `dev`.

### 4.2 Protección de ramas
En cada repo, Settings → Branches (o Rulesets), para `main` (`dev` no tiene CI: no se le exigen checks):
- Exigir PR para mergear.
- Exigir los checks:
  - `album-backend`: `test`, `docker (backend)`, `docker (migrator)`.
  - `album-frontend`: `test`, `docker`.

### 4.3 Environments de GitHub
En **cada repo**, Settings → Environments → crear **`pruebas`** y **`prod`** (los nombres tienen que ser exactamente esos: son los que usa `ci-cd.yml`).

| Repo | Tipo | Nombre | Valor en `pruebas` | Valor en `prod` |
|---|---|---|---|---|
| ambos | Secreto | `PORTAINER_WEBHOOK_URL` | Webhook del stack `album-<repo>-pruebas` | Webhook del stack `album-<repo>-prod` |
| `album-backend` | Variable | `BACKEND_HEALTH_URL` | `http://<host>:3101/api/health/live` | `http://<host>:3001/api/health/live` |
| `album-frontend` | Variable | `FRONTEND_URL` | `http://<host>:8181` | `http://<host>:10076` (o el dominio de prod) |
| ambos | Variable (opcional) | `PORTAINER_TLS_INSECURE` | `false` solo si Portainer tiene certificado válido | ídem |

El deploy a producción es automático después de pruebas. Si algún día se quiere un control manual, activar *Required reviewers* en el environment **`prod`**: el deploy a producción esperará la aprobación de alguien.

> Los deploys corren en cada push a `main` y con **Run workflow** sobre `main`. **Run workflow** tiene la opción *Desplegar solo en pruebas*, para no tocar producción (sirve en la verificación inicial). Nunca corren en un PR ni sobre `dev`.

### 4.4 Runner self-hosted
Un Linux de la red interna que llegue a Portainer y a los puertos publicados de los stacks (puede ser el mismo host de Docker), con `bash`, `curl` y salida HTTPS a `github.com` y `*.actions.githubusercontent.com`.
1. Lo ideal es registrarlo a nivel de **organización** (sirve a los dos repos): Settings de la org → Actions → Runners → New runner (Linux x64). Si no, uno por repo.
2. En `./config.sh` agregar `--labels portainer`.
3. Instalar como servicio: `sudo ./svc.sh install && sudo ./svc.sh start`.

Si la organización ya tiene un runner con el label `portainer` (de otro proyecto), se reutiliza.

### 4.5 Stacks de Portainer
Environment de tipo **Docker standalone** (Swarm ignora `build:`), con Docker Compose 2.17 o superior (`docker compose version`).

Para cada uno de los cuatro stacks de la sección 2, **en este orden: backend de pruebas, frontend de pruebas, backend de producción, frontend de producción**:
1. Stacks → **Add stack** → **Repository**.
2. URL del repo, reference según la tabla, compose path `compose.deploy.yaml`.
3. Autenticación: un **PAT fine-grained** de GitHub con solo lectura de *Contents* de ese repo.
4. **GitOps updates** → activar → Mechanism **Webhook** → copiar la URL (va al secreto `PORTAINER_WEBHOOK_URL` del environment de GitHub que corresponde).
5. **Environment variables**: cargar las de la sección 5.
6. Deploy.


### 4.6 Verificación inicial
1. Desde el servidor del runner, disparar cada webhook a mano: `curl -k -X POST "<webhook>"`. En Portainer, el stack se redespliega y la imagen (`album-backend:pruebas`, etc.) tiene fecha nueva.
2. Abrir `<URL del frontend>/estado`: tiene que decir "API en línea" y la base "ok". En pruebas se ve la franja "Ambiente de pruebas".
3. En GitHub, Actions → `ci-cd` → **Run workflow** sobre `main` en cada repo (primero el backend): una vez con *Desplegar solo en pruebas* y, cuando pruebas esté bien, otra sin marcarla. Todos los jobs en verde.

## 5. Variables de cada stack de Portainer

### Backend (`album-backend-pruebas` y `album-backend-prod`)
`NODE_ENV`, `PORT`, `TRUST_PROXY`, `UPLOADS_DIR` y `DATABASE_URL` ya están fijos en el compose: no se cargan.

| Variable | Obligatoria | Pruebas | Producción |
|---|---|---|---|
| `APP_ENV` | Sí | `pruebas` | `prod` |
| `BACKEND_HOST_PORT` | Sí | `3101` | `3001` |
| `POSTGRES_USER` | Sí | `album` | `album` |
| `POSTGRES_PASSWORD` | Sí | clave de pruebas | clave fuerte, **distinta** |
| `POSTGRES_DB` | Sí | `album_pruebas` | `album_prod` |
| `SESSION_SECRET` | Sí (mínimo 32 caracteres) | uno propio | otro distinto |
| `PUBLIC_BASE_URL` | Sí | URL del frontend de pruebas (`http://<host>:8181`) | URL del frontend de prod (`http://<host>:10076` o el dominio) |
| `CORS_ORIGINS` | Sí | igual que `PUBLIC_BASE_URL` | igual que `PUBLIC_BASE_URL` |
| `ADMIN_INITIAL_USERNAME` | Sí (mínimo 3) | `admin` | el que se defina |
| `ADMIN_INITIAL_PASSWORD` | Sí (mínimo 8) | clave de pruebas | clave fuerte |
| `LOG_LEVEL` | No (`info`) | `info` o `debug` | `info` |
| `MAX_PHOTOS_PER_UPLOAD` | No (`4`) | `4` | `4` |
| `SEED` | No (`false`) | `false` (`true` solo para cargar datos de prueba) | `false`, siempre |

- `PUBLIC_BASE_URL` es la URL a la que apuntan los QR: tiene que ser la del frontend **de ese ambiente**.
- `POSTGRES_PASSWORD` solo con letras, números, `-` y `_` (va dentro de una URL de conexión).
- Las credenciales de PostgreSQL quedan fijadas **la primera vez** que se crea el volumen `pgdata`: cambiarlas después en el stack no cambia la base existente.
- Para generar `SESSION_SECRET`: `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`.

### Frontend (`album-frontend-pruebas` y `album-frontend-prod`)

| Variable | Obligatoria | Pruebas | Producción |
|---|---|---|---|
| `APP_ENV` | Sí (el contenedor no arranca si no es `pruebas` o `prod`) | `pruebas` | `prod` |
| `FRONTEND_HOST_PORT` | Sí | `8181` | `10076` |
| `BACKEND_UPSTREAM` | No (`http://backend:3000`) | sin cargar | sin cargar |

Los cuatro puertos publicados tienen que ser distintos entre sí si los stacks comparten host.

## 6. Operación diaria

| Acción | Cómo |
|---|---|
| Probar un cambio | En `dev`, en local: `pnpm dev`, `pnpm test` (y `pnpm test:e2e` en el frontend). |
| Publicar | PR de `dev` a `main` (corren `test` y `docker`) → merge → se despliega en pruebas y, si queda sano, en producción. |
| Desplegar solo en pruebas | Actions → `ci-cd` → **Run workflow** sobre `main` con *Desplegar solo en pruebas*. |
| Ver el estado de un deploy | Actions → `ci-cd` → jobs `deploy-pruebas` y `deploy-prod`. |
| Falló el deploy del backend | Portainer → stack → logs de `migrator` (migración rota) y de `backend` (arranque, variables faltantes). |
| Falló el deploy del frontend | Logs de `frontend`. Si `/version.json` es nuevo pero `/api/health/live` falla, el backend de ese ambiente está caído o la red no existe. |
| Redesplegar sin cambios | Portainer → stack → **Pull and redeploy** (en Portainer CE el webhook solo redespliega si hay un commit nuevo). |
| Rollback | `git revert` del commit en `main` → el pipeline despliega la versión anterior. Urgente: editar el stack con otra reference (tag o commit) y **Pull and redeploy**. Ojo: un rollback **no deshace migraciones** de base ya aplicadas. |
| Rotar un webhook | Regenerarlo en Portainer y actualizar el secreto `PORTAINER_WEBHOOK_URL` del environment. |
| Cargar datos de prueba | Solo en pruebas: variable `SEED=true` en el stack del backend, **Pull and redeploy**, y volver a `false`. En producción, nunca. |

## 7. Respaldo de producción (recomendado)

Las fotos viven en el volumen `uploads` y los datos en `pgdata`. **Borrar el stack marcando "remove volumes" borra todas las fotos y la base.**

- **Base**, todos los días, desde el host de Docker:
  ```bash
  docker exec album-backend-prod-postgres-1 \
    pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > /respaldos/album-$(date +%F).dump
  ```
  (El nombre del contenedor depende de Portainer; verificarlo con `docker ps`.)
- **Fotos**, copia del volumen:
  ```bash
  docker run --rm -v album-backend-prod_uploads:/data:ro -v /respaldos:/out alpine \
    tar czf /out/uploads-$(date +%F).tgz -C /data .
  ```
- Guardar los respaldos fuera del servidor y probar una restauración en pruebas al menos una vez.

## 8. Problemas conocidos

- **Portainer CE no redespliega sin commit nuevo:** un "Run workflow" manual sin cambios deja el job `deploy-pruebas` en rojo por timeout (y `deploy-prod` no corre). Es esperado; usar **Pull and redeploy**.
- **Sin `pull_policy: build`** compose reutiliza la imagen vieja. Los compose de album ya lo tienen.
- **Dos ambientes en el mismo host:** las imágenes llevan el ambiente en el tag (`album-backend:pruebas`, `album-backend:prod`) y las redes en el nombre (`album-pruebas-net`, `album-prod-net`) para no pisarse. Los puertos publicados tienen que ser distintos.
- **"network album-<ambiente>-net not found"** al crear el stack del frontend: falta crear antes el stack del backend de ese ambiente.
- **nginx sin backend:** el frontend arranca igual y `/api` responde 502 hasta que el backend aparezca; no hace falta reiniciarlo.
- **`$` y `$$` en el compose:** `${VAR}` lo resuelve Portainer al levantar el stack; `$$VAR` lo resuelve el shell dentro del contenedor (se usa en `command` y `healthcheck`).
- **Webhook lento:** Portainer responde cuando termina el build; el job tolera el timeout del `curl` y confirma con el health.
- **Certificado autofirmado de Portainer:** por eso el `--insecure` por defecto (`PORTAINER_TLS_INSECURE`).
- **Variables obligatorias:** si falta una, el stack no levanta y Portainer muestra el mensaje del compose (`${VAR:?...}`).
- **Relojes sincronizados:** el deploy del frontend compara `builtAt` (reloj del host de Portainer) con el reloj del runner. Si son máquinas distintas, las dos tienen que tener NTP.
- **HTTPS delante de nginx:** si se pone un proxy TLS adelante del contenedor del frontend, nginx hoy manda `X-Forwarded-Proto: http` y las cookies `Secure` del backend van a fallar. Cuando se defina la infraestructura de HTTPS hay que pasar el header del proxy externo (cambio de contrato entre backend y frontend).
- **`APP_ENV` del frontend mal escrito** (por ejemplo `produccion`): el contenedor sale con error a propósito, para no servir un ambiente equivocado. Revisar los logs del stack.
