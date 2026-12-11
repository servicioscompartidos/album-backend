# Despliegue de album (backend + frontend)

Runbook para poner en marcha y operar **producción**. Sigue la guía de despliegue de la empresa (*Despliegue automático: GitHub Actions → self-hosted runner → Portainer*): Portainer está en la red interna, GitHub no lo alcanza y no hay registry de imágenes. Portainer clona el repo y buildea; el deploy lo dispara un **self-hosted runner** dentro de la red llamando al webhook del stack.

Hay un solo ambiente en el servidor: producción. Lo demás se prueba en local (rama `dev`).

## Valores de este proyecto

| Marcador de la guía | `album-backend` | `album-frontend` |
|---|---|---|
| `<RAMA_PROD>` | `main` | `main` |
| `<RAMAS_PR>` | `main` (`dev` se prueba en local, sin CI) | `main` |
| `<WORKFLOW>` | `.github/workflows/ci-cd.yml` | `.github/workflows/ci-cd.yml` |
| `<COMPOSE_FILE>` | `compose.deploy.yaml` | `compose.deploy.yaml` |
| `<ENV_EXAMPLE>` | `.env.deploy.example` | `.env.deploy.example` |
| `<SERVICIOS>` | `backend`, `migrator` | `frontend` |
| `<HEALTH_URL>` | `http://backend:3000/api/health/live` | `http://frontend:8080/version.json` |
| `<RUNNER_LABEL>` | `portainer` | `portainer` |
| `<ENVIRONMENT>` | `production` | `production` |
| `<TIMEOUT_DEPLOY>` | 15 min | 15 min |

Por completar:

| Dato | Valor |
|---|---|
| Host de Portainer | `<https://host:9443>` |
| Puerto publicado del backend (`BACKEND_HOST_PORT`) | `<p. ej. 3001>` |
| Puerto publicado del frontend (`FRONTEND_HOST_PORT`) | **`10076`** |
| URL pública del frontend (`PUBLIC_BASE_URL`) | `http://<host>:10076` o el dominio que se defina |

> Pendiente de decidir (ver el contexto del proyecto): si los celulares entran solo por la red interna o también desde afuera, y con qué dominio y HTTPS.

## Flujo (`ci-cd.yml`)

```
 dev (se prueba en local)  ──PR──►  main  ──merge──►  deploy a PRODUCCIÓN
```

| Evento | Jobs |
|---|---|
| PR a `main` | `test` (typecheck, lint, build y tests) y `docker` (build de las imágenes, sin push). **No despliega.** |
| Merge a `main` / **Run workflow** sobre `main` | `test` + `docker` → `deploy` en el runner interno |

El job `deploy`:
1. Llama `POST` al webhook del stack → Portainer hace git pull de `main`, rebuild (`pull_policy: build`) y `compose up`.
2. Consulta `HEALTH_URL` hasta confirmar que responde el contenedor **nuevo**. Máximo 15 min.
   - Backend: `uptimeSeconds` de `/api/health/live` menor que el tiempo desde el webhook.
   - Frontend: `builtAt` de `/version.json` posterior al webhook, y después `/api/health/live` a través de nginx (confirma que el proxy llega al backend).
3. Si no lo confirma, el job queda en rojo → revisar en Portainer los logs de los servicios del stack.

Los push que solo cambian `docs/**` o `*.md` no despliegan (`paths-ignore`). Los PR corren siempre, porque sus checks son obligatorios.

## Qué corre en el servidor

| Stack de Portainer | Repo | Reference | Servicios |
|---|---|---|---|
| `album-backend-prod` | `album-backend` | `refs/heads/main` | `postgres`, `migrator` (corre las migraciones y termina), `backend` |
| `album-frontend-prod` | `album-frontend` | `refs/heads/main` | `frontend` (nginx) |

- El stack del backend crea la red `album-prod-net`; el del frontend se une a ella (red externa) y le pasa `/api` a `backend:3000`. **Por eso el stack del backend se crea antes que el del frontend.**
- PostgreSQL no publica puerto. El backend publica el suyo (lo usa el runner para el health); el frontend publica el **10076**, por el que entran los usuarios.
- Los datos viven en los volúmenes `pgdata` (base) y `uploads` (fotos) del stack del backend.
- **Migrator:** corre en cada deploy, antes del backend. Si sale con error, el backend no arranca y el deploy queda en rojo: sus logs están en Portainer → Containers (con los detenidos visibles). Valida las mismas variables que el backend: un `SESSION_SECRET` de menos de 32 caracteres, por ejemplo, lo hace fallar.

## Puesta en marcha (una sola vez)

### 1. Stacks en Portainer
- Environment **Docker standalone** (no Swarm: Swarm ignora `build:`), con Docker Compose ≥ 2.17 (soporte de `pull_policy: build`).
- Para cada stack, **primero `album-backend-prod` y después `album-frontend-prod`**: Stacks → Add stack → **Repository**:
  - URL: `https://github.com/servicioscompartidos/album-backend` (o `album-frontend`).
  - Reference `refs/heads/main`, compose path `compose.deploy.yaml`.
  - Autenticación: PAT de GitHub fine-grained, solo lectura de *Contents* del repo.
  - **GitOps updates** → activar → Mechanism **Webhook** → copiar la URL.
  - Variables del stack: las de la sección "Variables de los stacks".
- **Portainer CE**: "Re-pull image" y "Force redeployment" son de Business y quedan apagados. No hacen falta (el rebuild lo fuerza `pull_policy: build`), pero sin *Force redeployment* el webhook **solo redespliega si hay un commit nuevo en `main`**. Por eso un **Run workflow** manual sin cambios nuevos deja el job `deploy` en rojo por timeout; para redesplegar sin cambios, *Pull and redeploy* en Portainer.
- Si se regenera el webhook en Portainer, actualizar el secreto `PORTAINER_WEBHOOK_URL`.

### 2. Self-hosted runner
Igual que en facturación electrónica: un stack de Portainer (**Web editor**, nombre `album-runner`) con un runner por repo, imagen `myoung34/github-runner`, label `portainer`. Los runners de facturación son de alcance *repo* y no toman los jobs de album: hacen falta estos dos.

Se une a la red `album-prod-net`, como el runner de facturación a `facturacion-net`: desde un contenedor, el servidor no se alcanza a sí mismo por su IP, así que `HEALTH_URL` usa los nombres internos (`backend:3000`, `frontend:8080`). Por eso se crea **después** de `album-backend-prod`, que crea la red.

```yaml
services:
  github-runner-album-backend:
    image: myoung34/github-runner:latest
    restart: unless-stopped
    environment:
      RUNNER_SCOPE: repo
      REPO_URL: https://github.com/servicioscompartidos/album-backend
      RUNNER_NAME: album-runner-backend
      LABELS: portainer
      ACCESS_TOKEN: ${GH_RUNNER_PAT}
      RUN_AS_ROOT: "false"
      RUNNER_WORKDIR: /tmp/runner/work
    networks:
      - album-prod-net

  github-runner-album-frontend:
    image: myoung34/github-runner:latest
    restart: unless-stopped
    environment:
      RUNNER_SCOPE: repo
      REPO_URL: https://github.com/servicioscompartidos/album-frontend
      RUNNER_NAME: album-runner-frontend
      LABELS: portainer
      ACCESS_TOKEN: ${GH_RUNNER_PAT}
      RUN_AS_ROOT: "false"
      RUNNER_WORKDIR: /tmp/runner/work
    networks:
      - album-prod-net

networks:
  album-prod-net:
    external: true
```

- Variable del stack `GH_RUNNER_PAT`: el mismo PAT de facturación sirve si alcanza a los repos de album (classic con scope `repo`, o fine-grained con permiso *Administration: Read and write* sobre `album-backend` y `album-frontend`, que es lo que usa la imagen para pedir el token de registro). Si es fine-grained y solo incluye los repos de facturación, agregarle los de album.
- El webhook sí va por la IP del servidor (Portainer, puerto 9443). `HEALTH_URL` va por la red interna.
- Verificación: logs de cada contenedor con `Listening for Jobs`, y en cada repo, Settings → Actions → Runners, el runner **Idle** con el label `portainer`.

> El job `deploy` nunca corre en PRs: así el runner interno no ejecuta código sin revisar.

### 3. GitHub
En **cada repo**:
- Settings → Environments → **`production`**:
  - Secret `PORTAINER_WEBHOOK_URL` = URL del webhook del stack de ese repo.
  - Variable `HEALTH_URL`:
    - `album-backend`: `http://backend:3000/api/health/live`.
    - `album-frontend`: `http://frontend:8080/version.json` (el deploy verifica además `http://frontend:8080/api/health/live`, a través de nginx).
  - (Opcional) Variable `PORTAINER_TLS_INSECURE` = `false` solo si Portainer tiene certificado válido (por defecto se acepta el autofirmado).
  - (Opcional) *Required reviewers* para aprobar cada deploy a mano.
- Settings → Branches → regla para `main`: exigir PR y los checks:
  - `album-backend`: `test`, `docker (backend)`, `docker (migrator)`.
  - `album-frontend`: `test`, `docker`.

  GitHub solo deja elegir un check después de que corrió al menos una vez.

## Verificación inicial
1. Desde el servidor del runner: `curl -k -X POST "<webhook>"` (primero el del backend, después el del frontend) → en Portainer el stack se redespliega y las imágenes (`album-backend:prod`, `album-frontend:prod`) tienen fecha de creación nueva.
2. Abrir `http://<host>:10076/estado`: tiene que decir "API en línea" y la base "ok".
3. Actions → `ci-cd` → **Run workflow** sobre `main`, en cada repo (primero el backend) → todos los jobs en verde. Ojo: sin un commit nuevo, Portainer CE no redespliega y `deploy` termina en rojo por timeout; en ese caso alcanza con que `test` y `docker` estén en verde y el próximo merge confirme el deploy.

## Variables de los stacks

### Backend (`album-backend-prod`)
`NODE_ENV`, `PORT`, `TRUST_PROXY`, `UPLOADS_DIR` y `DATABASE_URL` ya están fijos en el compose: no se cargan. Plantilla: `.env.deploy.example`.

| Variable | Obligatoria | Valor |
|---|---|---|
| `APP_ENV` | Sí | `prod` |
| `BACKEND_HOST_PORT` | Sí | p. ej. `3001` |
| `POSTGRES_USER` | Sí | `album` |
| `POSTGRES_PASSWORD` | Sí | clave fuerte |
| `POSTGRES_DB` | Sí | `album_prod` |
| `SESSION_SECRET` | Sí (mínimo 32 caracteres) | generado |
| `PUBLIC_BASE_URL` | Sí | `https://momentos-que-nos-unen.uno-ca.com` (antes del dominio, `http://<host>:10076`) |
| `CORS_ORIGINS` | Sí | igual que `PUBLIC_BASE_URL` |
| `ADMIN_INITIAL_USERNAME` | Sí (mínimo 3) | el que se defina |
| `ADMIN_INITIAL_PASSWORD` | Sí (mínimo 8) | clave fuerte |
| `LOG_LEVEL` | No (`info`) | `info` |
| `MAX_PHOTOS_PER_UPLOAD` | No (`4`) | `4` |
| `REGISTRO_MAX_POR_MINUTO` | No (`20`) | `300` antes de un evento (muchos teléfonos salen por la misma IP pública) |
| `SEED` | No (`false`) | `false`, siempre |

- `PUBLIC_BASE_URL` es la URL a la que apuntan los QR: la del **frontend**.
- `POSTGRES_PASSWORD` solo con letras, números, `-` y `_` (va dentro de una URL de conexión).
- Las credenciales de PostgreSQL quedan fijadas **la primera vez** que se crea el volumen `pgdata`: cambiarlas después en el stack no cambia la base existente.
- Para generar `SESSION_SECRET`: `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`.

### Frontend (`album-frontend-prod`)

| Variable | Obligatoria | Valor |
|---|---|---|
| `APP_ENV` | Sí (el contenedor no arranca con otro valor) | `prod` |
| `FRONTEND_HOST_PORT` | Sí | `10076` |
| `BACKEND_UPSTREAM` | No (`http://backend:3000`) | sin cargar |
| `TRUSTED_PROXY_CIDR` | No (`127.0.0.1/32`: ningún proxy de confianza) | la IP del proxy de TI, por ejemplo `10.20.30.40/32` |

## Publicación con el dominio (HTTPS de TI)

La cadena es **teléfono → proxy de TI (HTTPS) → nginx del frontend (`:10076`) → backend**. El nginx confía en `X-Forwarded-For` y `X-Forwarded-Proto` **solo** si la conexión llega desde `TRUSTED_PROXY_CIDR`; le pasa al backend la IP real del teléfono y `https` (el backend sigue con `TRUST_PROXY: 1`). Con eso la cookie del Admin sale `Secure`, hay HSTS y los límites cuentan por teléfono.

1. **TI:** el dominio `momentos-que-nos-unen.uno-ca.com` con certificado, reenviando a `http://<host>:10076` con `X-Forwarded-For` y `X-Forwarded-Proto`. Que no haga buffering de las respuestas `text/event-stream` (SSE), que tolere conexiones abiertas de 1 hora (hay un `: ping` cada 15 s), que acepte subidas de hasta 25 MB y que el dominio funcione **también desde la red interna** (DNS interno o hairpin NAT).
2. **Backend (Portainer):** `PUBLIC_BASE_URL` y `CORS_ORIGINS` con `https://momentos-que-nos-unen.uno-ca.com`, y `REGISTRO_MAX_POR_MINUTO=300` antes de un evento. **Update the stack.**
3. **IP del proxy de TI:** entrá una vez por el dominio y buscá en los logs del contenedor del frontend la línea con `conn=<ip> real=<ip> proto=…`: `conn` es la IP del proxy. Cargala en `TRUSTED_PROXY_CIDR` del stack del frontend (`<ip>/32`) y **Update the stack**.
4. **Comprobar:** en los logs, `real=` ya muestra la IP de cada teléfono y `proto=https`; el login del Admin funciona y su cookie es `Secure` (herramientas del navegador); `/estado` dice la base "ok".
5. **Volver a descargar los QR** de cada evento: los anteriores apuntan a la dirección vieja.

La presentación pide que la pantalla no se apague (`wakeLock`), lo que solo funciona con HTTPS: por `http://<host>:10076` hay que desactivar la suspensión de la computadora que proyecta.

## Operación diaria

| Acción | Cómo |
|---|---|
| Probar un cambio | En `dev`, en local: `pnpm dev`, `pnpm test` (y `pnpm test:e2e` en el frontend). |
| Publicar | PR de `dev` a `main` (corren `test` y `docker`) → merge → se despliega en producción. |
| Ver el estado de un deploy | Actions → `ci-cd` → job `deploy`. |
| Falló el deploy del backend | Portainer → stack → logs de `migrator` (migración rota) y de `backend` (arranque, variables faltantes). |
| Falló el deploy del frontend | Logs de `frontend`. Si `/version.json` es nuevo pero `/api/health/live` falla, el backend está caído o la red `album-prod-net` no existe. |
| Redesplegar sin cambios | Portainer → stack → **Pull and redeploy**. |
| Rotar un webhook | Regenerarlo en Portainer y actualizar el secreto `PORTAINER_WEBHOOK_URL` del environment `production`. |

## Rollback
- Hacer revert del commit en `main` → el pipeline despliega la versión anterior.
- Urgente: en Portainer, editar el stack con otra reference (tag o commit) y *Pull and redeploy*.
- Un rollback **no deshace migraciones** de base ya aplicadas.

## Respaldo (recomendado)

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
- Guardar los respaldos fuera del servidor y probar una restauración en local al menos una vez.

## Problemas conocidos

- **Portainer CE no redespliega sin commit nuevo:** un **Run workflow** sin cambios deja `deploy` en rojo por timeout. Es esperado; usar *Pull and redeploy*.
- **Sin `pull_policy: build`** compose reutiliza la imagen vieja. Los compose de album ya lo tienen.
- **"network album-prod-net not found"** al crear el stack del frontend: falta crear antes el stack del backend.
- **nginx sin backend:** el frontend arranca igual y `/api` responde 502 hasta que el backend aparezca; no hace falta reiniciarlo.
- **`$` y `$$` en el compose:** `${VAR}` lo resuelve Portainer al levantar el stack; `$$VAR` lo resuelve el shell dentro del contenedor (se usa en `command` y `healthcheck`).
- **Webhook lento:** Portainer responde cuando termina el build; el job tolera el timeout del `curl` y confirma con el health.
- **Certificado autofirmado de Portainer:** por eso el `--insecure` por defecto (`PORTAINER_TLS_INSECURE`).
- **Variables obligatorias:** si falta una, el stack no levanta y Portainer muestra el mensaje del compose (`${VAR:?...}`).
- **Relojes sincronizados:** el deploy del frontend compara `builtAt` (reloj del host de Portainer) con el reloj del runner. Si son máquinas distintas, las dos tienen que tener NTP.
- **HTTPS delante de nginx:** si se pone un proxy TLS adelante del contenedor del frontend, nginx hoy manda `X-Forwarded-Proto: http` y las cookies `Secure` del backend van a fallar. Cuando se defina la infraestructura de HTTPS hay que pasar el header del proxy externo (cambio de contrato entre backend y frontend).
- **`APP_ENV` del frontend mal escrito** (por ejemplo `produccion`): el contenedor sale con error a propósito. Revisar los logs del stack.
- **El runner no llega a `http://<ip-servidor>:<puerto>`:** desde un contenedor, el servidor no se alcanza a sí mismo por su IP (el deploy espera 15 min con "sin respuesta"). `HEALTH_URL` usa los nombres internos de la red `album-prod-net`, y el runner tiene que estar unido a esa red.
