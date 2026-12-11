# album-backend

API REST de la plataforma de eventos internos (álbum de fotos en tiempo real y rifas). TypeScript + Express 5, PostgreSQL con Drizzle ORM, validación con zod y logs con pino.

La documentación del proyecto vive en [`docs/`](docs/): contexto en [`docs/project-context.md`](docs/project-context.md) y contratos de la API en [`docs/api/contratos.md`](docs/api/contratos.md).

## Requisitos

- **Node.js 22 LTS** (`node -v` → `v22.x`).
- **pnpm** con corepack (la versión está fijada en `packageManager` de `package.json`):
  ```bash
  corepack enable
  pnpm -v
  ```
- **Docker** con Docker Compose, para PostgreSQL 16 en local.

## Puesta en marcha

```bash
pnpm install
docker compose up -d          # PostgreSQL 16 en localhost:5433 (bases album_dev y album_test)
cp .env.example .env          # y completá los valores
pnpm db:migrate               # aplica las migraciones a la base de desarrollo
pnpm dev                      # API en http://localhost:3000
```

Comprobá que responde:

```bash
curl http://localhost:3000/api/health/live
curl http://localhost:3000/api/health
```

### PostgreSQL con Docker

`docker-compose.yml` (proyecto `album-backend`) levanta PostgreSQL 16 y lo publica en el puerto **5433** del host (el 5432 suele estar ocupado por otro PostgreSQL). La primera vez que se crea el volumen, crea dos bases con el usuario `album` / clave `album`:

| Base         | Para qué              | URL                                                |
| ------------ | --------------------- | -------------------------------------------------- |
| `album_dev`  | Desarrollo (`.env`)   | `postgres://album:album@localhost:5433/album_dev`  |
| `album_test` | Pruebas (`.env.test`) | `postgres://album:album@localhost:5433/album_test` |

```bash
docker compose up -d       # levantar
docker compose ps          # estado (healthcheck con pg_isready)
docker compose down        # detener (los datos quedan en el volumen)
docker compose down -v     # detener y borrar los datos (la próxima vez se recrean las dos bases)
```

**pgAdmin (solo local):** el mismo compose levanta pgAdmin en <http://localhost:5050> (publicado solo en `127.0.0.1`), sin login y con el servidor **album (local)** ya cargado (`docker/pgadmin/servers.json`). La primera vez pide la clave de la base: `album` (marcá "Guardar contraseña"). Ve `album_dev` y `album_test`; **no** se conecta a producción.

### Variables de entorno (`.env`)

Copiá `.env.example` a `.env`: cada variable está comentada. Se validan con zod al arrancar (`src/config/env.ts`); si alguna falta o es inválida, el proceso corta con un mensaje que nombra las variables con problemas. El `.env` no se commitea.

| Variable                                            | Descripción                                                                                                                  |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                          | `development`, `test` o `production` (por defecto `development`).                                                            |
| `APP_ENV`                                           | Ambiente: `local`, `pruebas` o `prod` (por defecto `local`). Va en cada línea de log y en `GET /api/health`.                 |
| `PORT`                                              | Puerto HTTP (por defecto 3000).                                                                                              |
| `LOG_LEVEL`                                         | `fatal`, `error`, `warn`, `info`, `debug`, `trace` o `silent` (por defecto `info`).                                          |
| `DATABASE_URL`                                      | URL de PostgreSQL (`postgres://...`). **Obligatoria.**                                                                       |
| `CORS_ORIGINS`                                      | Orígenes permitidos por CORS, separados por comas (con credenciales).                                                        |
| `TRUST_PROXY`                                       | `trust proxy` de Express: `true`, `false`, número de saltos o lista de IP/subredes (por defecto `false`).                    |
| `PUBLIC_BASE_URL`                                   | URL pública del frontend del ambiente (destino de los QR). **Obligatoria.**                                                  |
| `UPLOADS_DIR`                                       | Carpeta de las fotos subidas. **Obligatoria.**                                                                               |
| `SESSION_SECRET`                                    | Secreto que firma la cookie de sesión del Admin, mínimo 32 caracteres. Cambiarlo cierra todas las sesiones. **Obligatoria.** |
| `ADMIN_INITIAL_USERNAME` / `ADMIN_INITIAL_PASSWORD` | Admin inicial (mínimo 3 y 8 caracteres). Se crea al arrancar **solo si no hay ningún admin** (ver abajo). **Obligatorias.**  |
| `MAX_PHOTOS_PER_UPLOAD`                             | Máximo de fotos por subida (entero, por defecto 4).                                                                          |
| `REGISTRO_MAX_POR_MINUTO`                           | Registros por minuto por IP (entero de 1 a 10000, por defecto 20). Ver "Detrás de un proxy con HTTPS".                       |

Las pruebas usan `.env.test` (valores de prueba, sin secretos reales), que apunta a la base `album_test`.

### Admin inicial y login en local

Al arrancar (`pnpm dev`, `pnpm start` o el contenedor), antes de escuchar, el servidor revisa la tabla `admin_users`: si **no hay ningún admin**, crea uno con `ADMIN_INITIAL_USERNAME` y `ADMIN_INITIAL_PASSWORD` (el usuario se guarda en minúsculas y sin espacios en los extremos; la clave, con hash argon2id) y lo avisa en el log (`Admin inicial creado`, sin la clave). Si ya hay alguno, no hace nada: cambiar las variables después **no** cambia la clave de un admin existente. Si la tabla no existe (faltan las migraciones) o la base no responde, el proceso sale con código 1.

Para entrar en local, con la base migrada (`pnpm db:migrate`) y `pnpm dev` corriendo:

```bash
# usuario y clave: los de ADMIN_INITIAL_USERNAME / ADMIN_INITIAL_PASSWORD de tu .env
curl -i -c cookies.txt -H 'content-type: application/json'   -d '{"username":"admin","password":"<tu ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
curl -b cookies.txt http://localhost:3000/api/auth/me
```

Desde el navegador se entra por el frontend (`/admin/login`). La sesión es una cookie `album_admin` firmada de 12 horas (`HttpOnly`, `SameSite=Lax`, `Path=/api`, `Secure` solo detrás de HTTPS). Para volver a crear el admin inicial con otra clave: `docker exec album-backend-postgres psql -U album -d album_dev -c "delete from admin_users"` y reiniciá el servidor. Detalle de los endpoints en [`docs/api/contratos.md`](docs/api/contratos.md) ("Fase 3: autenticación").

### Registro del invitado en local

El participante no tiene usuario ni clave: se registra en `/` con nombre e identidad (`POST /api/participantes/registro`) y recibe un **token de dispositivo** que el frontend guarda y manda en el header `X-Device-Token` (en la base solo queda su SHA-256; en los logs el header sale `[REDACTED]`). Con la base migrada y `pnpm dev` corriendo:

```bash
curl -i -H 'content-type: application/json' -d '{"name":"María López","identidad":"0801199704643"}' http://localhost:3000/api/participantes/registro
curl -i -H 'X-Device-Token: <token de la respuesta>' http://localhost:3000/api/participantes/me
```

El registro está limitado a 20 intentos por minuto por IP. Las rutas del participante se protegen con `requireParticipant` (deja el contacto en `req.participante`). Detalle en [`docs/api/contratos.md`](docs/api/contratos.md) ("Fase 4: registro del invitado").

### Migraciones

Las tablas se definen con Drizzle en `src/modules/<modulo>/schema.ts` y se reexportan desde `src/db/schema.ts`. Las migraciones generadas quedan en `drizzle/`.

```bash
pnpm db:generate     # genera una migración a partir de los cambios en los esquemas
pnpm db:migrate      # aplica las migraciones pendientes a la base de DATABASE_URL
pnpm db:studio       # abre Drizzle Studio
```

Las migraciones **no** se aplican solas al arrancar el servidor: se corren con `pnpm db:migrate` (en el deploy, el servicio `migrator`). `pnpm test` aplica las migraciones a la base de pruebas antes de correr.

## Scripts

| Script                                          | Qué hace                                                                                      |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm dev`                                      | Servidor en modo watch (tsx), con `.env` y logs legibles (pino-pretty).                       |
| `pnpm build`                                    | Compila a `dist/` con `tsc`.                                                                  |
| `pnpm start`                                    | Corre `dist/server.js` (con `.env` si existe).                                                |
| `pnpm typecheck`                                | Chequeo de tipos sin emitir.                                                                  |
| `pnpm lint`                                     | ESLint (flat config + typescript-eslint).                                                     |
| `pnpm format`                                   | Prettier sobre todo el repo.                                                                  |
| `pnpm test`                                     | Pruebas con vitest + supertest contra la base de pruebas (necesita `docker compose up -d`).   |
| `pnpm db:generate` / `db:migrate` / `db:studio` | Ver "Migraciones".                                                                            |
| `pnpm seed`                                     | Datos de prueba (por ahora no hay). En el deploy lo corre el `migrator` solo con `SEED=true`. |

## Detrás de un proxy con HTTPS

En producción la app se publica en `https://momentos-que-nos-unen.uno-ca.com`. La cadena es:

```
teléfono --HTTPS--> proxy de TI --> nginx del frontend (:10076) --> backend (:3000)
```

- El **proxy de TI** termina el HTTPS. El nginx del frontend acepta `X-Forwarded-For` y `X-Forwarded-Proto` **solo del proxy de TI** y se los pasa al backend con un único valor: la IP real del teléfono y `https`.
- **`TRUST_PROXY=1`** (fijo en `compose.deploy.yaml`): el backend confía en **un salto**, el nginx. Con eso `req.ip` es la IP del teléfono (la usan los límites de login y de registro) y `req.secure` es `true`, así que la cookie del Admin sale con `Secure`. No lo subas a `true`: cualquiera podría falsear su IP con un `X-Forwarded-For` propio.
- **`REGISTRO_MAX_POR_MINUTO`** (por defecto 20): registros por minuto **por IP**. En el evento muchos teléfonos salen por la misma IP pública (wifi de la empresa con NAT) y compartirían el cupo: subilo en Portainer (por ejemplo 300) antes del evento. El límite de logins fallidos del Admin (5 por minuto) no cambia.
- **Apagado ordenado:** con `SIGTERM` el backend deja de aceptar conexiones, cierra los streams SSE (el cliente reconecta solo con `Last-Event-ID` al contenedor nuevo), aborta los ZIP en curso, cierra el pool de PostgreSQL y sale. Cabe holgado en el `stop_grace_period` de 15 s; a los 10 s se fuerza la salida.

## Despliegue

Producción se despliega sola desde `main` con GitHub Actions → runner self-hosted → webhook de Portainer, según la guía de despliegue de la empresa (`dev` se prueba en local; el CI no corre sobre ella). Archivos:

- `Dockerfile`: multi-stage. El stage `build` lo usa el servicio `migrator`; el final corre `node dist/server.js` con el usuario `node` y `HEALTHCHECK` a `/api/health/live`.
- `compose.deploy.yaml`: el stack de Portainer (`postgres`, `migrator`, `backend`), el mismo para los dos ambientes. Crea la red `album-<APP_ENV>-net` que usa el frontend.
- `.env.deploy.example`: las variables del stack `album-backend-prod`.
- `.github/workflows/ci-cd.yml`: pruebas y build de Docker en cada PR a `main`; en cada push a `main`, el job `deploy` (environment `production`).

El contrato con el nginx del frontend está en `docs/api/contratos.md` ("Fase 2: despliegue") y la puesta en marcha y la operación, en `docs/despliegue.md`.

## Estructura

```
src/
  app.ts                 createApp(): arma la app sin listen (se testea con supertest)
  server.ts              admin inicial + listen + apagado ordenado (SIGTERM/SIGINT: cierra HTTP y el pool de PostgreSQL)
  config/env.ts          variables de entorno validadas con zod (el único lugar que lee process.env)
  db/client.ts           pool de pg + instancia de Drizzle
  db/schema.ts           reexporta los esquemas de todos los módulos (lo usa drizzle-kit)
  db/migrate.ts          aplica las migraciones por programa
  shared/logger.ts       pino + pino-http
  shared/http/           ApiResponse/ApiError, atajos de errores, requestId, 404, errorHandler, validate, send
  modules/core/          healthcheck, Admin (admin_users, argon2id), sesión por cookie firmada, /api/auth/*, requireAdmin,
                         contactos y sesiones de dispositivo (contacts, device_sessions), /api/participantes/*, requireParticipant
                         (y luego gestión de contactos, QR, tiempo real)
  modules/photos/        router vacío (se llena en otras features)
  modules/raffles/       router vacío
drizzle/                 migraciones generadas
tests/                   pruebas (vitest + supertest)
```

Cada módulo sigue la convención `routes.ts` (HTTP), `service.ts` (reglas de negocio), `repository.ts` (acceso a datos con Drizzle), `schema.ts` (tablas de Drizzle) y `validators.ts` (esquemas zod). Todos los routers se montan bajo `/api`. Un módulo no importa nada de otro módulo, salvo de `core`, y de `core` solo lo que exporta `src/modules/core/index.ts` (por ejemplo, `requireAdmin` para proteger las rutas de gestión, que deja el admin en `req.admin`, y `requireParticipant` para las rutas del participante, que deja el contacto en `req.participante`).

## Formato de respuesta

Todas las respuestas usan `ApiResponse` (éxito) o `ApiError` (error) de `src/shared/http/api-response.ts`:

- Éxito: `send(res, new ApiResponse({ statusCode, title, message, data }))`.
- Error: se lanza un `ApiError` (atajos en `src/shared/http/errors.ts`: `badRequest`, `validationError`, `unauthorized`, `forbidden`, `notFound`, `conflict`, `internalError`) y el `errorHandler` responde `err.getResponse()`.
- Validación: `validate({ body, params, query })` con zod; un error devuelve 400 "Datos inválidos" con `data: [{ path, message }]`.
- El `requestId` viaja en el header `x-request-id`.

Detalle por endpoint en [`docs/api/contratos.md`](docs/api/contratos.md).

### Subida de fotos en local

Las fotos se suben una por request (`POST /api/album/<slug>/fotos`, `multipart/form-data` con `foto`, `uploadId` y `descripcion` opcional) con el token de alguien que esté en la lista del evento. El servidor vuelve a codificar la imagen (JPEG, sin metadatos, lado mayor de 2560 px) y genera la miniatura con `sharp`; los archivos van a `UPLOADS_DIR/fotos/<eventId>/` y solo se sirven por `GET /api/fotos/<id>/imagen` y `/miniatura`.

```bash
curl -i -H 'X-Device-Token: <token>' -F "foto=@./foto.jpg" -F "uploadId=$(uuidgen)" http://localhost:3000/api/album/<slug>/fotos
```

Detalle en [`docs/api/contratos.md`](docs/api/contratos.md) ("Feature 3, fase 1: subida de fotos").

### Álbum en tiempo real en local

`GET /api/album/<slug>/fotos` pagina el álbum con cursor y `GET /api/album/<slug>/eventos` es un stream SSE (el token va en el header `X-Device-Token`, nunca en la URL). Cada cambio (foto nueva, actualizada, oculta, visible o eliminada) se guarda en `album_changes` por 48 horas para poder reconectar con `Last-Event-ID`:

```bash
curl -N -H 'X-Device-Token: <token>' http://localhost:3000/api/album/<slug>/eventos
curl -N -H 'X-Device-Token: <token>' -H 'Last-Event-ID: <ultimoCambio>' http://localhost:3000/api/album/<slug>/eventos
```

Detalle en [`docs/api/contratos.md`](docs/api/contratos.md) ("Feature 3, fase 2: álbum en tiempo real").

### Moderación y ZIP en local

El Admin (cookie) ve todas las fotos de un evento con `GET /api/eventos/<eventoId>/fotos`, las oculta o muestra con `PUT /api/fotos/<fotoId>/visibilidad` (`{"oculta":true}`) y descarga las visibles en un ZIP en streaming con `GET /api/eventos/<eventoId>/fotos/zip` (`fotos.csv` con BOM más una imagen por foto). Los cambios llegan en vivo por `GET /api/eventos/<eventoId>/fotos/eventos` (SSE con la cookie, igual que el del participante pero con `FotoAdmin`).

```bash
curl -N -b cookies.txt http://localhost:3000/api/eventos/<eventoId>/fotos/eventos
curl -b cookies.txt -o fotos.zip http://localhost:3000/api/eventos/<eventoId>/fotos/zip
```

Detalle en [`docs/api/contratos.md`](docs/api/contratos.md) ("Feature 3, fase 3: moderación y ZIP").

### Presentación en local

Todas las fotos visibles, de la más vieja a la más nueva (tope de 2000, las más recientes), con `GET /api/album/<slug>/presentacion` (participante, `X-Device-Token`) o `GET /api/eventos/<eventoId>/presentacion` (Admin, cookie). Se mantiene en vivo con los SSE existentes abiertos desde `ultimoCambio` (`?desde=<ultimoCambio>`).

```bash
curl -H 'X-Device-Token: <token>' http://localhost:3000/api/album/<slug>/presentacion
curl -b cookies.txt http://localhost:3000/api/eventos/<eventoId>/presentacion
```

Detalle en [`docs/api/contratos.md`](docs/api/contratos.md) ("Feature 3, fase 4: presentación").
