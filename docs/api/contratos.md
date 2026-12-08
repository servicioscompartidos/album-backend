# Contratos de la API

Todas las respuestas de la API siguen la convención `ApiResponse` / `ApiError` descrita en `docs/project-context.md` (sección "Convenciones"): los éxitos son `{ statusCode, title, message, success: true, data, warnings? }` y los errores son `{ statusCode, title, message, success: false, data }` (lo que devuelve `ApiError.getResponse()`). El `statusCode` del cuerpo coincide siempre con el status HTTP y el `requestId` viaja en el header `x-request-id` (si el request lo trae, se devuelve el mismo; si no, lo genera el servidor). Este documento no repite esa convención: cada endpoint describe solo su `data`, sus status y sus errores.

**Errores comunes a toda la API** (valen para cualquier endpoint, también los de fases siguientes):

| Status | `title` | Cuándo | `data` |
|---|---|---|---|
| 400 | `Solicitud inválida` | El body no es un JSON válido. | `null` |
| 400 | `Datos inválidos` | Falla la validación zod de params, query o body. | `[{ path, message }]`, un elemento por campo (`path` con puntos: `"campo.sub"`; `""` si el problema es del objeto entero). |
| 404 | `No encontrado` | La ruta no existe. El `message` nombra el método y la ruta. | `null` |
| 413 | `Solicitud demasiado grande` | El body JSON supera 1 MB. | `null` |
| 500 | `Error interno` | Error inesperado. El mensaje es genérico; nunca trae stack ni detalles internos. | `null` |

Ejemplo de ruta inexistente (`GET /api/no-existe`), que sirve de referencia de la forma de `ApiError`:

```http
HTTP/1.1 404 Not Found
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "message": "No existe la ruta GET /api/no-existe.",
  "data": null,
  "title": "No encontrado",
  "success": false,
  "statusCode": 404
}
```

Ejemplo de error inesperado:

```json
{
  "message": "Ocurrió un error inesperado. Intenta de nuevo en unos minutos.",
  "data": null,
  "title": "Error interno",
  "success": false,
  "statusCode": 500
}
```

Ejemplo de error de validación (ilustrativo: en la fase 1 ningún endpoint recibe datos):

```json
{
  "message": "Revisa los campos marcados.",
  "data": [
    { "path": "nombre", "message": "Requerido" },
    { "path": "contacto.correo", "message": "Correo inválido" }
  ],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

---

## Fase 1: health

Pantalla: ninguna propia. El frontend la usa para verificar la conexión con la API (por ejemplo, un indicador de estado o la verificación de integración). Módulo: `core` (`src/modules/core/routes.ts`).

Esquemas zod de `data` (copiados textual de `src/modules/core/validators.ts`). Ninguno de los dos endpoints recibe params, query ni body.

```ts
import { z } from 'zod';

/** `data` de GET /api/health/live */
export const healthLiveDataSchema = z.object({
    status: z.literal('live'),
    uptimeSeconds: z.number().int().nonnegative()
});
export type HealthLiveData = z.infer<typeof healthLiveDataSchema>;

/** Ambiente en el que corre el backend (`APP_ENV`). Desde la fase 2. */
export const appEnvSchema = z.enum(['local', 'pruebas', 'prod']);
export type AppEnv = z.infer<typeof appEnvSchema>;

/** `data` de GET /api/health (200 con la base arriba, 503 con la base caída) */
export const healthDataSchema = z.discriminatedUnion('status', [
    z.object({ status: z.literal('ok'), db: z.literal('ok'), appEnv: appEnvSchema }),
    z.object({ status: z.literal('degraded'), db: z.literal('down'), appEnv: appEnvSchema })
]);
export type HealthData = z.infer<typeof healthDataSchema>;
```

### `GET /api/health/live`

- **Acceso:** público, sin autenticación.
- **Qué hace:** liveness puro. **No toca la base ni ningún servicio externo**, así que responde 200 aun con la base caída. Lo usan el `HEALTHCHECK` de Docker y el deploy, que buscan el texto `"uptimeSeconds":<entero>` en el JSON.
- **Params / query / body:** ninguno.
- **Éxito:** `200`, `data: { status: "live", uptimeSeconds }`, donde `uptimeSeconds` es un entero (segundos desde que arrancó el proceso, `Math.round(process.uptime())`).

```http
HTTP/1.1 200 OK
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 200,
  "title": "Servicio activo",
  "message": "El servicio está en funcionamiento.",
  "success": true,
  "data": { "status": "live", "uptimeSeconds": 42 }
}
```

- **Errores:** solo los comunes (en la práctica, ninguno).
- **Tiempo real:** no emite eventos.

### `GET /api/health`

- **Acceso:** público, sin autenticación.
- **Qué hace:** diagnóstico con la base: ejecuta `SELECT 1` contra PostgreSQL. No se usa para el healthcheck de Docker.
- **Params / query / body:** ninguno.
- **Éxito (base arriba):** `200`, `data: { status: "ok", db: "ok", appEnv }`. `appEnv` (agregado en la fase 2) es el `APP_ENV` del backend: `local`, `pruebas` o `prod`.

```http
HTTP/1.1 200 OK
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 200,
  "title": "Servicio operativo",
  "message": "El servicio y la base de datos responden correctamente.",
  "success": true,
  "data": { "status": "ok", "db": "ok", "appEnv": "local" }
}
```

- **Base caída:** `503` con `success: false` y `data: { status: "degraded", db: "down", appEnv }`. Es un **estado informado** (un `ApiResponse` con `success: false`), no un error lanzado: a diferencia de los `ApiError`, aquí `data` **no** es `null` sino el estado. El cliente HTTP del frontend, como todo `success: false`, lo convierte en `ApiClientError`; el `data` del error trae `{ status: "degraded", db: "down", appEnv }`.

```http
HTTP/1.1 503 Service Unavailable
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 503,
  "title": "Servicio degradado",
  "message": "La base de datos no responde. Algunas funciones no están disponibles.",
  "success": false,
  "data": { "status": "degraded", "db": "down", "appEnv": "local" }
}
```

- **Errores:** además del 503 de arriba, solo los comunes.
- **Tiempo real:** no emite eventos.

**Probar a mano** (backend en `localhost:3000`):

```bash
curl -i http://localhost:3000/api/health/live
curl -i http://localhost:3000/api/health
curl -i http://localhost:3000/api/no-existe
```

---

## Fase 2: despliegue

Pantalla: ninguna. En esta fase el "contrato" son los acuerdos entre los dos contenedores de un mismo ambiente: el del backend (stack `album-backend-<APP_ENV>`) y el nginx del frontend (stack `album-frontend-<APP_ENV>`). Los dos stacks usan su propio `compose.deploy.yaml` y el mismo valor de `APP_ENV`.

### Ambientes (`APP_ENV`)

| Valor | Dónde | Desde |
|---|---|---|
| `local` | Desarrollo (`pnpm dev`). Es el valor por defecto si la variable no está. | cualquiera |
| `pruebas` | Solo el ensayo local de los `compose.deploy.yaml` (no hay ambiente de pruebas en el servidor). | local |
| `prod` | Stacks `album-backend-prod` y `album-frontend-prod`. | `main` |

Ningún otro valor es válido: el backend no arranca con otro (`APP_ENV: Tiene que ser local, pruebas o prod` en el log) y los dos `compose.deploy.yaml` no levantan si falta.

### Red compartida

- Nombre: **`album-${APP_ENV}-net`** → `album-pruebas-net` y `album-prod-net`. Driver `bridge`.
- **La crea el stack del backend** (red `app-net` con `name: album-${APP_ENV}-net`). El stack del frontend la declara `external: true` con el mismo nombre. Por eso el stack del backend de un ambiente se levanta **antes** que el del frontend.
- En esa red, el backend es **`backend:3000`** (nombre del servicio de compose y puerto interno; HTTP, sin TLS). El upstream por defecto del nginx es `http://backend:3000`.
- `postgres` y `migrator` también están en esa red, pero el frontend no les habla. PostgreSQL no publica puerto en el host.
- El backend publica `${BACKEND_HOST_PORT}:3000` en el host solo para el health del deploy (runner) y diagnóstico. Los usuarios entran siempre por el frontend.

### Proxy de `/api` (nginx → backend)

| Acuerdo | Valor |
|---|---|
| Rutas | `location /api/` → `http://backend:3000` **sin reescribir el path** (el backend sirve todo bajo `/api`: `/api/health/live` llega como `/api/health/live`). |
| Resolución | `resolver 127.0.0.11` y upstream en una variable: nginx arranca aunque el backend todavía no exista y lo encuentra cuando aparece. Mientras no está, `/api/*` responde 502 de nginx (no es un `ApiResponse`). |
| Headers que reenvía nginx | `Host` (`$host`), `X-Forwarded-For` (`$proxy_add_x_forwarded_for`), `X-Forwarded-Proto` (`$scheme`), `X-Request-Id` (el que trae el cliente; si no trae, `$request_id` de nginx). |
| `X-Request-Id` | El backend acepta un id entrante que cumpla `^[\w.:-]{1,128}$` (el `$request_id` de nginx, 32 hex, cumple), lo usa en sus logs y lo devuelve en el header `x-request-id` de la respuesta. Si no es válido, genera un UUID. |
| `TRUST_PROXY` | El backend corre con `TRUST_PROXY=1` (un salto: el nginx). Así `req.ip` y `req.protocol` salen de `X-Forwarded-For` / `X-Forwarded-Proto`. |
| Límite de body | nginx: `client_max_body_size 25m`. El backend: JSON hasta 1 MB (413 `Solicitud demasiado grande` del backend) y, cuando exista la subida de fotos, un límite por request **menor o igual a 25 MB**. Si alguna vez el backend necesita más, se cambia primero el nginx (`CAMBIO DE CONTRATO despliegue`). Un body de más de 25 MB lo corta nginx con su propio 413 (no es un `ApiResponse`). |
| Buffering y timeouts | `/api/` **sin buffering** (`proxy_buffering off`, `proxy_request_buffering off`), `proxy_http_version 1.1` con `Connection ""`, y `proxy_read_timeout` / `proxy_send_timeout` de **3600 s** (conexiones SSE de hasta 1 hora). |
| SSE | Cuando se implemente el tiempo real, el backend manda `X-Accel-Buffering: no` en cada respuesta SSE (y `Cache-Control: no-cache`). |

### Health

- `GET /api/health/live`: lo usan el `HEALTHCHECK` del contenedor del backend (`http://localhost:3000/api/health/live`), el deploy del backend (`HEALTH_URL` del repo backend, contra el puerto publicado) y el deploy del frontend (el origen de su `HEALTH_URL` + `/api/health/live`, a través de nginx). No toca la base. Sin cambios respecto de la fase 1.
- `GET /api/health`: desde esta fase `data` incluye **`appEnv`** (el `APP_ENV` del backend). Ver "Fase 1: health". Es un campo agregado: no cambia ni quita los existentes.

### Mismo origen

En pruebas y producción el navegador habla solo con el nginx del frontend (`/api` es relativo), así que no hay CORS ni cookies entre sitios. Igual, el backend exige `CORS_ORIGINS` (la URL pública del frontend de ese ambiente) y `PUBLIC_BASE_URL` (la misma URL: a donde apuntan los QR).
