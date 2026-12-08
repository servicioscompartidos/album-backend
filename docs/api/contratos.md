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

---

## Fase 3: autenticación

Pantalla: **`/admin/login`** (login del Admin), más la protección de todo `/admin/*` y `/sorteo/*`, "Cerrar sesión" y el modal "Sesión expirada". Módulo: `core` (`src/modules/core/auth-routes.ts`).

Hay un solo rol de gestión: **Admin**. No hay roles ni permisos por pantalla: con sesión de Admin se puede todo lo de gestión.

### La sesión: cookie `album_admin`

El frontend **nunca ve ni manda el token**: lo pone y lo lee el navegador. Para saber si hay sesión, pregunta `GET /api/auth/me`. Axios tiene que ir con `withCredentials: true` (mismo origen: proxy de Vite en desarrollo, nginx en producción).

| Atributo | Valor |
|---|---|
| Nombre | `album_admin` |
| Valor | `base64url(JSON{ sub, username, exp })` + `.` + firma HMAC-SHA256 con `SESSION_SECRET` (base64url). Es opaco para el frontend. |
| `HttpOnly` | Sí (JavaScript no la puede leer). |
| `SameSite` | `Lax` |
| `Path` | `/api` |
| `Max-Age` | `43200` (**12 horas**). El vencimiento también va firmado dentro del valor (`exp`): el servidor no confía solo en el `Max-Age`. |
| `Secure` | **Solo si el request llegó por HTTPS** (`req.secure`: con `TRUST_PROXY=1`, cuando nginx manda `X-Forwarded-Proto: https`). Hoy producción es HTTP, así que la cookie sale **sin** `Secure`; cuando haya HTTPS se vuelve `Secure` sola. |

- La sesión **no se renueva**: dura 12 horas desde el login. Al vencer, cualquier ruta de gestión responde `401` `Sesión expirada` y hay que volver a entrar.
- No hay tabla de sesiones: "Cerrar sesión" borra la cookie del navegador, pero una cookie ya emitida no se puede revocar desde el servidor (para invalidarlas todas se cambia `SESSION_SECRET`).

Esquemas zod (copiados textual de `src/modules/core/validators.ts`):

```ts
import { z } from 'zod';

/**
 * Usuario del Admin, normalizado como se guarda en `admin_users.username`:
 * sin espacios en los extremos y en minúsculas (" Admin " entra como "admin").
 */
export const usernameSchema = z
    .string({ message: 'Escribí tu usuario' })
    .trim()
    .toLowerCase()
    .min(1, { message: 'Escribí tu usuario' });

/** Body de POST /api/auth/login */
export const loginBodySchema = z.object(
    {
        username: usernameSchema,
        // La contraseña no se recorta ni se normaliza: se compara tal cual.
        password: z.string({ message: 'Escribí tu contraseña' }).min(1, { message: 'Escribí tu contraseña' })
    },
    { message: 'Enviá el usuario y la contraseña' }
);
export type LoginBody = z.infer<typeof loginBodySchema>;

/** El Admin con sesión. */
export const sessionAdminSchema = z.object({
    id: z.uuid(),
    username: z.string()
});
export type SessionAdmin = z.infer<typeof sessionAdminSchema>;

/** `data` de POST /api/auth/login y de GET /api/auth/me */
export const authSessionDataSchema = z.object({
    admin: sessionAdminSchema,
    /** Cuándo vence la sesión (ISO 8601 en UTC): 12 horas después del login. */
    expiresAt: z.iso.datetime()
});
export type AuthSessionData = z.infer<typeof authSessionDataSchema>;
```

### `POST /api/auth/login`

- **Acceso:** público.
- **Qué hace:** verifica usuario y contraseña. Si son correctos, pone la cookie `album_admin`, actualiza el último acceso del Admin y devuelve el Admin y el vencimiento de la sesión. Si ya había una sesión, la reemplaza.
- **Body:** `loginBodySchema`. El `username` se normaliza (`trim` + minúsculas) antes de buscarlo: `" ADMIN "` entra igual que `"admin"`. La contraseña se compara tal cual.
- **Éxito:** `200`, `data: AuthSessionData`, con el header `Set-Cookie`.

```http
HTTP/1.1 200 OK
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
Set-Cookie: album_admin=eyJzdWIiOi...Q.Zk3x...; Max-Age=43200; Path=/api; Expires=Tue, 08 Dec 2026 22:30:00 GMT; HttpOnly; SameSite=Lax
```
```json
{
  "statusCode": 200,
  "title": "Sesión iniciada",
  "message": "Ingresaste correctamente.",
  "success": true,
  "data": {
    "admin": { "id": "0b8f6a52-3c1e-4d7a-9f2b-6e5d4c3b2a10", "username": "admin" },
    "expiresAt": "2026-12-08T22:30:00.000Z"
  }
}
```

- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Falta el usuario o la contraseña, vienen vacíos (el usuario, después del `trim`) o no son texto. | `[{ path, message }]` con `path` = `"username"` y/o `"password"`. Si el body no es un objeto (o no hay body): un solo elemento con `path: ""`. |
| 401 | `Credenciales incorrectas` | `El usuario o la contraseña no son correctos.` | El usuario no existe **o** la contraseña no coincide. Es el mismo error para los dos casos (y tarda lo mismo): no revela si el usuario existe. | `null` |
| 429 | `Demasiados intentos` | `Esperá un minuto y volvé a probar.` | Se pasó el límite de intentos fallidos (ver abajo). | `null` |

  Más los comunes (400 `Solicitud inválida` por JSON roto, 413, 500).

- **Límite de intentos:** **5 intentos fallidos por minuto por IP** (la IP es `req.ip`, que detrás de nginx sale de `X-Forwarded-For`). Cuenta como fallido cualquier respuesta `4xx` (401 y también 400); un login correcto **no cuenta**. Ventana fija de 60 s desde el primer intento contado: el 6.º intento dentro de la ventana (aunque traiga la clave correcta) responde `429` hasta que la ventana termina. La respuesta `429` trae el header `Retry-After` (segundos que faltan). El contador vive en la memoria del proceso: se reinicia si se reinicia el backend.

Ejemplo de `400` (los dos campos vacíos):

```json
{
  "message": "Revisa los campos marcados.",
  "data": [
    { "path": "username", "message": "Escribí tu usuario" },
    { "path": "password", "message": "Escribí tu contraseña" }
  ],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

Ejemplo de `400` sin body:

```json
{
  "message": "Revisa los campos marcados.",
  "data": [{ "path": "", "message": "Enviá el usuario y la contraseña" }],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

Ejemplo de `401`:

```json
{
  "message": "El usuario o la contraseña no son correctos.",
  "data": null,
  "title": "Credenciales incorrectas",
  "success": false,
  "statusCode": 401
}
```

Ejemplo de `429`:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 42
```
```json
{
  "message": "Esperá un minuto y volvé a probar.",
  "data": null,
  "title": "Demasiados intentos",
  "success": false,
  "statusCode": 429
}
```

- **Tiempo real:** no emite eventos.

### `POST /api/auth/logout`

- **Acceso:** público (funciona con o sin sesión).
- **Qué hace:** borra la cookie: la devuelve vacía con los mismos atributos y `Max-Age=0`. Responde `200` **siempre**, haya sesión o no (también con una cookie vencida o inválida).
- **Body:** ninguno.
- **Éxito:** `200`, `data: null`.

```http
HTTP/1.1 200 OK
Set-Cookie: album_admin=; Max-Age=0; Path=/api; Expires=Tue, 08 Dec 2026 10:30:00 GMT; HttpOnly; SameSite=Lax
```
```json
{
  "statusCode": 200,
  "title": "Sesión cerrada",
  "message": "Cerraste sesión.",
  "success": true,
  "data": null
}
```

- **Errores:** solo los comunes (en la práctica, ninguno).
- **Tiempo real:** no emite eventos.

### `GET /api/auth/me`

- **Acceso:** Admin (cookie `album_admin`).
- **Qué hace:** dice si hay sesión y de quién. Verifica la firma y el vencimiento de la cookie **y además que el Admin siga existiendo** en la base. Es el endpoint que usa el frontend al cargar (guards de `/admin/*` y `/sorteo/*`, y `/admin/login` para saltarse el formulario si ya hay sesión). No renueva la sesión.
- **Params / query / body:** ninguno.
- **Éxito:** `200`, `data: AuthSessionData` (el `expiresAt` es el de la cookie, el mismo que devolvió el login).

```json
{
  "statusCode": 200,
  "title": "Sesión activa",
  "message": "Tenés una sesión iniciada.",
  "success": true,
  "data": {
    "admin": { "id": "0b8f6a52-3c1e-4d7a-9f2b-6e5d4c3b2a10", "username": "admin" },
    "expiresAt": "2026-12-08T22:30:00.000Z"
  }
}
```

- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Sesión no iniciada` | `Iniciá sesión para continuar.` | No hay cookie, la firma no es válida, el valor está roto, la sesión venció o el Admin ya no existe. | `null` |

```json
{
  "message": "Iniciá sesión para continuar.",
  "data": null,
  "title": "Sesión no iniciada",
  "success": false,
  "statusCode": 401
}
```

  El frontend no muestra el modal "Sesión expirada" por este 401: es la forma normal de saber que no hay sesión.

- **Tiempo real:** no emite eventos.

### Rutas de gestión: `requireAdmin`

Todas las rutas de gestión de las fases siguientes (lo que usan `/admin/*` y `/sorteo/*`) pasan por el middleware `requireAdmin` (exportado por `src/modules/core/index.ts`; es la única forma en que los otros módulos lo usan). En el contrato de cada endpoint de gestión dice **"Acceso: Admin (cookie `album_admin`, `requireAdmin`)"** y vale esto:

- Verifica solo la cookie (firma y vencimiento), **sin consultar la base** en cada request. Si es válida, el handler recibe el Admin en `req.admin = { id, username }`.
- Si no hay cookie, la firma no es válida, el valor está roto o la sesión venció: **`401`**, sin llegar al handler:

```json
{
  "message": "Tu sesión terminó. Iniciá sesión nuevamente.",
  "data": null,
  "title": "Sesión expirada",
  "success": false,
  "statusCode": 401
}
```

- El frontend, ante un `401` de cualquier endpoint de gestión (todos salvo `/auth/login` y `/auth/me`), abre el modal "Sesión expirada" con ese `title` y `message`.
- Un Admin borrado de la base con una cookie todavía vigente sigue pasando `requireAdmin` hasta que la cookie vence (pero `GET /api/auth/me` ya le responde `401`). En esta fase no hay gestión de admins, así que en la práctica no pasa.

### Datos de prueba

- Al arrancar, si la tabla `admin_users` está vacía, el backend crea el **admin inicial** con `ADMIN_INITIAL_USERNAME` y `ADMIN_INITIAL_PASSWORD` del `.env` (el usuario se guarda normalizado). Si ya hay un admin, no hace nada (no cambia su clave).
- En desarrollo, el admin de prueba es el del `.env` del backend (ver el README del backend). En modo mocks (MSW), los ejemplos de este contrato usan `admin` / `clave-de-ejemplo` como login válido.

**Probar a mano** (backend en `localhost:3000`; `-c`/`-b` guardan y mandan la cookie):

```bash
# Login correcto: 200 y Set-Cookie
curl -i -c cookies.txt -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
# Login incorrecto: 401
curl -i -H 'content-type: application/json' -d '{"username":"admin","password":"mala"}' http://localhost:3000/api/auth/login
# Body inválido: 400 con path
curl -i -H 'content-type: application/json' -d '{"username":"  ","password":""}' http://localhost:3000/api/auth/login
# Con sesión: 200
curl -i -b cookies.txt http://localhost:3000/api/auth/me
# Sin sesión: 401
curl -i http://localhost:3000/api/auth/me
# Logout: 200 y Set-Cookie con Max-Age=0
curl -i -b cookies.txt -c cookies.txt -X POST http://localhost:3000/api/auth/logout
```

---

## Fase 4: registro del invitado

Pantalla: **`/`** (registro del invitado con nombre e identidad; con el teléfono ya registrado, más adelante, el listado de álbumes). Además, la base de todo lo que el participante hace en los eventos (feature 2). Módulo: `core` (`src/modules/core/participant-routes.ts`).

El invitado se registra **una sola vez** en la raíz. El token que recibe es **del contacto, no de un evento**: con él entra a todos los eventos. Si lo pierde (borró los datos del navegador, cambió de teléfono), se vuelve a registrar con la misma identidad y recupera el mismo contacto.

### El token de dispositivo: header `X-Device-Token`

| Acuerdo | Valor |
|---|---|
| Qué es | 32 bytes aleatorios en base64url (**43 caracteres** `[A-Za-z0-9_-]`). Es opaco para el frontend. |
| Cuándo se recibe | **Solo** en la respuesta de `POST /api/participantes/registro` (`data.token`). No hay otra forma de volver a verlo: el servidor guarda únicamente su SHA-256. |
| Dónde lo guarda el frontend | En el almacenamiento del navegador (por ejemplo `localStorage`), para que sobreviva a recargas y cortes de señal. |
| Cómo viaja | En el header **`X-Device-Token: <token>`** de cada request del participante. **No es una cookie** (no se mezcla con la cookie `album_admin` del Admin). Axios lo agrega en la instancia única si lo tiene guardado. |
| Vencimiento | No vence. Un contacto puede tener varios tokens válidos a la vez (uno por teléfono o por cada vez que se registró). |
| Cuándo deja de servir | Si se borra el contacto (fase 5): sus sesiones se borran con él y el token responde `401`. Desactivar un contacto **no** invalida el token (el estado solo cuenta para los sorteos). |
| Logs | El header se redacta en los logs del backend (`[REDACTED]`). |

### La identidad

- Número de identidad de Honduras: 13 dígitos, formato **`0000-0000-00000`** (4-4-5).
- Se acepta con o sin guiones (cada guion, si viene, tiene que estar en su lugar) y con espacios alrededor. Se guarda, se compara y se devuelve **siempre con guiones**: `"0801199704643"`, `"0801-1997-04643"` y `" 0801-1997-04643 "` son el mismo contacto, `"0801-1997-04643"`.
- Cualquier otra cosa da `400` con `path: "identidad"`: 12 o 14 dígitos, letras, guiones en otro lugar (`"080-11997-04643"`), espacios en el medio, o un valor que no es texto.
- El esquema es el mismo que va a usar la gestión de contactos del Admin (fase 5).

Esquemas zod (copiados textual de `src/modules/core/validators.ts`):

```ts
import { z } from 'zod';

export const IDENTIDAD_MESSAGE = 'Escribí una identidad válida (0000-0000-00000).';
export const NAME_MESSAGE = 'Escribí tu nombre.';

/**
 * Identidad de Honduras (13 dígitos, 4-4-5). Acepta los 13 dígitos con o sin guiones en su lugar
 * (y espacios alrededor) y la transforma a la forma con guiones, que es como se guarda y se compara:
 * "0801199704643", "0801-1997-04643" y " 0801-1997-04643 " → "0801-1997-04643".
 */
export const identidadSchema = z
    .string({ message: IDENTIDAD_MESSAGE })
    .trim()
    .regex(/^\d{4}-?\d{4}-?\d{5}$/, { message: IDENTIDAD_MESSAGE })
    .transform((value) => {
        const digits = value.replaceAll('-', '');
        return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
    });

/** Nombre de un contacto: sin espacios en los extremos, entre 2 y 100 caracteres. */
export const contactNameSchema = z
    .string({ message: NAME_MESSAGE })
    .trim()
    .min(2, { message: NAME_MESSAGE })
    .max(100, { message: NAME_MESSAGE });

/** Body de POST /api/participantes/registro */
export const registroBodySchema = z.object(
    {
        name: contactNameSchema,
        identidad: identidadSchema
    },
    { message: 'Enviá tu nombre y tu identidad.' }
);
export type RegistroBody = z.infer<typeof registroBodySchema>;

/** El participante registrado (un contacto). `identidad` siempre con guiones. */
export const participanteSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    identidad: z.string().regex(/^\d{4}-\d{4}-\d{5}$/)
});
export type Participante = z.infer<typeof participanteSchema>;

/** `data` de POST /api/participantes/registro */
export const registroDataSchema = z.object({
    participante: participanteSchema,
    /** Token del dispositivo. Se devuelve solo acá: el frontend lo guarda y lo manda en `X-Device-Token`. */
    token: z.string().min(1)
});
export type RegistroData = z.infer<typeof registroDataSchema>;

/** `data` de GET /api/participantes/me */
export const participanteMeDataSchema = z.object({
    participante: participanteSchema
});
export type ParticipanteMeData = z.infer<typeof participanteMeDataSchema>;
```

Nota para el formulario: como `registroBodySchema` transforma la identidad, en React Hook Form el valor que llega al `onSubmit` ya viene con guiones. Se puede mandar así o tal cual lo escribió la persona: el backend normaliza igual.

### `POST /api/participantes/registro`

- **Acceso:** público (no hace falta token; si viene `X-Device-Token`, se ignora).
- **Qué hace:** busca el contacto por la identidad normalizada.
  - Si **no existe**, lo crea (origen `registro`, estado `activo`) y responde **`201`**.
  - Si **ya existe**, lo reutiliza y responde **`200`**. **Conserva el nombre guardado**: el `name` del body no pisa el existente, y la respuesta trae el nombre guardado (el frontend tiene que mostrar ese, no el que escribió la persona).
  - En los dos casos crea una **sesión de dispositivo nueva** y devuelve su token. Los tokens anteriores del mismo contacto siguen sirviendo.
  - Un contacto `desactivado` se registra igual (el estado solo cuenta para los sorteos).
  - Dos registros simultáneos con la misma identidad nueva crean **un solo** contacto (uno responde `201` y el otro `200`, o los dos `200` si ya existía); ninguno falla.
- **Body:** `registroBodySchema`.
- **Éxito:** `201` (contacto nuevo) o `200` (contacto existente), `data: RegistroData`. Mismo `title` en los dos; cambia el `message`.

Contacto nuevo:

```http
HTTP/1.1 201 Created
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 201,
  "title": "Registro listo",
  "message": "Te registraste correctamente.",
  "success": true,
  "data": {
    "participante": {
      "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
      "name": "María López",
      "identidad": "0801-1997-04643"
    },
    "token": "q3V9mXr2LkT8wZp0Yb4NcHd6Js1Ue7Gf5Ai2Ro9Ql8M"
  }
}
```

Contacto existente (misma identidad, escrita sin guiones y con otro nombre: vuelve el nombre guardado y un token nuevo):

```http
HTTP/1.1 200 OK
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 200,
  "title": "Registro listo",
  "message": "Recuperamos tu registro.",
  "success": true,
  "data": {
    "participante": {
      "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
      "name": "María López",
      "identidad": "0801-1997-04643"
    },
    "token": "Zx8Wq1Ev2Rb3Tn4Ym5Uh6Ij7Ok8Pl9As0Dd1Ff2Gg3h"
  }
}
```

- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Falta el nombre o la identidad, no son texto, el nombre tiene menos de 2 o más de 100 caracteres (después del `trim`) o la identidad no tiene el formato. | `[{ path, message }]` con `path` = `"name"` (message `Escribí tu nombre.`) y/o `"identidad"` (message `Escribí una identidad válida (0000-0000-00000).`). Si el body no es un objeto (o no hay body): un solo elemento con `path: ""` y message `Enviá tu nombre y tu identidad.`. |
| 429 | `Demasiados intentos` | `Esperá un minuto y volvé a probar.` | Se pasó el límite de registros por IP (ver abajo). | `null` |

  Más los comunes (400 `Solicitud inválida` por JSON roto, 413, 500).

- **Límite:** **20 registros por minuto por IP** (`req.ip`; detrás de nginx sale de `X-Forwarded-For`). Cuentan **todos** los intentos: los exitosos y los fallidos (también los `400`). Ventana fija de 60 s desde el primer intento: el 21.º intento dentro de la ventana responde `429` hasta que la ventana termina, con el header `Retry-After` (segundos que faltan). El contador vive en la memoria del proceso. Ojo: en un evento muchos invitados pueden compartir la IP pública del wifi; 20 por minuto es el valor de esta fase y se puede subir si hace falta.

Ejemplo de `400` (nombre de una letra e identidad de 12 dígitos):

```json
{
  "message": "Revisa los campos marcados.",
  "data": [
    { "path": "name", "message": "Escribí tu nombre." },
    { "path": "identidad", "message": "Escribí una identidad válida (0000-0000-00000)." }
  ],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

Ejemplo de `400` sin body:

```json
{
  "message": "Revisa los campos marcados.",
  "data": [{ "path": "", "message": "Enviá tu nombre y tu identidad." }],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

Ejemplo de `429`:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 37
```
```json
{
  "message": "Esperá un minuto y volvé a probar.",
  "data": null,
  "title": "Demasiados intentos",
  "success": false,
  "statusCode": 429
}
```

- **Tiempo real:** no emite eventos.

### `GET /api/participantes/me`

- **Acceso:** participante (header `X-Device-Token`).
- **Qué hace:** dice de quién es el token de este teléfono. Además registra el último uso de la sesión (`last_seen_at`). Es lo que usa el frontend al cargar `/` (y los guards de las páginas de eventos) para saber si el teléfono ya está registrado.
- **Params / query / body:** ninguno.
- **Éxito:** `200`, `data: ParticipanteMeData`.

```json
{
  "statusCode": 200,
  "title": "Registro activo",
  "message": "Este teléfono está registrado.",
  "success": true,
  "data": {
    "participante": {
      "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
      "name": "María López",
      "identidad": "0801-1997-04643"
    }
  }
}
```

- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Registro no encontrado` | `Registrate para continuar.` | No viene el header, viene vacío o con un token que no existe (inventado, mal copiado o de un contacto borrado). | `null` |

```json
{
  "message": "Registrate para continuar.",
  "data": null,
  "title": "Registro no encontrado",
  "success": false,
  "statusCode": 401
}
```

  Ante este `401` el frontend borra el token guardado y muestra el formulario de registro (en `/`) o manda a `/?redirect=...` (desde un evento).

- **Tiempo real:** no emite eventos.

### Rutas del participante: `requireParticipant`

Todas las rutas del participante de las features siguientes (listado de álbumes, entrar a un evento, boleto, subida, galería, presentación) pasan por el middleware `requireParticipant` (exportado por `src/modules/core/index.ts`). En el contrato de cada una dice **"Acceso: participante (`X-Device-Token`, `requireParticipant`)"** y vale esto:

- Lee `X-Device-Token`, busca la sesión por el SHA-256 del token **en la base** (el token no está firmado, así que siempre se consulta) y deja al handler el contacto en `req.participante = { id, name, identidad }`.
- Sin header, con un token que no existe o de un contacto borrado: **`401`** con el mismo cuerpo de `GET /api/participantes/me` (`Registro no encontrado` / `Registrate para continuar.`), sin llegar al handler.
- No actualiza `last_seen_at` (eso lo hace solo `GET /api/participantes/me`).
- El frontend, ante un `401` de una ruta del participante, borra el token del teléfono y manda al registro de la raíz (`/?redirect=<la página que se quería abrir>`).

### Datos de prueba

- No hace falta ningún dato previo: cualquier identidad válida crea un contacto nuevo. En desarrollo, por ejemplo, `0801-1997-04643`.
- En modo mocks (MSW): los mocks guardan los registros en memoria por identidad. `POST` con una identidad nueva responde `201` con el nombre enviado; con una identidad ya registrada (de entrada, `0801-1997-04643` / `María López`) responde `200` con el nombre guardado y un token nuevo. `GET /me` con un token que emitió el mock responde `200` con ese participante; sin token o con uno desconocido, `401`. Como el backend, el 21.º intento de registro en un minuto da `429`.

**Probar a mano** (backend en `localhost:3000`):

```bash
# Registro nuevo: 201 y token (copialo)
curl -i -H 'content-type: application/json' \
  -d '{"name":"María López","identidad":"0801199704643"}' http://localhost:3000/api/participantes/registro
# Misma identidad, otro formato y otro nombre: 200, mismo id, nombre original y token nuevo
curl -i -H 'content-type: application/json' \
  -d '{"name":"Otra","identidad":" 0801-1997-04643 "}' http://localhost:3000/api/participantes/registro
# Datos inválidos: 400 con path name e identidad
curl -i -H 'content-type: application/json' -d '{"name":"M","identidad":"080119970464"}' http://localhost:3000/api/participantes/registro
# Con token: 200
curl -i -H 'X-Device-Token: <token>' http://localhost:3000/api/participantes/me
# Sin token o con uno inventado: 401
curl -i http://localhost:3000/api/participantes/me
curl -i -H 'X-Device-Token: inventado' http://localhost:3000/api/participantes/me
```
