Armá un equipo de agentes (agent teams) para implementar la fase 2 (despliegue) en el backend y en el frontend. Vos sos el líder.

# Objetivo
Dejar los dos repos listos para desplegarse solos en dos ambientes, **pruebas** (rama `dev`) y **producción** (rama `main`), con el esquema GitHub Actions → runner self-hosted → webhook de Portainer, y ensayar el despliegue completo en local antes de tocar el servidor.

# Contexto
- Leé antes de lanzar al equipo:
  - `docs/project-context.md`, sobre todo la sección **"Ambientes y despliegue"**: ramas, stacks, red compartida, health, migraciones y diferencias por ambiente.
  - `docs/prompts/equipo-fullstack.md`: el protocolo del equipo. En esta fase la "pantalla" es el despliegue: el contrato son los acuerdos entre los dos contenedores (ver "Contrato de despliegue").
  - La guía de despliegue reutilizable de la empresa: `C:/Users/galvarado/Downloads/guia-despliegue-reutilizable.md`. Es la base de esta fase; **esta especificación dice qué cambia** respecto de la guía.
- La fase 1 ya dejó: backend con `pnpm`, `GET /api/health/live` (sin base, con `uptimeSeconds`), `GET /api/health`, migraciones con `pnpm db:migrate`, y frontend con `pnpm`, `/estado`, `/config.json` leído en tiempo de ejecución y la franja "Ambiente de pruebas". Si el resumen de la fase 1 dice algo distinto, adaptate y anotalo.
- Repos:
  - Backend: `C:/Users/galvarado/Documents/Proyectos/Proyectos-backend/album-backend`.
  - Frontend: `C:/Users/galvarado/Documents/Proyectos/Proyectos-frontend/album-frontend`.
- Cambios respecto de la guía:
  - **Dos ambientes** en vez de uno. Un solo archivo `compose.deploy.yaml` por repo, parametrizado; un stack de Portainer por ambiente.
  - El health está en `/api/health/live`, no en `/health/live`.
  - Las fotos se guardan en disco: el backend necesita un **volumen de uploads**.
  - Las pruebas del backend necesitan PostgreSQL en CI.
  - El frontend también se despliega: nginx con proxy de `/api`, y la confirmación del deploy se hace con `/version.json`.

# Equipo
Lanzá dos compañeros, **backend** y **frontend**, según el protocolo. A cada uno pasale en su prompt de arranque: la ruta absoluta de su repo, esta especificación completa, el protocolo y la ruta de la guía de despliegue.

# Contrato de despliegue
backend lo publica en `docs/api/contratos.md`, en una sección "Fase 2: despliegue", y lo manda como `CONTRATO despliegue`. frontend responde `OK` o `CAMBIO`. Tiene que fijar:
- El nombre de la red por ambiente: `album-${APP_ENV}-net` (`album-pruebas-net`, `album-prod-net`). La crea el stack del backend; el del frontend la declara `external`.
- El nombre del servicio y el puerto internos del backend: `backend:3000`.
- Los headers que nginx reenvía: `Host`, `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Request-Id`. El backend corre con `TRUST_PROXY=1`.
- El límite de body en nginx (25 MB por ahora), que tiene que ser mayor o igual al límite de subida del backend.
- Que `/api` no se bufferea y tolera conexiones de hasta 1 hora (para SSE). El backend se compromete a mandar `X-Accel-Buffering: no` en las respuestas SSE cuando se implemente el tiempo real.
- Los valores de `APP_ENV`: `local`, `pruebas` y `prod`.

# Tareas de backend
1. **`APP_ENV`** en `src/config/env.ts` (`local`, `pruebas` o `prod`, por defecto `local`). Se agrega a cada línea de log y a `data` de `GET /api/health`.
2. **`Dockerfile`** multi-stage según la sección 4 de la guía, con estos cambios:
   - El `HEALTHCHECK` le pega a `/api/health/live`.
   - El `CMD` arranca el entry compilado de la fase 1 (`dist/server.js` o el que corresponda).
   - El runtime corre con el usuario `node`, no root. Creá `/app/uploads` con dueño `node` **antes** del `USER`, para que el volumen con nombre herede los permisos.
3. **`.dockerignore`** según la guía (sin `docs/`, `.env*`, `node_modules`, `dist`, `.git`, logs ni reportes de pruebas).
4. **`compose.deploy.yaml`**, el mismo para pruebas y producción, según la sección 5 de la guía, con estos cambios:
   - Imágenes `album-backend:${APP_ENV}` y `album-backend-migrator:${APP_ENV}`, para que los dos ambientes no se pisen la imagen si comparten host.
   - Puerto publicado `${BACKEND_HOST_PORT}:3000`.
   - Variables obligatorias con `${VAR:?mensaje}`, para que el stack no levante si falta alguna: `APP_ENV`, `BACKEND_HOST_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `SESSION_SECRET`, `PUBLIC_BASE_URL`, `CORS_ORIGINS`, `ADMIN_INITIAL_USERNAME` y `ADMIN_INITIAL_PASSWORD`. Las opcionales con `${VAR:-default}` (`LOG_LEVEL`, `MAX_PHOTOS_PER_UPLOAD`, `SEED`).
   - `UPLOADS_DIR=/app/uploads` y un volumen `uploads` montado ahí. Sin volumen de logs: los logs van a stdout y se ven en Portainer.
   - `TRUST_PROXY=1`.
   - El `migrator` corre `pnpm db:migrate` y, si `SEED=true`, `pnpm seed`. Agregá un script `seed` que por ahora solo diga que no hay seeds (lo llenan las fases siguientes).
   - PostgreSQL 16 **sin puerto publicado**.
   - Red `app-net` con `name: album-${APP_ENV}-net`.
5. **`.env.deploy.example`**: todas las variables del compose, sin valores reales, con un comentario por variable que diga qué valor lleva en pruebas y cuál en producción (por ejemplo, `PUBLIC_BASE_URL` apunta a la URL del frontend de ese ambiente).
6. **`.github/workflows/ci-cd.yml`** según la sección 6 de la guía, con estos cambios:
   - Dispara en PR a `dev` y `main`, en push a `dev` y `main`, y a mano.
   - Job `test`: un service container de PostgreSQL 16 con el usuario, la contraseña y la base de `.env.test`. Corre `pnpm install --frozen-lockfile`, `typecheck`, `lint`, `build`, `db:migrate` contra la base de pruebas y `test`.
   - Job `docker`: la matriz `backend` / `migrator` de la guía, sin push.
   - Job `deploy`: corre solo en push (nunca en PR), en `[self-hosted, portainer]`, con `environment` igual a `prod` si la rama es `main` y `pruebas` si es `dev`. `concurrency` por ambiente, sin cancelar el deploy en curso. Usa el secreto `PORTAINER_WEBHOOK_URL` y la variable `BACKEND_HEALTH_URL` **del environment** de GitHub. El resto (validación, webhook que tolera timeout, espera del `uptimeSeconds`) igual que la guía.

# Tareas de frontend
1. **`Dockerfile`** multi-stage:
   - Stage `build`: Node 22 slim con corepack y pnpm, `pnpm install --frozen-lockfile` y `pnpm build`. Al final escribe `dist/version.json` con `{ "builtAt": <segundos desde epoch> }`.
   - Runtime: nginx estable en Alpine, **sin root** (por ejemplo `nginxinc/nginx-unprivileged`), escuchando en el puerto 8080. Copia `dist/` y la plantilla de configuración.
   - `HEALTHCHECK` con `wget` a `http://127.0.0.1:8080/version.json`.
2. **Configuración de nginx** como plantilla (`/etc/nginx/templates/`, la resuelve el entrypoint oficial con `APP_ENV` y `BACKEND_UPSTREAM`, por defecto `http://backend:3000`):
   - `/api/`: proxy al backend según el contrato de despliegue. Usá `resolver 127.0.0.11` y el upstream en una variable, para que nginx **arranque aunque el backend todavía no exista** y lo encuentre cuando aparezca.
   - `= /config.json`: responde `{"env":"${APP_ENV}"}` con `Cache-Control: no-store`.
   - `= /version.json` e `index.html`: `no-store`. `/assets/`: caché larga e `immutable`.
   - Fallback de SPA: `try_files $uri $uri/ /index.html`.
   - Headers básicos de seguridad (`X-Content-Type-Options`, `Referrer-Policy`) y gzip.
3. **`.dockerignore`** (sin `node_modules`, `dist`, `.git`, `.env*` ni reportes de pruebas).
4. **`compose.deploy.yaml`**:
   - Servicio `frontend`, imagen `album-frontend:${APP_ENV}`, `pull_policy: build`, puerto `${FRONTEND_HOST_PORT}:8080`.
   - `APP_ENV` y `FRONTEND_HOST_PORT` obligatorios con `${VAR:?mensaje}`. `BACKEND_UPSTREAM` opcional.
   - Red externa `album-${APP_ENV}-net`.
5. **`.env.deploy.example`**, con el mismo criterio que el del backend.
6. **`.github/workflows/ci-cd.yml`**, con los mismos disparadores y la misma regla de ambientes que el del backend:
   - Job `test`: `typecheck`, `lint`, `test` y `build`. Sin e2e en CI por ahora: necesita el backend.
   - Job `docker`: build sin push.
   - Job `deploy`: igual que el del backend, pero la espera consulta la variable `FRONTEND_URL` del environment:
     - `${FRONTEND_URL}/version.json` hasta que `builtAt` sea mayor o igual que el momento del webhook.
     - Después, `${FRONTEND_URL}/api/health/live` tiene que responder 200: así se confirma que el proxy llega al backend.

# Ensayo local (vos, con los dos compañeros)
Cuando los dos manden `LISTO despliegue`, ensayá un ambiente de pruebas completo en tu máquina, con Docker:
1. En el backend, un `.env.deploy.local` (no se commitea; lo cubre `.env*` del `.gitignore`) con `APP_ENV=pruebas` y valores de prueba. Levantá el stack con `docker compose -p album-backend-pruebas -f compose.deploy.yaml --env-file .env.deploy.local up -d --build`.
2. Lo mismo en el frontend, con su `.env.deploy.local`.
3. Verificá:
   - `migrator` terminó con código 0 y `backend` y `frontend` están `healthy`.
   - `curl http://localhost:<FRONTEND_HOST_PORT>/api/health/live` devuelve el `ApiResponse` con `uptimeSeconds`, pasando por nginx.
   - `/config.json` devuelve `{"env":"pruebas"}` y la app muestra la franja "Ambiente de pruebas".
   - Recargar `/estado` y una ruta profunda como `/admin/contactos` devuelve la SPA, no un 404 de nginx.
   - Bajar y subir el stack del backend no rompe nginx: el frontend se recupera solo.
   - Un archivo escrito en `/app/uploads` sobrevive a `docker compose down` + `up` (sin `-v`).
4. Si algo falla, devolvé el error al dueño con el mensaje `BUG`. Con todo en verde, bajá los stacks con `down -v` para no dejar volúmenes de prueba.

# Tareas del líder
1. **Git:** inicializá un repo en cada carpeta, con las ramas `main` y `dev` y un commit inicial en cada una con lo de las fases 1 y 2. **No agregues remotos ni hagas push**: los repos de GitHub los crea el usuario.
2. **Runbook `docs/despliegue.md`** (en el backend), escrito para una persona que nunca vio el proyecto. Cubre los dos repos y los dos ambientes:
   - Diagrama del flujo: rama `feature/*` → PR a `dev` → deploy a pruebas → PR de `dev` a `main` → deploy a producción.
   - **Puesta en marcha, una sola vez**, en orden:
     1. Crear los repos `album-backend` y `album-frontend` en GitHub y subir `main` y `dev`.
     2. Branch protection en `main` y `dev` con los checks requeridos de cada repo.
     3. GitHub Environments `pruebas` y `prod` en cada repo, con sus secretos y variables (tabla: nombre, repo, ambiente, ejemplo). En `prod`, revisores requeridos.
     4. Runner self-hosted con el label `portainer` (o el de la organización).
     5. Los cuatro stacks de Portainer (tabla: nombre del stack, repo, reference `refs/heads/dev` o `refs/heads/main`, compose path, webhook). **El stack del backend se crea antes que el del frontend del mismo ambiente**, porque crea la red.
     6. Las variables de cada stack, con una tabla de qué cambia entre pruebas y producción.
     7. Verificación inicial: webhook manual y "Run workflow".
   - **Tabla de valores por completar** (`<...>`): host de Portainer, puertos publicados de cada stack y URLs públicas de cada ambiente.
   - **Operación diaria** (de la sección 8 de la guía, adaptada a dos ambientes): promover de pruebas a producción, ver el estado, qué hacer si falla, redesplegar sin cambios y rollback.
   - **Respaldo de producción** como recomendación: `pg_dump` programado de la base y copia del volumen de uploads, con los comandos de ejemplo. Recordá que borrar el stack con sus volúmenes borra todas las fotos.
   - **Problemas conocidos**: los de la sección 9 de la guía que aplican, más los propios (dos ambientes en el mismo host, red externa que no existe, nginx sin backend).
3. **Verificación final** según el protocolo, más el ensayo local en verde.

# Restricciones
- Ningún secreto real en los repos: solo `.env.deploy.example` con placeholders.
- El job `deploy` **nunca** corre en un PR.
- Los healthchecks de Docker no dependen de la base de datos.
- Un seed que pise datos nunca corre por defecto (`SEED=false`).
- No cambies el formato de respuesta de la API ni las rutas existentes.
- No modifiques `docs/` salvo `docs/api/contratos.md` (backend) y `docs/despliegue.md` (líder).

# Entregable final (OBLIGATORIO)
Un solo resumen en markdown que cubra los dos repos:
1. Qué desarrollaste (resumen ejecutivo).
2. Archivos creados o modificados (lista completa, separada por repo).
3. Reglas y decisiones técnicas que implementaste, incluido todo lo que cambió respecto de la guía de despliegue.
4. Dependencias agregadas o efectos secundarios.
5. Qué falta o quedó pendiente (si aplica), incluida la lista de pasos manuales que tiene que hacer el usuario en GitHub y Portainer.

Incluí la salida de la verificación final y el resultado de cada punto del ensayo local.

Este resumen lo voy a pasar a otra instancia para continuar.
