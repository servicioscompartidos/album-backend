# Objetivo
Crear el esqueleto del backend `album-backend`: un proyecto TypeScript + Express organizado por módulos, con configuración validada, conexión a PostgreSQL con Drizzle y migraciones, manejo de errores uniforme, logs, healthcheck y la base de pruebas. **Esta fase no implementa ninguna funcionalidad de negocio.**

# Contexto
- Antes de empezar, leé `docs/project-context.md`. Ahí están el stack, la arquitectura por módulos (`core`, `photos`, `raffles`), los roles y las convenciones.
- El repo está vacío, salvo `docs/`.
- Es la **fase 1 de 5** de la feature "Base del proyecto y Core". Cada fase incluye backend y frontend:
  1. Esqueleto (esta fase).
  2. Despliegue: ambientes de pruebas y producción.
  3. Autenticación del Admin (pantalla `/admin/login`). No hay rol Operador.
  4. Registro del invitado en la raíz (`/`): tabla de contactos (nombre + identidad) y sesión de dispositivo.
  5. Contactos del Admin (pantalla `/admin/contactos`) e importación.
- El frontend se arma en paralelo con su propia especificación (`docs/prompts/feature-1-fase-1-esqueleto-frontend.md`).
- Las fases siguientes van a agregar tablas (usuarios, contactos) y endpoints sobre esta base, así que la estructura tiene que dejar claro dónde va cada cosa.
- El frontend es otro proyecto (React + TanStack Router y TanStack Query). En desarrollo y en los ambientes desplegados llega a la API por un proxy del mismo origen (Vite o nginx), pero dejá CORS configurado con credenciales para los casos en que se llame desde otro origen.

# Tareas
1. **Proyecto:**
   - Node 22 LTS, ESM (`"type": "module"`) y TypeScript en modo `strict` (`module`/`moduleResolution`: `NodeNext`).
   - **pnpm** como gestor de paquetes, con `"packageManager": "pnpm@<versión>"` en `package.json` y `pnpm-lock.yaml` commiteado (el despliegue de la fase 2 depende de eso).
   - Scripts: `dev` (tsx en modo watch), `build` (tsc), `start`, `typecheck`, `lint`, `format`, `test`, `db:generate`, `db:migrate` y `db:studio`.
   - ESLint (flat config + typescript-eslint) y Prettier.
2. **Framework:** **Express 5** (maneja solo los errores de los handlers async). `app.ts` exporta `createApp()` y arma la app sin llamar a `listen`, para poder testearla. `server.ts` hace el `listen` y el **apagado ordenado**: con SIGTERM o SIGINT cierra el servidor HTTP y el pool de PostgreSQL.
3. **Configuración** (`src/config/env.ts`): valida `process.env` con **zod** al arrancar. Si algo falla, corta con un mensaje claro que nombre las variables con problemas. Las variables son:
   - `NODE_ENV`, `PORT`, `LOG_LEVEL`.
   - `DATABASE_URL`.
   - `CORS_ORIGINS` (lista separada por comas) y `TRUST_PROXY`.
   - `PUBLIC_BASE_URL`, `UPLOADS_DIR`.
   - `SESSION_SECRET` (mínimo 32 caracteres).
   - `ADMIN_INITIAL_USERNAME`, `ADMIN_INITIAL_PASSWORD`.
   - `MAX_PHOTOS_PER_UPLOAD` (entero, por defecto 4).

   Las de sesión y admin todavía no se usan, pero se validan desde ahora. Exportá un objeto `env` tipado: el resto del código nunca lee `process.env` directamente.
4. **Estructura de carpetas:**
   ```
   src/
     app.ts, server.ts
     config/env.ts
     db/client.ts        → Pool de pg + instancia de Drizzle
     db/schema.ts        → reexporta los esquemas de todos los módulos (lo usa drizzle-kit)
     db/migrate.ts       → corre las migraciones por programa (no se ejecuta solo al arrancar)
     shared/http/api-response.ts → ApiResponse y ApiError (código fijo, ver tarea 5)
     shared/http/errors.ts       → atajos que crean ApiError comunes (ver tarea 5)
     shared/http/        → middlewares: requestId, notFound, errorHandler, un helper validate({ body, params, query }) con zod y un helper send(res, apiResponse)
     shared/logger.ts    → pino + pino-http
     modules/core/       → routes.ts con el healthcheck; index.ts exporta el router del módulo
     modules/photos/     → index.ts con un router vacío (se llena en otras features)
     modules/raffles/    → index.ts con un router vacío
   drizzle/              → migraciones generadas
   drizzle.config.ts
   ```
   - Convención de cada módulo, para las fases siguientes: `routes.ts` (HTTP), `service.ts` (reglas de negocio), `repository.ts` (acceso a datos con Drizzle), `schema.ts` (tablas de Drizzle) y `validators.ts` (esquemas zod).
   - Todos los routers se montan bajo `/api`.
5. **Formato de respuesta (obligatorio en toda la API):** creá `src/shared/http/api-response.ts` con **este código exacto**, sin cambiarlo:

```ts
type constructor<T> = {
    statusCode: number;
    title: string;
    message: string;
    success?: boolean;
    data?: T;
    warnings?: unknown[];
};

export class ApiResponse<T = null> {
    statusCode: number;
    title: string;
    message: string;
    success: boolean;
    data: T;
    warnings?: unknown[];

    constructor({ statusCode, message, data, title, success = true, warnings }: constructor<T>) {
        this.statusCode = statusCode;
        this.title = title;
        this.message = message;
        this.success = success;

        if (typeof data === 'undefined') {
            this.data = null as T;
        } else {
            this.data = data;
        }

        if (warnings !== undefined) {
            this.warnings = warnings;
        }
    }
}

export class ApiError<T = null> extends Error {
    statusCode: number;
    message: string;
    title: string;
    success: false;
    data: T;

    constructor({ statusCode, message, data, title }: constructor<T>) {
        super(message);
        this.statusCode = statusCode;
        this.message = message;
        this.success = false;
        this.title = title;

        if (typeof data === 'undefined') {
            this.data = null as T;
        } else {
            this.data = data;
        }
    }

    getResponse() {
        return {
            message: this.message,
            data: this.data,
            title: this.title,
            success: this.success,
            statusCode: this.statusCode
        };
    }
}
```

   - **Éxito:** todo handler responde con `send(res, new ApiResponse({ statusCode, title, message, data }))`. `send` hace `res.status(r.statusCode).json(r)`. No uses `res.json` directo con otra forma.
   - **Errores:** todo error esperado se lanza como `ApiError`. El `errorHandler` responde con `res.status(err.statusCode).json(err.getResponse())`.
   - **Atajos** en `src/shared/http/errors.ts`: funciones que devuelven un `ApiError` con título y mensaje por defecto en español, que se pueden sobrescribir:
     - `badRequest` (400, "Solicitud inválida").
     - `validationError(issues)` (400, "Datos inválidos").
     - `unauthorized` (401, "No autenticado").
     - `forbidden` (403, "Sin permiso").
     - `notFound` (404, "No encontrado").
     - `conflict` (409, "Conflicto").
     - `internalError` (500, "Error interno").
   - Un error de zod devuelve `400` con `title: "Datos inválidos"` y `data: [{ path: "campo.sub", message }]`, un elemento por cada campo.
   - Una ruta inexistente devuelve `404` con `title: "No encontrado"` y un `message` que nombra el método y la ruta.
   - Un error inesperado (cualquier cosa que no sea `ApiError` ni zod) devuelve `500` con `title: "Error interno"`, un mensaje genérico y `data: null`. Nunca incluye el stack ni detalles internos, en ningún entorno. El error completo va al log con su `requestId`.
   - Un JSON mal formado en el body devuelve `400` con el mismo formato, no el HTML por defecto de Express.
   - El `requestId` **no** va en el cuerpo: viaja en el header `x-request-id`.
6. **Logs:** pino con un `requestId` por request (se toma del header `x-request-id` si viene y se devuelve en la respuesta). Redactá `authorization`, `cookie`, `set-cookie` y cualquier campo `password`. En desarrollo usá `pino-pretty`.
7. **Seguridad base:**
   - `helmet`.
   - `cors` con los orígenes de `CORS_ORIGINS` y `credentials: true`.
   - `express.json` con un límite de 1 MB.
   - `trust proxy` según `TRUST_PROXY`.
8. **Base de datos:**
   - Drizzle con `node-postgres` y configuración de `drizzle-kit` apuntando a `src/db/schema.ts` y a `drizzle/`.
   - No crees tablas de negocio, pero dejá funcionando el circuito completo: `db:generate` genera migraciones y `db:migrate` las aplica (aunque todavía no haya ninguna).
9. **Health**, los dos con el formato `ApiResponse`:
   - `GET /api/health/live`: liveness puro. **No toca la base ni ningún servicio externo.** Devuelve siempre `200` con `data: { status: "live", uptimeSeconds }` (entero, `Math.round(process.uptime())`). Lo usan el healthcheck de Docker y el deploy de la fase 2, que buscan el texto `"uptimeSeconds":<entero>` en el JSON.
   - `GET /api/health`: diagnóstico con la base.
   - Si la base responde a `SELECT 1`, devuelve `200` con `data: { status: "ok", db: "ok" }`.
   - Si no, devuelve `503` con `success: false` y `data: { status: "degraded", db: "down" }`. Usá `ApiResponse` con `success: false`, porque es un estado informado y no un error lanzado.
10. **Entorno local:** un `docker-compose.yml` con PostgreSQL 16 que cree dos bases: desarrollo y pruebas. Agregá `.env.example` con todas las variables comentadas y un `.gitignore` que excluya `node_modules`, `dist`, `.env*` (salvo `.env.example`) y la carpeta de uploads.
11. **Pruebas (vitest + supertest):** contra la base de pruebas, con un `.env.test`.
    - Liveness: `200` con `uptimeSeconds` entero, **aun con la base caída**.
    - Healthcheck: `200` con la base arriba.
    - Healthcheck: la respuesta es un `ApiResponse` (`success: true`, `data: { status, db }`).
    - Ruta inexistente: `404` con la forma de `ApiError.getResponse()` (`success: false`, `title`, `message`, `data: null`, `statusCode: 404`).
    - Error de validación: `400` con `data` como lista de `{ path, message }`. Montá una ruta de prueba solo dentro del test, **no** en la app.
    - Error inesperado: `500` sin stack ni detalles internos.
    - JSON mal formado: `400` con el formato de `ApiError`.
    - Cada respuesta trae el header `x-request-id`.
    - Configuración: el arranque falla con un mensaje claro si falta `DATABASE_URL`.
12. **README.md:** requisitos (Node 22, pnpm con corepack, Docker), cómo levantar PostgreSQL con Docker, cómo configurar `.env`, cómo correr las migraciones y los scripts disponibles.
13. **Contrato:** creá `docs/api/contratos.md` con la sección "Fase 1: health", que documenta `GET /api/health/live` y `GET /api/health` según el protocolo de `docs/prompts/equipo-fullstack.md`. Arriba de todo, un párrafo corto que remita a la convención `ApiResponse` / `ApiError` del contexto del proyecto.

# Restricciones
- **No implementes** usuarios, login, contactos ni ninguna tabla o endpoint de negocio: son de las fases 2 a 4.
- Prohibido usar `any`. El código tiene que pasar `typecheck` y `lint` sin errores.
- Un módulo no importa nada de otro módulo, salvo de `core`. `shared/` y `config/` sí se pueden usar desde cualquier lado.
- La configuración sale solo de `env` (paso 3). Nada de valores hardcodeados ni de `process.env` sueltos.
- Las dependencias se instalan en su última versión estable. No agregues librerías fuera de las mencionadas sin justificarlo en el resumen.
- No modifiques nada dentro de `docs/`, salvo `docs/api/contratos.md`.
- No crees un `.env` con secretos reales. Solo `.env.example` y `.env.test` con valores de prueba.

# Entregable final (OBLIGATORIO)
Al terminar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo).
2. Archivos creados o modificados (lista completa).
3. Reglas y decisiones técnicas que implementaste.
4. Dependencias agregadas o efectos secundarios.
5. Qué falta o quedó pendiente (si aplica).

Además, incluí la salida de `pnpm typecheck`, `pnpm lint` y `pnpm test`.

Este resumen lo voy a pasar a otra instancia para continuar.
