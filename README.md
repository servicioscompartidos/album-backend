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

### Variables de entorno (`.env`)

Copiá `.env.example` a `.env`: cada variable está comentada. Se validan con zod al arrancar (`src/config/env.ts`); si alguna falta o es inválida, el proceso corta con un mensaje que nombra las variables con problemas. El `.env` no se commitea.

| Variable                                            | Descripción                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`                                          | `development`, `test` o `production` (por defecto `development`).                                            |
| `APP_ENV`                                           | Ambiente: `local`, `pruebas` o `prod` (por defecto `local`). Va en cada línea de log y en `GET /api/health`. |
| `PORT`                                              | Puerto HTTP (por defecto 3000).                                                                              |
| `LOG_LEVEL`                                         | `fatal`, `error`, `warn`, `info`, `debug`, `trace` o `silent` (por defecto `info`).                          |
| `DATABASE_URL`                                      | URL de PostgreSQL (`postgres://...`). **Obligatoria.**                                                       |
| `CORS_ORIGINS`                                      | Orígenes permitidos por CORS, separados por comas (con credenciales).                                        |
| `TRUST_PROXY`                                       | `trust proxy` de Express: `true`, `false`, número de saltos o lista de IP/subredes (por defecto `false`).    |
| `PUBLIC_BASE_URL`                                   | URL pública del frontend del ambiente (destino de los QR). **Obligatoria.**                                  |
| `UPLOADS_DIR`                                       | Carpeta de las fotos subidas. **Obligatoria.**                                                               |
| `SESSION_SECRET`                                    | Secreto de la sesión, mínimo 32 caracteres. **Obligatoria.**                                                 |
| `ADMIN_INITIAL_USERNAME` / `ADMIN_INITIAL_PASSWORD` | Admin inicial (mínimo 3 y 8 caracteres). **Obligatorias.**                                                   |
| `MAX_PHOTOS_PER_UPLOAD`                             | Máximo de fotos por subida (entero, por defecto 4).                                                          |

Las pruebas usan `.env.test` (valores de prueba, sin secretos reales), que apunta a la base `album_test`.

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

## Despliegue

Pruebas y producción se despliegan solos desde `main` con GitHub Actions → runner self-hosted → webhook de Portainer (`dev` se prueba en local; el CI no corre sobre ella). Archivos:

- `Dockerfile`: multi-stage. El stage `build` lo usa el servicio `migrator`; el final corre `node dist/server.js` con el usuario `node` y `HEALTHCHECK` a `/api/health/live`.
- `compose.deploy.yaml`: el stack de Portainer (`postgres`, `migrator`, `backend`), el mismo para los dos ambientes. Crea la red `album-<APP_ENV>-net` que usa el frontend.
- `.env.deploy.example`: las variables de cada stack, con qué lleva cada una en pruebas y en producción.
- `.github/workflows/ci-cd.yml`: pruebas y build de Docker en cada PR a `main`; en cada push a `main`, deploy a pruebas y, si queda sano, a producción.
- `.github/workflows/deploy.yml`: los pasos del deploy a un ambiente (webhook + health), reutilizable.

El contrato con el nginx del frontend está en `docs/api/contratos.md` ("Fase 2: despliegue") y la puesta en marcha y la operación, en `docs/despliegue.md`.

## Estructura

```
src/
  app.ts                 createApp(): arma la app sin listen (se testea con supertest)
  server.ts              listen + apagado ordenado (SIGTERM/SIGINT: cierra HTTP y el pool de PostgreSQL)
  config/env.ts          variables de entorno validadas con zod (el único lugar que lee process.env)
  db/client.ts           pool de pg + instancia de Drizzle
  db/schema.ts           reexporta los esquemas de todos los módulos (lo usa drizzle-kit)
  db/migrate.ts          aplica las migraciones por programa
  shared/logger.ts       pino + pino-http
  shared/http/           ApiResponse/ApiError, atajos de errores, requestId, 404, errorHandler, validate, send
  modules/core/          healthcheck (y luego usuarios, autenticación, contactos, QR, tiempo real)
  modules/photos/        router vacío (se llena en otras features)
  modules/raffles/       router vacío
drizzle/                 migraciones generadas
tests/                   pruebas (vitest + supertest)
```

Cada módulo sigue la convención `routes.ts` (HTTP), `service.ts` (reglas de negocio), `repository.ts` (acceso a datos con Drizzle), `schema.ts` (tablas de Drizzle) y `validators.ts` (esquemas zod). Todos los routers se montan bajo `/api`. Un módulo no importa nada de otro módulo, salvo de `core`.

## Formato de respuesta

Todas las respuestas usan `ApiResponse` (éxito) o `ApiError` (error) de `src/shared/http/api-response.ts`:

- Éxito: `send(res, new ApiResponse({ statusCode, title, message, data }))`.
- Error: se lanza un `ApiError` (atajos en `src/shared/http/errors.ts`: `badRequest`, `validationError`, `unauthorized`, `forbidden`, `notFound`, `conflict`, `internalError`) y el `errorHandler` responde `err.getResponse()`.
- Validación: `validate({ body, params, query })` con zod; un error devuelve 400 "Datos inválidos" con `data: [{ path, message }]`.
- El `requestId` viaja en el header `x-request-id`.

Detalle por endpoint en [`docs/api/contratos.md`](docs/api/contratos.md).
