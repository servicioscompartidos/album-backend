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

---

## Fase 5: contactos del Admin

> **RETIRADA en la feature 2, fase 2.** Ningún endpoint de `/api/contactos` existe ya (responden `404 No encontrado`) y los contactos perdieron el estado global (activo/desactivado). Se deja como historial; lo vigente está en "Feature 2, fase 2: participantes del evento", más abajo.

Pantalla: **`/admin/contactos`** (lista con resumen, búsqueda, filtro y paginación; alta, edición, desactivar/reactivar, eliminar e importación masiva con avance en vivo). Módulo: `core` (`src/modules/core/contact-routes.ts`, `contact-service.ts`, `contact-import.ts`; el helper SSE es `src/shared/http/sse.ts`).

**Acceso de todas las rutas:** Admin (cookie `album_admin`, `requireAdmin`). Sin sesión válida: `401` `Sesión expirada` / `Tu sesión terminó. Iniciá sesión nuevamente.` (igual que la fase 3, `data: null`). Se omite de las tablas de errores de abajo.

Esquemas zod: salen de `src/modules/core/validators.ts` (sección "Fase 5"). El nombre y la identidad son los mismos de la fase 4 (`contactNameSchema`, `identidadSchema`): la identidad acepta 13 dígitos con o sin guiones y se guarda y devuelve **siempre con guiones**.

### Esquemas

```ts
/** Contacto en todas las respuestas. Fechas en ISO 8601 UTC. */
export const contactoSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    identidad: z.string().regex(/^\d{4}-\d{4}-\d{5}$/),
    status: z.enum(['activo', 'desactivado']),
    deactivationKind: z.enum(['manual', 'premio']).nullable(),
    deactivationReason: z.string().nullable(),
    deactivatedAt: z.iso.datetime().nullable(),
    origin: z.enum(['registro', 'manual', 'importacion']),
    createdAt: z.iso.datetime()
});
export const contactoDataSchema = z.object({ contacto: contactoSchema });

export const contactoIdParamsSchema = z.object({
    id: z.uuid({ message: 'El id del contacto no es válido.' })
});

export const listarContactosQuerySchema = z.object({
    buscar: z.string().trim().max(100, { message: 'La búsqueda admite hasta 100 caracteres.' }).optional(),
    estado: z.enum(['todos', 'activos', 'desactivados'], { message: 'El estado debe ser todos, activos o desactivados.' }).default('todos'),
    pagina: z.coerce.number({ message: 'La página debe ser un número.' }).int().min(1, { message: 'La página mínima es 1.' }).default(1),
    porPagina: z.coerce.number({ message: 'El tamaño de página debe ser un número.' }).int()
        .min(1, { message: 'El tamaño de página mínimo es 1.' })
        .max(100, { message: 'El tamaño de página máximo es 100.' }).default(50)
});

export const listarContactosDataSchema = z.object({
    contactos: z.array(contactoSchema),
    paginacion: z.object({ pagina: z.number().int(), porPagina: z.number().int(), total: z.number().int(), totalPaginas: z.number().int() }),
    resumen: z.object({ total: z.number().int(), activos: z.number().int(), desactivados: z.number().int(), desactivadosPorPremio: z.number().int() })
});

export const crearContactoBodySchema = z.object(
    { name: contactNameSchema, identidad: identidadSchema },
    { message: 'Enviá el nombre y la identidad.' }
);

export const editarContactoBodySchema = z
    .object({ name: contactNameSchema.optional(), identidad: identidadSchema.optional() }, { message: 'Enviá el nombre o la identidad.' })
    .refine((body) => body.name !== undefined || body.identidad !== undefined, { message: 'Enviá el nombre o la identidad.' });

export const reactivarContactoBodySchema = z
    .object({ confirmar: z.boolean({ message: 'confirmar debe ser verdadero o falso.' }).optional() })
    .optional();

// Heredados de la fase 4:
//   contactNameSchema = z.string({ message: 'Escribí tu nombre.' }).trim().min(2, { message: 'Escribí tu nombre.' }).max(100, { message: 'Escribí tu nombre.' })
//   identidadSchema   = z.string({ message: IDENTIDAD_MESSAGE }).trim().regex(/^\d{4}-?\d{4}-?\d{5}$/, { message: IDENTIDAD_MESSAGE }).transform(→ con guiones)
//   IDENTIDAD_MESSAGE = 'Escribí una identidad válida (0000-0000-00000).'

/** Valor crudo de una celda de la planilla: el backend valida cada fila, no el frontend. */
const celdaSchema = z.union([z.string(), z.number(), z.null()]).optional();

export const importarContactosBodySchema = z.object(
    {
        nombreArchivo: z.string({ message: 'Enviá el nombre del archivo.' }).trim()
            .min(1, { message: 'Enviá el nombre del archivo.' }).max(255, { message: 'El nombre del archivo es demasiado largo.' }),
        filas: z.array(
            z.object({
                fila: z.number().int().min(1), // número de fila en la planilla (encabezado = 1)
                name: celdaSchema,
                identidad: celdaSchema
            }),
            { message: 'Enviá las filas de la planilla.' }
        )
            .min(1, { message: 'La planilla no tiene filas para importar.' })
            .max(50_000, { message: 'Podés importar hasta 50.000 filas por vez.' })
    },
    { message: 'Enviá el nombre del archivo y las filas.' }
);

export const importacionEstadoSchema = z.enum(['procesando', 'terminada', 'fallida']);

/** `data.importacion` de los eventos `progreso`. */
export const importacionProgresoSchema = z.object({
    id: z.string(),
    estado: importacionEstadoSchema,
    total: z.number().int(),
    procesadas: z.number().int(),
    creadas: z.number().int(),
    yaExistian: z.number().int(),
    invalidas: z.number().int(),
    repetidas: z.number().int()
});

/** `data.importacion` de `fin`, `fallo` y de GET /api/contactos/importaciones/:id. */
export const importacionSchema = importacionProgresoSchema.extend({
    nombreArchivo: z.string(),
    avisosOmitidos: z.number().int() // avisos que no entraron en `warnings` por pasar el máximo de 1.000
});
export const importacionDataSchema = z.object({ importacion: importacionSchema });
export const importacionProgresoDataSchema = z.object({ importacion: importacionProgresoSchema });

export const importacionAvisoSchema = z.object({ fila: z.number().int(), identidad: z.string(), motivo: z.string() });

/** `data` de POST /api/contactos/importaciones (202) y del 409 `Importación en curso` (ahí solo trae `id`). */
export const importacionIniciadaDataSchema = z.object({ importacion: z.object({ id: z.string(), total: z.number().int() }) });
```

Ejemplo de contacto (así viene en todas las respuestas; los campos de desactivación son `null` si está activo):

```json
{
  "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
  "name": "María López",
  "identidad": "0801-1997-04643",
  "status": "desactivado",
  "deactivationKind": "manual",
  "deactivationReason": "Desactivado manualmente",
  "deactivatedAt": "2026-12-09T15:04:05.123Z",
  "origin": "importacion",
  "createdAt": "2026-12-01T10:00:00.000Z"
}
```

Reglas del contacto:
- `status = 'activo'` ⇔ `deactivationKind`, `deactivationReason` y `deactivatedAt` son `null` (también lo exige un `CHECK` en la base).
- `deactivationKind = 'manual'` lo escribe el Admin con "desactivar" (`deactivationReason` = `Desactivado manualmente`). `'premio'` lo va a escribir el sorteo de Rifas (todavía no existe; el `deactivationReason` lo arma Rifas, por ejemplo `Ganó "Smart TV" en la rifa de fin de año`).
- `origin`: `registro` (el invitado se registró en `/`), `manual` (alta del Admin), `importacion`.

### `GET /api/contactos`

- **Qué hace:** lista paginada, con búsqueda y filtro de estado, más el resumen de toda la lista.
- **Query:** `listarContactosQuerySchema`.
  - `buscar` (opcional): busca en el nombre sin distinguir mayúsculas ni tildes (`jose` encuentra `José`) y, si trae dígitos, también en la identidad sin guiones (`0801199` encuentra `0801-1997-04643`). `%` y `_` se toman literalmente. Vacío = sin búsqueda.
  - `estado`: `todos` (default), `activos`, `desactivados`.
  - `pagina` (default 1) y `porPagina` (default 50, entre 1 y 100).
- **Orden:** por nombre (sin tildes ni mayúsculas, ascendente) y después `id`: estable entre páginas.
- **Éxito:** `200`, `data: ListarContactosData`. El **`resumen` es de toda la lista** (no cambia con `buscar` ni `estado`); `paginacion.total` es el del filtro actual. `totalPaginas` es `0` si no hay resultados. Una página más allá de la última devuelve `contactos: []` (no es error). `desactivados` incluye a los de premio (`desactivadosPorPremio` es un subconjunto).

```json
{
  "statusCode": 200,
  "title": "Contactos",
  "message": "Lista de contactos.",
  "success": true,
  "data": {
    "contactos": [
      {
        "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
        "name": "María López",
        "identidad": "0801-1997-04643",
        "status": "activo",
        "deactivationKind": null,
        "deactivationReason": null,
        "deactivatedAt": null,
        "origin": "registro",
        "createdAt": "2026-12-01T10:00:00.000Z"
      }
    ],
    "paginacion": { "pagina": 1, "porPagina": 50, "total": 1, "totalPaginas": 1 },
    "resumen": { "total": 1250, "activos": 1230, "desactivados": 20, "desactivadosPorPremio": 12 }
  }
}
```

| Status | `title` | Cuándo | `data` |
|---|---|---|---|
| 400 | `Datos inválidos` | `estado` desconocido, `pagina` < 1 o no numérica, `porPagina` fuera de 1–100, `buscar` de más de 100 caracteres. | `[{ path: "estado" \| "pagina" \| "porPagina" \| "buscar", message }]` |

### `POST /api/contactos`

- **Body:** `crearContactoBodySchema`. Crea el contacto `activo` con `origin = 'manual'`.
- **Éxito:** `201`, `data: ContactoData`.

```json
{
  "statusCode": 201,
  "title": "Contacto agregado",
  "message": "Contacto agregado.",
  "success": true,
  "data": { "contacto": { "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c", "name": "María López", "identidad": "0801-1997-04643", "status": "activo", "deactivationKind": null, "deactivationReason": null, "deactivatedAt": null, "origin": "manual", "createdAt": "2026-12-09T15:04:05.123Z" } }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Nombre de menos de 2 o más de 100 caracteres, identidad con formato inválido, body que no es un objeto. | `[{ path: "name" \| "identidad" \| "", message }]` (mensajes como en el registro; con body vacío un elemento con `path: ""` y `Enviá el nombre y la identidad.`) |
| 409 | `Identidad repetida` | `Ya hay un contacto con esa identidad: María López.` | Ya existe un contacto con esa identidad (en cualquier formato). Sin carreras: nunca es un `500`. | `{ "path": ["identidad"] }` (el frontend lo pone como error del campo `identidad`) |

```json
{
  "message": "Ya hay un contacto con esa identidad: María López.",
  "data": { "path": ["identidad"] },
  "title": "Identidad repetida",
  "success": false,
  "statusCode": 409
}
```

### `PATCH /api/contactos/:id`

- **Params:** `contactoIdParamsSchema`. **Body:** `editarContactoBodySchema` (al menos uno de `name`, `identidad`; el que no viene no cambia). No toca el estado ni el origen.
- **Éxito:** `200`, `title: "Contacto actualizado"`, `message: "Contacto actualizado."`, `data: ContactoData` (con el contacto ya actualizado).
- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `id` no es uuid (`path: "id"`), nombre o identidad inválidos, body vacío (`path: ""`, `Enviá el nombre o la identidad.`). | `[{ path, message }]` |
| 404 | `Contacto no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | No existe un contacto con ese id. | `null` |
| 409 | `Identidad repetida` | `Ya hay un contacto con esa identidad: {nombre}.` | La identidad es de **otro** contacto (la propia no da conflicto). | `{ "path": ["identidad"] }` |

### `POST /api/contactos/:id/desactivar`

- **Params:** `contactoIdParamsSchema`. Sin body. Deja `status = 'desactivado'`, `deactivationKind = 'manual'`, `deactivationReason = 'Desactivado manualmente'`, `deactivatedAt = ahora`.
- **Éxito:** `200`, `title: "Contacto desactivado"`, `message: "Contacto desactivado."`, `data: ContactoData`.
- **Errores:** `400` (id inválido), `404 Contacto no encontrado` (igual que arriba) y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `Ya está desactivado` | `Este contacto ya estaba desactivado.` | Ya estaba desactivado (no se pisa el motivo, por ejemplo el de un premio). | `null` |

### `POST /api/contactos/:id/reactivar`

- **Params:** `contactoIdParamsSchema`. **Body (opcional):** `reactivarContactoBodySchema`, `{ confirmar?: boolean }`. Limpia `status`, `deactivationKind`, `deactivationReason` y `deactivatedAt`.
- Si el contacto está desactivado por **premio** (`deactivationKind = 'premio'`), hace falta `confirmar: true`: sin él, `409` con `data.requiereConfirmacion`. El frontend muestra un `AlertDialog` con el `message` y `motivo` y, si el Admin acepta, repite el request con `{ "confirmar": true }`. Para los desactivados a mano no se pide confirmación.
- **Éxito:** `200`, `title: "Contacto reactivado"`, `message: "Contacto reactivado."`, `data: ContactoData`.
- **Errores:** `400`, `404 Contacto no encontrado` y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `Confirmación necesaria` | `{nombre} ganó un premio. Si lo reactivás, vuelve a entrar en los sorteos.` | `deactivationKind = 'premio'` y no vino `confirmar: true`. | `{ "requiereConfirmacion": true, "motivo": "<deactivationReason>" }` |
| 409 | `Ya está activo` | `Este contacto ya estaba activo.` | Ya estaba activo. | `null` |

```json
{
  "message": "Ana Pérez ganó un premio. Si lo reactivás, vuelve a entrar en los sorteos.",
  "data": { "requiereConfirmacion": true, "motivo": "Ganó \"Smart TV\" en la rifa de fin de año" },
  "title": "Confirmación necesaria",
  "success": false,
  "statusCode": 409
}
```

### `DELETE /api/contactos/:id`

- **Params:** `contactoIdParamsSchema`. Borra el contacto; sus sesiones de dispositivo se borran con él (el token de ese teléfono pasa a responder `401` en `GET /api/participantes/me`).
- **Éxito:** `200`, `title: "Contacto eliminado"`, `message: "Contacto eliminado."`, `data: null`.
- **Errores:** `400`, `404 Contacto no encontrado` y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `No se puede eliminar` | `Este contacto tiene un premio asignado. Desactivalo en su lugar.` | La base rechaza el borrado por una clave foránea (ganadores de Rifas, a futuro). | `null` |

### Importación masiva

**Flujo que sigue el frontend:** el navegador lee el Excel/CSV y manda **todas las filas crudas** en un solo `POST` → recibe `202` con el `id` → abre el stream SSE de esa importación y muestra el avance → al llegar `fin`, refresca la lista y muestra el resumen y los avisos.

#### Ciclo de vida

1. `POST /api/contactos/importaciones` valida el body completo (nombre de archivo y 1–50.000 filas). Si hay otra importación en curso: `409`. Si no, crea la importación en memoria (`estado: 'procesando'`) y responde `202` **antes** de procesar.
2. En segundo plano procesa por **lotes de 500 filas**. Cada fila se valida con los esquemas de la fase 4 (nombre e identidad). La **primera** aparición de una identidad dentro del archivo gana; las siguientes son `repetidas`. Las filas válidas se insertan con `origin = 'importacion'` (una transacción por lote, `ON CONFLICT (identidad) DO NOTHING`): las que ya existían en la lista cuentan como `yaExistian` y **el contacto existente no se toca** (ni nombre ni estado ni origen). Entre lote y lote se cede el event loop (el resto de la API sigue respondiendo).
3. Termina en `terminada` (aunque haya filas inválidas: esas solo se avisan) o en `fallida` (error inesperado; lo creado hasta ese momento **queda** en la lista).
4. El estado **vive en la memoria del backend** (corre en una sola instancia) y se conserva **15 minutos** después de terminar; pasado ese tiempo, el `id` responde `404`.
5. **Una sola importación a la vez.** Mientras una está `procesando`, otro `POST` responde `409` con el `id` de la que corre (el frontend se reengancha a su stream).
6. **Si el backend se reinicia a mitad de camino** se pierde el estado (el `id` responde `404` y el stream se corta): lo creado hasta ahí queda en la lista y **reimportar el mismo archivo es seguro**, porque lo existente se saltea (`yaExistian`).

**Contadores:** `procesadas = creadas + yaExistian + invalidas + repetidas` (al terminar cada lote). `total` = cantidad de filas enviadas.

**Avisos (`warnings`):** una entrada por fila **inválida o repetida**, `{ fila, identidad, motivo }`, en el orden del archivo. `fila` es el número de la planilla que mandó el frontend. `identidad` es el valor tal como vino (recortado) si es inválida, o ya normalizada si es repetida. Motivos posibles (texto fijo en español):

| `motivo` | Cuándo |
|---|---|
| `Identidad inválida` | La identidad no cumple el formato (se avisa esta aunque el nombre también falle). |
| `Nombre vacío o muy corto` | El nombre tiene menos de 2 caracteres. |
| `Nombre demasiado largo` | El nombre tiene más de 100 caracteres. |
| `Repetida en la fila 12` | Esa identidad ya apareció antes en el archivo (el número es la fila original que ganó). |

Las filas que **ya existían** en la lista **no** se listan (solo se cuentan en `yaExistian`): reimportar la lista completa no devuelve miles de avisos. Máximo **1.000 avisos**; si hay más, el resto se cuenta en `importacion.avisosOmitidos`.

#### `POST /api/contactos/importaciones`

- **Body:** `importarContactosBodySchema`. **Esta ruta acepta hasta 10 MB de JSON** (el resto de la API sigue en 1 MB). Los valores llegan crudos: una celda puede ser texto, número o `null`/ausente (se trata como vacía).
- **Éxito:** `202`, `title: "Importación iniciada"`, `message: "Importación iniciada."`, `data: ImportacionIniciadaData`.

```json
{
  "statusCode": 202,
  "title": "Importación iniciada",
  "message": "Importación iniciada.",
  "success": true,
  "data": { "importacion": { "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b", "total": 12000 } }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Sin `nombreArchivo`, `filas` ausente o vacía (`path: "filas"`, `La planilla no tiene filas para importar.`), más de 50.000 filas (`Podés importar hasta 50.000 filas por vez.`), una fila sin `fila` numérica (`path: "filas.3.fila"`). | `[{ path, message }]` |
| 409 | `Importación en curso` | `Esperá a que termine la importación anterior.` | Ya hay una `procesando`. | `{ "importacion": { "id": "..." } }` |
| 413 | `Solicitud demasiado grande` | `El cuerpo de la solicitud supera el tamaño permitido.` | El JSON pasa de 10 MB. | `null` |

```json
{
  "message": "Esperá a que termine la importación anterior.",
  "data": { "importacion": { "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b" } },
  "title": "Importación en curso",
  "success": false,
  "statusCode": 409
}
```

#### `GET /api/contactos/importaciones/:id`

- **Qué hace:** el mismo estado que el stream, como `ApiResponse` normal. El frontend lo usa si el stream se corta y para que un `401` pase por Axios y abra el modal de sesión expirada. `warnings` trae los avisos acumulados hasta ese momento (en una `procesando`, los de los lotes ya procesados).
- **Éxito:** `200`, `title: "Importación"`, `data: ImportacionData` (cualquier `estado`, incluida `fallida`).
- **Errores:** `404 Importación no encontrada` / `Puede que haya vencido o que el servidor se haya reiniciado.` (`data: null`).

```json
{
  "statusCode": 200,
  "title": "Importación",
  "message": "Procesadas 12000 de 12000 filas.",
  "success": true,
  "data": {
    "importacion": {
      "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b",
      "nombreArchivo": "contactos.xlsx",
      "estado": "terminada",
      "total": 12000,
      "procesadas": 12000,
      "creadas": 11500,
      "yaExistian": 480,
      "invalidas": 12,
      "repetidas": 8,
      "avisosOmitidos": 0
    }
  },
  "warnings": [
    { "fila": 15, "identidad": "0801-1997-0464", "motivo": "Identidad inválida" },
    { "fila": 230, "identidad": "0801-1990-00001", "motivo": "Repetida en la fila 12" }
  ]
}
```

#### `GET /api/contactos/importaciones/:id/eventos` (SSE)

- **Acceso:** Admin (la cookie viaja con `new EventSource(url, { withCredentials: true })`; con el proxy de Vite en dev es el mismo origen). Los errores **antes** de abrir el stream son `ApiError` JSON normales: `401 Sesión expirada` y `404 Importación no encontrada` (`Puede que haya vencido o que el servidor se haya reiniciado.`). `EventSource` no deja leer el cuerpo: ante un error de conexión, el frontend consulta `GET /api/contactos/importaciones/:id` (que sí pasa por Axios) para distinguir el `401`/`404`.
- **Headers de la respuesta:** `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`.
- **Eventos.** Cada evento trae `event:` (nombre), `id:` (entero incremental por conexión, desde 1) y `data:` (**una línea** de JSON con el cuerpo `ApiResponse`/`ApiError` completo, con `statusCode`, `title`, `message`, `success`, `data`). Al conectarse, el servidor manda **enseguida** el estado actual (un `progreso` si sigue `procesando`; `fin` o `fallo` si ya terminó).

| Evento | Cuándo | Cuerpo (`data` del evento) |
|---|---|---|
| `progreso` | Al conectarse (si sigue procesando) y después de **cada lote**. | `ApiResponse` `200` `Importando contactos`, message `Procesadas {procesadas} de {total} filas.`, `data: { importacion: ImportacionProgreso }` |
| `fin` | La importación terminó. Después el servidor **cierra** el stream. | `ApiResponse` `200` `Importación terminada`, message (ver abajo), `data: ImportacionData`, `warnings: ImportacionAviso[]` |
| `fallo` | Error inesperado a mitad de camino. Lo creado queda. Después el servidor cierra el stream. | `ApiError` `500` `La importación se interrumpió`, message `Se agregaron {creadas} contactos antes de que se interrumpiera. Podés volver a importar el mismo archivo: lo que ya existe se saltea.`, `data: ImportacionData` (con lo creado hasta ahí), sin `warnings` |

No existe un evento llamado `error` (chocaría con el evento de conexión de `EventSource`). Cada ~15 segundos el servidor manda un comentario `: ping` (sin `event:` ni `data:`; `EventSource` lo ignora) para que nginx y los proxies no cierren la conexión inactiva.

**Mensaje de `fin`:** `Se agregaron {creadas} contactos. {yaExistian} ya existían y {invalidas + repetidas} filas se saltearon.`, en singular/plural y **sin las partes en cero**:
- `Se agregaron 11500 contactos. 480 ya existían y 20 filas se saltearon.`
- `Se agregó 1 contacto. 1 ya existía y 1 fila se salteó.`
- `Se agregaron 30 contactos. 5 ya existían.`
- `Se agregaron 30 contactos.`
- `No se agregó ningún contacto. 480 ya existían.`
- `No se agregó ningún contacto.` (por ejemplo si todas las filas eran inválidas, junto con las filas salteadas: `No se agregó ningún contacto. 20 filas se saltearon.`)

**Ejemplo crudo del stream** (lo que se ve con `curl -N`; los `data:` van en una sola línea, acá se cortan por legibilidad):

```
event: progreso
id: 1
data: {"statusCode":200,"title":"Importando contactos","message":"Procesadas 500 de 1200 filas.","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","estado":"procesando","total":1200,"procesadas":500,"creadas":490,"yaExistian":6,"invalidas":3,"repetidas":1}}}

event: progreso
id: 2
data: {"statusCode":200,"title":"Importando contactos","message":"Procesadas 1000 de 1200 filas.","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","estado":"procesando","total":1200,"procesadas":1000,"creadas":985,"yaExistian":9,"invalidas":4,"repetidas":2}}}

: ping

event: fin
id: 3
data: {"statusCode":200,"title":"Importación terminada","message":"Se agregaron 1180 contactos. 11 ya existían y 9 filas se saltearon.","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","nombreArchivo":"contactos.xlsx","estado":"terminada","total":1200,"procesadas":1200,"creadas":1180,"yaExistian":11,"invalidas":6,"repetidas":3,"avisosOmitidos":0}},"warnings":[{"fila":15,"identidad":"0801-1997-0464","motivo":"Identidad inválida"}]}

```

Después de `fin` (o `fallo`) el servidor cierra la conexión: `EventSource` intentaría reconectar, así que el frontend tiene que llamar `close()` apenas recibe `fin` o `fallo`. Si se reconecta a una importación ya terminada, recibe `fin` directo y el cierre.

### Datos de prueba y modo mocks

- Hace falta la cookie de admin (login con el usuario inicial, fase 3). Un archivo de prueba mínimo es `{"nombreArchivo":"prueba.csv","filas":[{"fila":2,"name":"Ana Pérez","identidad":"0801199900001"},{"fila":3,"name":"X","identidad":"123"}]}`: crea 1 contacto y avisa 1 fila (`Identidad inválida`; el nombre de 1 letra no se avisa, porque se avisa primero la identidad).
- En mocks (MSW): los handlers pueden devolver los ejemplos de arriba; para el stream, un handler que emita los eventos con los `data` de ejemplo.

**Probar a mano** (backend en `localhost:3000`; la cookie sale del login con las credenciales `ADMIN_INITIAL_*` del `.env`):

```bash
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
curl -b cookies.txt 'http://localhost:3000/api/contactos?buscar=jose&estado=activos&pagina=1&porPagina=50'
curl -b cookies.txt -H 'content-type: application/json' -d '{"name":"Ana Pérez","identidad":"0801199900001"}' http://localhost:3000/api/contactos
curl -b cookies.txt -X PATCH -H 'content-type: application/json' -d '{"name":"Ana P."}' http://localhost:3000/api/contactos/<id>
curl -b cookies.txt -X POST http://localhost:3000/api/contactos/<id>/desactivar
curl -b cookies.txt -X POST -H 'content-type: application/json' -d '{"confirmar":true}' http://localhost:3000/api/contactos/<id>/reactivar
curl -b cookies.txt -X DELETE http://localhost:3000/api/contactos/<id>
curl -b cookies.txt -H 'content-type: application/json' -d @importacion.json http://localhost:3000/api/contactos/importaciones
curl -N -b cookies.txt http://localhost:3000/api/contactos/importaciones/<importacionId>/eventos
curl -b cookies.txt http://localhost:3000/api/contactos/importaciones/<importacionId>
```

---

## Feature 2, fase 1: eventos

Eventos del Admin en Core. Todos los endpoints exigen la **cookie de sesión del Admin** (`requireAdmin`); sin ella, `401 Sesión expirada`, igual que las demás rutas del Admin (en el QR también es JSON). No hay rutas públicas del evento en esta fase.

### Esquemas

Copiados textual de `src/modules/core/validators.ts`.

```ts
export const EVENT_NAME_MESSAGE = 'Escribí el nombre del evento (3 a 120 caracteres).';
export const EVENT_DATE_MESSAGE = 'Elegí la fecha del evento.';
export const EVENT_SLUG_MESSAGE = 'Usá solo minúsculas, números y guiones (3 a 60).';
export const RESERVED_SLUGS = ['admin', 'api', 'nuevo'] as const;

export const eventNameSchema = z
    .string({ message: EVENT_NAME_MESSAGE })
    .trim()
    .min(3, { message: EVENT_NAME_MESSAGE })
    .max(120, { message: EVENT_NAME_MESSAGE });

/** Descripción opcional: recortada; vacía se guarda como `null`. */
export const eventDescriptionSchema = z
    .string({ message: 'La descripción admite hasta 500 caracteres.' })
    .trim()
    .max(500, { message: 'La descripción admite hasta 500 caracteres.' })
    .transform((value) => (value === '' ? null : value))
    .nullable();

/** `YYYY-MM-DD` y que sea una fecha real del calendario. */
export const eventDateSchema = z
    .string({ message: EVENT_DATE_MESSAGE })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: EVENT_DATE_MESSAGE })
    .refine(/* fecha real del calendario (2026-02-30 es inválida) */, { message: EVENT_DATE_MESSAGE });

export const eventSlugSchema = z
    .string({ message: EVENT_SLUG_MESSAGE })
    .min(3, { message: EVENT_SLUG_MESSAGE })
    .max(60, { message: EVENT_SLUG_MESSAGE })
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: EVENT_SLUG_MESSAGE })
    .refine((value) => !RESERVED_SLUGS.includes(value), { message: EVENT_SLUG_MESSAGE });

/** Evento en las respuestas del Admin (un solo serializador). Fechas de auditoría en ISO 8601 UTC. */
export const eventoSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // fecha sin hora, tal cual: "2026-12-20"
    slug: z.string(),
    url: z.string(), // PUBLIC_BASE_URL + '/evento/' + slug
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime()
});

export const eventoDataSchema = z.object({ evento: eventoSchema });
export const listarEventosDataSchema = z.object({ eventos: z.array(eventoSchema) });
export const eventoIdParamsSchema = z.object({ id: z.uuid({ message: 'El id del evento no es válido.' }) });

/** Body de POST /api/eventos */
export const crearEventoBodySchema = z.object(
    {
        name: eventNameSchema,
        description: eventDescriptionSchema.optional(), // "" o null => se guarda null
        eventDate: eventDateSchema,
        slug: eventSlugSchema.optional()
    },
    { message: 'Enviá el nombre y la fecha del evento.' }
);

/** Body de PATCH /api/eventos/:id (al menos un campo). */
export const editarEventoBodySchema = z
    .object(
        {
            name: eventNameSchema.optional(),
            description: eventDescriptionSchema.optional(),
            eventDate: eventDateSchema.optional(),
            slug: eventSlugSchema.optional()
        },
        { message: 'Enviá al menos un campo para editar.' }
    )
    .refine((body) => Object.values(body).some((value) => value !== undefined), {
        message: 'Enviá al menos un campo para editar.'
    });

/** Query de GET /api/eventos/:id/qr */
export const qrQuerySchema = z.object({
    formato: z.enum(['png', 'svg'], { message: 'El formato debe ser png o svg.' }).default('png')
});
```

Ejemplo de `Evento` (así viene siempre):

```json
{
  "id": "0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11",
  "name": "Fiesta de Fin de Año 2026",
  "description": null,
  "eventDate": "2026-12-20",
  "slug": "fiesta-de-fin-de-ano-2026",
  "url": "http://localhost:5173/evento/fiesta-de-fin-de-ano-2026",
  "createdAt": "2026-12-09T15:04:05.123Z",
  "updatedAt": "2026-12-09T15:04:05.123Z"
}
```

### El slug y la `url`

- `url = PUBLIC_BASE_URL + '/evento/' + slug` (sin doble barra si `PUBLIC_BASE_URL` termina en `/`). El frontend la muestra tal cual, no la arma.
- **Slug automático** (si `POST` no manda `slug`), a partir de `name`: `normalize('NFD')` y se quitan las marcas de tilde (la `ñ` queda `n`), minúsculas, todo lo que no sea `[a-z0-9]` pasa a `-`, guiones colapsados y sin guion en los extremos, recortado a 60. Ejemplo: `"Fiesta de Fin de Año 2026"` -> `fiesta-de-fin-de-ano-2026`.
  - Si el resultado tiene menos de 3 caracteres o es una palabra reservada, se le antepone `evento-` (`"Admin"` -> `evento-admin`).
  - Si ya existe, se prueba `-2`, `-3`... (el sufijo cabe dentro de los 60). Sin carreras: dos `POST` en paralelo con el mismo nombre dan dos eventos con slugs distintos, nunca un `500`.
- **Slug explícito repetido:** `409` (ver `POST`). Reservados (`admin`, `api`, `nuevo`) y formatos inválidos: `400` con `path: "slug"`.
- **Cambiar el slug cambia la URL**: los QR impresos antes dejan de funcionar (el `PATCH` avisa con `warnings`).

### `GET /api/eventos`

- Todos los eventos, del más reciente al más viejo (`eventDate` desc, después `createdAt` desc). Sin paginación.
- **Éxito:** `200`, `title: "Eventos"`, `message: "Lista de eventos."`, `data: { eventos: Evento[] }` (vacío: `{ "eventos": [] }`).

### `POST /api/eventos`

- **Body:** `crearEventoBodySchema`. **Éxito:** `201`, `title: "Evento creado"`, `message: "Evento creado."`, `data: { evento }`.

```json
{
  "statusCode": 201,
  "title": "Evento creado",
  "message": "Evento creado.",
  "success": true,
  "data": {
    "evento": {
      "id": "0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11",
      "name": "Fiesta de Fin de Año 2026",
      "description": null,
      "eventDate": "2026-12-20",
      "slug": "fiesta-de-fin-de-ano-2026",
      "url": "http://localhost:5173/evento/fiesta-de-fin-de-ano-2026",
      "createdAt": "2026-12-09T15:04:05.123Z",
      "updatedAt": "2026-12-09T15:04:05.123Z"
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Nombre corto/largo (`name`), descripción de más de 500 (`description`), fecha inválida o ausente (`eventDate`), slug inválido o reservado (`slug`), body que no es un objeto (`path: ""`, `Enviá el nombre y la fecha del evento.`). | `[{ path: "name" \| "description" \| "eventDate" \| "slug" \| "", message }]` |
| 401 | `Sesión expirada` | `Tu sesión terminó. Iniciá sesión nuevamente.` | Sin cookie de Admin válida. | `null` |
| 409 | `Slug repetido` | `Ya hay un evento con ese enlace. Elegí otro.` | El `slug` explícito ya lo usa otro evento. | `{ "path": ["slug"] }` (el frontend lo pone como error del campo `slug`) |

```json
{
  "message": "Ya hay un evento con ese enlace. Elegí otro.",
  "data": { "path": ["slug"] },
  "title": "Slug repetido",
  "success": false,
  "statusCode": 409
}
```

```json
{
  "message": "Revisa los campos marcados.",
  "data": [
    { "path": "name", "message": "Escribí el nombre del evento (3 a 120 caracteres)." },
    { "path": "eventDate", "message": "Elegí la fecha del evento." }
  ],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

### `GET /api/eventos/:id`

- **Params:** `eventoIdParamsSchema`. **Éxito:** `200`, `title: "Evento"`, `message: "Detalle del evento."`, `data: { evento }`.
- **Errores:** `400 Datos inválidos` (`path: "id"`, `El id del evento no es válido.`), `401`, y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | No existe un evento con ese id. | `null` |

```json
{
  "message": "Puede que lo hayan eliminado. Actualizá la lista.",
  "data": null,
  "title": "Evento no encontrado",
  "success": false,
  "statusCode": 404
}
```

### `PATCH /api/eventos/:id`

- **Params:** `eventoIdParamsSchema`. **Body:** `editarEventoBodySchema` (al menos un campo; el que no viene no cambia; `description: ""` o `null` la deja en `null`).
- **Éxito:** `200`, `title: "Evento actualizado"`, `message: "Evento actualizado."`, `data: { evento }` (ya actualizado). **Solo si el slug cambió** el `ApiResponse` trae además:

```json
{
  "statusCode": 200,
  "title": "Evento actualizado",
  "message": "Evento actualizado.",
  "success": true,
  "data": { "evento": { "...": "..." } },
  "warnings": ["El enlace del evento cambió: los QR impresos antes dejan de funcionar."]
}
```

  Si el body trae el mismo slug que ya tiene, no hay `warnings`. Sin cambio de slug, la clave `warnings` no aparece.
- **Errores:** `400 Datos inválidos` (id inválido `path: "id"`; campos como en `POST`; body vacío o sin campos: `path: ""`, `Enviá al menos un campo para editar.`), `401`, `404 Evento no encontrado` (igual que arriba), `409 Slug repetido` (el slug es de **otro** evento; `data: { path: ["slug"] }`).

### `DELETE /api/eventos/:id`

- **Params:** `eventoIdParamsSchema`. **Éxito:** `200`, `title: "Evento eliminado"`, `message: "Evento eliminado."`, `data: null`.
- **Errores:** `400` (id inválido), `401`, `404 Evento no encontrado` y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `No se puede eliminar` | `El evento ya tiene participantes, fotos o rifas.` | La base rechaza el borrado por una clave foránea (a futuro: participantes, fotos, rifas). | `null` |

### `GET /api/eventos/:id/qr?formato=png|svg`

- **Excepción a la convención: la respuesta de éxito NO es `ApiResponse`**, es el archivo binario. El frontend lo descarga con `responseType: 'blob'` (o con un `<a href download>` hacia la URL, que lleva la cookie).
- **Params:** `eventoIdParamsSchema`. **Query:** `qrQuerySchema` (`formato` por defecto `png`).
- Codifica la `url` del evento. PNG de 1024 px, margen 2, corrección de errores `M`, negro sobre blanco. Se genera en el momento (nada en disco).
- **Éxito:** `200` con los headers:

| `formato` | `Content-Type` | `Content-Disposition` | `Cache-Control` |
|---|---|---|---|
| `png` (default) | `image/png` | `attachment; filename="qr-<slug>.png"` | `no-store` |
| `svg` | `image/svg+xml` | `attachment; filename="qr-<slug>.svg"` | `no-store` |

- **Errores (JSON `ApiError`, como siempre):** `401 Sesión expirada`; `400 Datos inválidos` con `path: "formato"` (`El formato debe ser png o svg.`) o `path: "id"`; `404 Evento no encontrado`. Con `responseType: 'blob'`, en un error el `data` llega como `Blob` con ese JSON: hay que leerlo con `await blob.text()` y `JSON.parse`.

### Datos de prueba y modo mocks

El Admin de desarrollo sale de `ADMIN_INITIAL_USERNAME` / `ADMIN_INITIAL_PASSWORD` del `.env` del backend. Login: `POST /api/auth/login` guarda la cookie.

```bash
curl -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
curl -b cookies.txt http://localhost:3000/api/eventos
curl -b cookies.txt -H 'content-type: application/json' -d '{"name":"Fiesta de Fin de Año 2026","eventDate":"2026-12-20"}' http://localhost:3000/api/eventos
curl -b cookies.txt http://localhost:3000/api/eventos/<id>
curl -b cookies.txt -X PATCH -H 'content-type: application/json' -d '{"slug":"fiesta-2026"}' http://localhost:3000/api/eventos/<id>
curl -b cookies.txt -X DELETE http://localhost:3000/api/eventos/<id>
curl -b cookies.txt -o qr.png "http://localhost:3000/api/eventos/<id>/qr"
curl -b cookies.txt -OJ "http://localhost:3000/api/eventos/<id>/qr?formato=svg"
```

---

## Feature 2, fase 2: participantes del evento

Pantalla: **`/admin/participantes`**, ahora la lista de asistencia de **un evento**: se elige el evento, y se agrega, importa, pasa lista, excluye del sorteo y quita de la lista. Módulo: `core` (`event-participant-routes.ts`, `event-participant-service.ts`, `event-participant-repository.ts`, `event-participant-import.ts`; el helper SSE es `src/shared/http/sse.ts`).

**Cambios respecto de la feature 1:**
- Se **retira `/api/contactos`** completo (lista, alta, edición, desactivar, reactivar, borrar e importaciones): responde `404 No encontrado`. No queda ningún endpoint de personas sueltas.
- Las personas (`contacts`) **ya no tienen estado global**: se borran `status`, `deactivationKind`, `deactivationReason` y `deactivatedAt`. La asistencia y la exclusión del sorteo son **de cada evento**.
- El registro del participante (`/api/participantes/registro`, `/api/participantes/me`) **no cambia**.

**Acceso de todas las rutas:** Admin (cookie `album_admin`, `requireAdmin`). Sin sesión válida: `401` `Sesión expirada` / `Tu sesión terminó. Iniciá sesión nuevamente.` (`data: null`). Se omite de las tablas de errores.

**Errores que comparten todas las rutas `/api/eventos/:eventoId/participantes...`:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `eventoId` o `participanteId` que no son uuid (`path: "eventoId"` / `"participanteId"`), o body/query inválidos. | `[{ path, message }]` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | El evento no existe (el mismo error de `GET /api/eventos/:id`). | `null` |
| 404 | `Participante no encontrado` | `Puede que lo hayan quitado de la lista. Actualizá la lista.` | El participante no existe **en ese evento** (incluye el de otro evento). Solo en las rutas con `:participanteId`. | `null` |

### El boleto

- Se asigna **al entrar a la lista**, consecutivo por evento (1, 2, 3…), con un contador atómico (`events.last_ticket_number`) dentro de la misma transacción que el alta: dos altas simultáneas nunca repiten número.
- **Los números no se reutilizan.** Si se quita a alguien de la lista, su número queda libre para siempre; la próxima alta toma el siguiente del contador. Si esa persona se vuelve a agregar, recibe un boleto **nuevo**.
- Cada evento tiene su propia numeración.
- Viaja como **número** (`boleto: 12`). El formato `#012` (tres dígitos con ceros a la izquierda) lo arma el frontend.
- **Búsqueda por boleto:** `buscar` = `#12` o `#012` busca **solo** el boleto 12 (exacto). `12` o `012` (sin `#`) encuentra el boleto 12 además de lo que coincida por nombre o identidad parcial, y el del boleto exacto va primero.

### Esquemas

Copiados textual de `src/modules/core/validators.ts` (sección "Feature 2, fase 2"). El nombre (`contactNameSchema`: `trim`, 2 a 100) y la identidad (`identidadSchema`: 13 dígitos con o sin guiones, se devuelve **siempre con guiones**) son los de la fase 4.

```ts
export const IMPORT_MAX_ROWS = 50_000;
export const EXCLUSION_REASON_MESSAGE = 'Escribí el motivo (3 a 200 caracteres).';

export const participanteEventoSchema = z.object({
    id: z.uuid(),
    boleto: z.number().int().min(1),
    persona: z.object({
        id: z.uuid(),
        name: z.string(),
        identidad: z.string().regex(/^\d{4}-\d{4}-\d{5}$/)
    }),
    asistencia: z.enum(['invitado', 'presente']),
    presenteEn: z.iso.datetime().nullable(),
    presentePor: z.enum(['admin', 'qr']).nullable(),
    excluido: z.boolean(),
    exclusion: z.object({ motivo: z.string(), fecha: z.iso.datetime() }).nullable(),
    agregadoPor: z.enum(['importacion', 'manual', 'qr']),
    createdAt: z.iso.datetime()
});

export const participanteEventoDataSchema = z.object({ participante: participanteEventoSchema });

export const eventoParticipantesParamsSchema = z.object({
    eventoId: z.uuid({ message: 'El id del evento no es válido.' })
});
export const participanteEventoParamsSchema = z.object({
    eventoId: z.uuid({ message: 'El id del evento no es válido.' }),
    participanteId: z.uuid({ message: 'El id del participante no es válido.' })
});

export const listarParticipantesQuerySchema = z.object({
    buscar: z.string().trim().max(100, { message: 'La búsqueda admite hasta 100 caracteres.' }).optional(),
    estado: z
        .enum(['todos', 'invitados', 'presentes', 'excluidos'], {
            message: 'El estado debe ser todos, invitados, presentes o excluidos.'
        })
        .default('todos'),
    pagina: z.coerce.number({ message: 'La página debe ser un número.' }).int()
        .min(1, { message: 'La página mínima es 1.' }).default(1),
    porPagina: z.coerce.number({ message: 'El tamaño de página debe ser un número.' }).int()
        .min(1, { message: 'El tamaño de página mínimo es 1.' })
        .max(100, { message: 'El tamaño de página máximo es 100.' }).default(50)
});

export const listarParticipantesDataSchema = z.object({
    participantes: z.array(participanteEventoSchema),
    resumen: z.object({
        total: z.number().int(), invitados: z.number().int(),
        presentes: z.number().int(), excluidos: z.number().int()
    }),
    paginacion: z.object({
        pagina: z.number().int(), porPagina: z.number().int(),
        total: z.number().int(), totalPaginas: z.number().int()
    })
});

export const agregarParticipanteBodySchema = z.object(
    { name: contactNameSchema, identidad: identidadSchema },
    { message: 'Enviá el nombre y la identidad.' }
);

export const editarParticipanteBodySchema = z
    .object(
        { name: contactNameSchema.optional(), identidad: identidadSchema.optional() },
        { message: 'Enviá el nombre o la identidad.' }
    )
    .refine((body) => body.name !== undefined || body.identidad !== undefined, {
        message: 'Enviá el nombre o la identidad.'
    });

export const asistenciaBodySchema = z.object(
    { presente: z.boolean({ message: 'presente debe ser verdadero o falso.' }) },
    { message: 'Enviá si está presente o no.' }
);

export const exclusionBodySchema = z.discriminatedUnion(
    'excluido',
    [
        z.object({
            excluido: z.literal(true),
            motivo: z
                .string({ message: EXCLUSION_REASON_MESSAGE })
                .trim()
                .min(3, { message: EXCLUSION_REASON_MESSAGE })
                .max(200, { message: EXCLUSION_REASON_MESSAGE })
        }),
        z.object({ excluido: z.literal(false) })
    ],
    { message: 'excluido debe ser verdadero o falso.' }
);

/** Valor crudo de una celda de la planilla: el backend valida cada fila, no el frontend. */
const celdaSchema = z.union([z.string(), z.number(), z.null()]).optional();

export const importarParticipantesBodySchema = z.object(
    {
        filas: z
            .array(
                z.object({ fila: z.number().int().min(1), name: celdaSchema, identidad: celdaSchema }),
                { message: 'Enviá las filas de la planilla.' }
            )
            .min(1, { message: 'La planilla no tiene filas para importar.' })
            .max(IMPORT_MAX_ROWS, { message: 'Podés importar hasta 50.000 filas por vez.' })
    },
    { message: 'Enviá las filas de la planilla.' }
);

export const importacionIdParamsSchema = z.object({ id: z.string().min(1) });
export const importacionEstadoSchema = z.enum(['procesando', 'terminada', 'fallida']);

export const importacionProgresoSchema = z.object({
    id: z.string(),
    eventoId: z.uuid(),
    estado: importacionEstadoSchema,
    total: z.number().int(),
    procesadas: z.number().int(),
    agregados: z.number().int(),
    personasNuevas: z.number().int(),
    yaEnLista: z.number().int(),
    invalidas: z.number().int(),
    repetidas: z.number().int()
});
export const importacionAvisoSchema = z.object({
    fila: z.number().int(), identidad: z.string(), motivo: z.string()
});
export const importacionSchema = importacionProgresoSchema.extend({
    avisosOmitidos: z.number().int()
});
export const importacionDataSchema = z.object({ importacion: importacionSchema });
export const importacionProgresoDataSchema = z.object({ importacion: importacionProgresoSchema });
export const importacionIniciadaDataSchema = z.object({
    importacion: z.object({ id: z.string(), eventoId: z.uuid(), total: z.number().int() })
});
```

Un participante (el mismo en todas las respuestas; un presente por QR y excluido, a modo de ejemplo completo):

```json
{
  "id": "5d0c3a58-7f1e-4b6a-9a52-1c8e4d7b2f10",
  "boleto": 12,
  "persona": { "id": "a3b1c2d4-0e5f-4a6b-8c7d-9e0f1a2b3c4d", "name": "Ana Pérez", "identidad": "0801-1999-00001" },
  "asistencia": "presente",
  "presenteEn": "2026-12-20T19:42:10.000Z",
  "presentePor": "qr",
  "excluido": true,
  "exclusion": { "motivo": "Es parte del comité organizador", "fecha": "2026-12-20T20:01:33.000Z" },
  "agregadoPor": "importacion",
  "createdAt": "2026-12-09T15:04:05.123Z"
}
```

Un invitado normal lleva `asistencia: "invitado"`, `presenteEn: null`, `presentePor: null`, `excluido: false`, `exclusion: null`.

### `GET /api/eventos/:eventoId/participantes`

- **Query:** `listarParticipantesQuerySchema`. **Éxito:** `200`, `title: "Participantes"`, `message: "Lista de participantes del evento."`, `data: ListarParticipantesData`.
- **`buscar`:** si empieza con `#` (`#12`, `#012`) busca **solo por boleto** (coincidencia exacta del número; no mira nombre ni identidad; `#` sin un número no encuentra nada). Sin `#` es un OR entre nombre (sin tildes ni mayúsculas, coincidencia parcial; `%` y `_` son literales), identidad (con o sin guiones, coincidencia parcial) y boleto exacto (`12` o `012`).
- **`estado`:** `todos`; `invitados` y `presentes` filtran por asistencia (incluyan o no excluidos); `excluidos` lista los excluidos (presentes o no).
- **Orden:** boleto ascendente; si `buscar` coincide exactamente con un boleto, ese participante va primero.
- **`resumen`:** del evento completo (no depende de `buscar` ni de `estado`). `invitados + presentes = total`; `excluidos` se cuenta aparte.
- **`paginacion.total`** es el total con `buscar` y `estado` aplicados.

```json
{
  "statusCode": 200,
  "title": "Participantes",
  "message": "Lista de participantes del evento.",
  "success": true,
  "data": {
    "participantes": [
      {
        "id": "5d0c3a58-7f1e-4b6a-9a52-1c8e4d7b2f10",
        "boleto": 12,
        "persona": { "id": "a3b1c2d4-0e5f-4a6b-8c7d-9e0f1a2b3c4d", "name": "Ana Pérez", "identidad": "0801-1999-00001" },
        "asistencia": "invitado",
        "presenteEn": null,
        "presentePor": null,
        "excluido": false,
        "exclusion": null,
        "agregadoPor": "manual",
        "createdAt": "2026-12-09T15:04:05.123Z"
      }
    ],
    "resumen": { "total": 240, "invitados": 180, "presentes": 60, "excluidos": 3 },
    "paginacion": { "pagina": 1, "porPagina": 50, "total": 1, "totalPaginas": 1 }
  }
}
```

Errores propios: `400 Datos inválidos` con `path` `estado`, `pagina`, `porPagina` o `buscar`. Una lista vacía es `200` con `participantes: []`, `totalPaginas: 0`.

### `POST /api/eventos/:eventoId/participantes`

- **Body:** `agregarParticipanteBodySchema`. **Éxito:** `201`, `title: "Participante agregado"`, `message: "Participante agregado."`, `data: ParticipanteEventoData`.
- Si la persona no existe, se crea (`origin = 'manual'`). Si existe (por identidad, en cualquier formato), se reutiliza y **se conserva su nombre**; si el nombre mandado es distinto, la respuesta trae `warnings: ["Esa identidad ya estaba registrada como «<nombre>»; se conservó ese nombre."]`.
- Queda `invitado`, `agregadoPor: "manual"`, con el boleto siguiente.

```json
{
  "statusCode": 201,
  "title": "Participante agregado",
  "message": "Participante agregado.",
  "success": true,
  "data": {
    "participante": {
      "id": "5d0c3a58-7f1e-4b6a-9a52-1c8e4d7b2f10",
      "boleto": 13,
      "persona": { "id": "a3b1c2d4-0e5f-4a6b-8c7d-9e0f1a2b3c4d", "name": "Ana Pérez", "identidad": "0801-1999-00001" },
      "asistencia": "invitado",
      "presenteEn": null,
      "presentePor": null,
      "excluido": false,
      "exclusion": null,
      "agregadoPor": "manual",
      "createdAt": "2026-12-09T15:04:05.123Z"
    }
  },
  "warnings": ["Esa identidad ya estaba registrada como «Ana Pérez»; se conservó ese nombre."]
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Nombre (`name`) o identidad (`identidad`) inválidos, o body que no es un objeto (`path: ""`). | `[{ path, message }]` |
| 409 | `Ya está en la lista` | `<nombre> ya tiene el boleto #<n> en este evento.` (`n` con tres dígitos: `#012`) | Esa persona ya está en la lista del evento. | `{ "path": ["identidad"] }` |

```json
{
  "message": "Ana Pérez ya tiene el boleto #012 en este evento.",
  "data": { "path": ["identidad"] },
  "title": "Ya está en la lista",
  "success": false,
  "statusCode": 409
}
```

### `PATCH /api/eventos/:eventoId/participantes/:participanteId`

- **Body:** `editarParticipanteBodySchema`. **Éxito:** `200`, `title: "Participante actualizado"`, `message: "Participante actualizado."`, `data: ParticipanteEventoData`.
- Edita **a la persona** (es global: nombre e identidad no son de un evento). Si esa persona está en más de un evento, `warnings: ["El cambio se ve en los <n> eventos de esta persona."]` con `n` el total de eventos en los que está.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Body vacío (`path: ""`, `Enviá el nombre o la identidad.`), nombre o identidad inválidos. | `[{ path, message }]` |
| 409 | `Identidad repetida` | `Ya hay una persona con esa identidad: <nombre>.` | La identidad es de otra persona. | `{ "path": ["identidad"] }` |

### `PUT /api/eventos/:eventoId/participantes/:participanteId/asistencia`

- **Body:** `asistenciaBodySchema` (`{ "presente": true | false }`). **Éxito:** `200`, `data: ParticipanteEventoData`; `title`/`message`: `Marcado como presente` / `Marcado como invitado`.
- Marcar: `asistencia: "presente"`, `presenteEn = ahora`, `presentePor: "admin"`. **Idempotente:** marcar a alguien que ya está presente (también por QR) no cambia su hora ni su origen. Desmarcar: `invitado` con `presenteEn` y `presentePor` en `null`.
- Errores propios: `400 Datos inválidos` (`path: "presente"`).

### `PUT /api/eventos/:eventoId/participantes/:participanteId/exclusion`

- **Body:** `exclusionBodySchema`: `{ "excluido": true, "motivo": "..." }` o `{ "excluido": false }`. **Éxito:** `200`, `data: ParticipanteEventoData`; `title`/`message`: `Excluido del sorteo` / `Incluido en el sorteo`.
- Excluir: `excluido: true`, `exclusion: { motivo, fecha: ahora }`. Volver a excluir a un excluido actualiza el motivo y la fecha. Incluir limpia `exclusion` (`null`). Excluir no cambia la asistencia.
- Errores propios: `400 Datos inválidos`: sin `motivo` o fuera de 3 a 200 caracteres (`path: "motivo"`, `Escribí el motivo (3 a 200 caracteres).`); `excluido` ausente o no booleano (`path: "excluido"`).

### `DELETE /api/eventos/:eventoId/participantes/:participanteId`

- **Éxito:** `200`, `title: "Participante quitado de la lista"`, `message: "Participante quitado de la lista."`, sin `data` (`data: null`).
- **La persona no se borra:** queda para otros eventos y para volver a agregarla (con boleto nuevo).

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `No se puede quitar de la lista` | `Tiene fotos o ganó un premio en este evento.` | Una clave foránea lo impide (tiene fotos en el álbum o ganó un premio en Rifas). | `null` |

### Importación masiva por evento

**Flujo que sigue el frontend:** el navegador lee el Excel/CSV y manda **todas las filas crudas** en un solo `POST` → recibe `202` con el `id` → abre el stream SSE y muestra el avance → al llegar `fin`, refresca la lista del evento y muestra el resumen y los avisos.

**Ciclo de vida** (igual que la fase 5, adaptado a la lista de un evento):

1. `POST /api/eventos/:eventoId/participantes/importaciones` valida el body (1 a 50.000 filas) y que el evento exista. Si hay otra importación en curso **en todo el servidor**: `409`. Si no, crea la importación en memoria (`estado: 'procesando'`) y responde `202` **antes** de procesar.
2. En segundo plano procesa por **lotes de 500 filas**. Cada fila se valida con los esquemas de la fase 4. La **primera** aparición de una identidad dentro del archivo gana; las siguientes son `repetidas`. Por cada fila válida: crea la persona si no existe (`origin = 'importacion'`; **el nombre de las que ya existen se conserva**) y la agrega a la lista del evento (`agregadoPor: "importacion"`, con su boleto). **Solo se saltea si ya estaba en la lista de ese evento** (`yaEnLista`); una persona que existe pero no estaba en esta lista **sí se agrega**.
3. Los boletos de un lote se reservan con una sola actualización del contador y se asignan **en el orden de las filas** del archivo.
4. Termina en `terminada` (las filas inválidas solo se avisan) o en `fallida` (error inesperado; lo agregado hasta ahí **queda**). Si el evento se borrara a mitad de camino (no debería poder: la FK lo impide si ya tiene participantes), termina en `fallida` con un mensaje claro, nunca un `500`.
5. El estado **vive en memoria** (una sola instancia) y se conserva **15 minutos** después de terminar; pasado ese tiempo el `id` responde `404`.
6. **Una sola importación a la vez en todo el servidor** (aunque sea de otro evento). Si el backend se reinicia a mitad de camino se pierde el estado, pero lo agregado queda y **reimportar el mismo archivo es seguro** (lo que ya está en la lista se saltea).

**Contadores:** `procesadas = agregados + yaEnLista + invalidas + repetidas`. `personasNuevas <= agregados` (de los agregados, cuántos eran personas que no existían). `total` = filas enviadas.

**Avisos (`warnings`):** una entrada por fila **inválida o repetida en el archivo**, `{ fila, identidad, motivo }`, en el orden del archivo. Motivos (texto fijo): `Identidad inválida` (se avisa esta aunque el nombre también falle), `Nombre vacío o muy corto`, `Nombre demasiado largo`, `Repetida en la fila 12`. Las que ya estaban en la lista **no** se listan (solo se cuentan en `yaEnLista`). Máximo 1.000 avisos; el resto se cuenta en `importacion.avisosOmitidos`.

#### `POST /api/eventos/:eventoId/participantes/importaciones`

- **Body:** `importarParticipantesBodySchema` (no lleva nombre de archivo). **Esta ruta acepta hasta 10 MB de JSON** (el resto de la API sigue en 1 MB). Los valores llegan crudos: una celda puede ser texto, número o `null`/ausente (se trata como vacía).
- **Éxito:** `202`, `title: "Importación iniciada"`, `message: "Importación iniciada."`, `data: ImportacionIniciadaData`.

```json
{
  "statusCode": 202,
  "title": "Importación iniciada",
  "message": "Importación iniciada.",
  "success": true,
  "data": {
    "importacion": {
      "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b",
      "eventoId": "0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11",
      "total": 12000
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `filas` ausente o vacía (`path: "filas"`, `La planilla no tiene filas para importar.`), más de 50.000 (`Podés importar hasta 50.000 filas por vez.`), una fila sin `fila` numérica (`path: "filas.3.fila"`). | `[{ path, message }]` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | El evento no existe. | `null` |
| 409 | `Importación en curso` | `Esperá a que termine la importación anterior.` | Ya hay una `procesando` (de este u otro evento). | `{ "importacion": { "id": "...", "eventoId": "..." } }` (el `eventoId` es el de la que corre: el frontend lo usa para avisar de qué evento es y reengancharse a su stream) |
| 413 | `Solicitud demasiado grande` | `El cuerpo de la solicitud supera el tamaño permitido.` | El JSON pasa de 10 MB. | `null` |

```json
{
  "message": "Esperá a que termine la importación anterior.",
  "data": { "importacion": { "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b", "eventoId": "7a2d9e10-4c3b-4f8e-8d6a-5b1c0e9f3a21" } },
  "title": "Importación en curso",
  "success": false,
  "statusCode": 409
}
```

#### `GET /api/participantes/importaciones/:id`

- **Acceso:** Admin. No lleva el evento en la ruta: la importación ya sabe de qué evento es (`importacion.eventoId`).
- **Qué hace:** el mismo estado que el stream, como `ApiResponse` normal (sirve si el stream se corta y para que un `401` pase por Axios). `warnings` trae los avisos acumulados hasta ese momento.
- **Éxito:** `200`, `title: "Importación"`, `data: ImportacionData`. **Errores:** `404 Importación no encontrada` / `Puede que haya vencido o que el servidor se haya reiniciado.` (`data: null`).

```json
{
  "statusCode": 200,
  "title": "Importación",
  "message": "Procesadas 12000 de 12000 filas.",
  "success": true,
  "data": {
    "importacion": {
      "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b",
      "eventoId": "0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11",
      "estado": "terminada",
      "total": 12000,
      "procesadas": 12000,
      "agregados": 11500,
      "personasNuevas": 9800,
      "yaEnLista": 480,
      "invalidas": 12,
      "repetidas": 8,
      "avisosOmitidos": 0
    }
  },
  "warnings": [
    { "fila": 15, "identidad": "0801-1997-0464", "motivo": "Identidad inválida" },
    { "fila": 230, "identidad": "0801-1990-00001", "motivo": "Repetida en la fila 12" }
  ]
}
```

#### `GET /api/participantes/importaciones/:id/eventos` (SSE)

- **Acceso:** Admin (la cookie viaja con `new EventSource(url, { withCredentials: true })`). Los errores **antes** de abrir el stream son `ApiError` JSON normales: `401 Sesión expirada` y `404 Importación no encontrada`. Ante un error de conexión, el frontend consulta `GET /api/participantes/importaciones/:id` para distinguir `401`/`404`.
- **Headers:** `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`.
- **Eventos.** Cada uno trae `event:`, `id:` (entero incremental por conexión, desde 1) y `data:` (**una línea** de JSON con el `ApiResponse`/`ApiError` completo). Al conectarse manda **enseguida** el estado actual (`progreso` si sigue procesando; `fin` o `fallo` si ya terminó).

| Evento | Cuándo | Cuerpo (`data` del evento) |
|---|---|---|
| `progreso` | Al conectarse (si sigue procesando) y después de **cada lote**. | `ApiResponse` `200` `Importando participantes`, message `Procesadas {procesadas} de {total} filas.`, `data: { importacion: ImportacionProgreso }` |
| `fin` | Terminó. Después el servidor **cierra** el stream. | `ApiResponse` `200` `Importación terminada`, message (ver abajo), `data: ImportacionData`, `warnings: ImportacionAviso[]` |
| `fallo` | Error inesperado. Lo agregado queda. Después el servidor cierra el stream. | `ApiError` `500` `La importación se interrumpió`, message `Se agregaron {agregados} participantes antes de que se interrumpiera. Podés volver a importar el mismo archivo: los que ya están en la lista se saltean.` (singular con 1; si el evento ya no existe: `El evento ya no existe. La importación se canceló.`), `data: ImportacionData`, sin `warnings` |

No existe un evento `error` (chocaría con el de conexión de `EventSource`). Cada ~15 segundos llega un comentario `: ping`. Después de `fin` o `fallo` el servidor cierra: el frontend llama `close()` apenas los recibe.

**Mensaje de `fin`:** `Se agregaron {agregados} participantes a la lista ({yaEnLista} ya estaban).`, en singular/plural y **sin la parte en cero** (si `yaEnLista` es 0 no lleva paréntesis; si `agregados` es 0 empieza con `No se agregó ningún participante`):
- `Se agregaron 11500 participantes a la lista (480 ya estaban).`
- `Se agregó 1 participante a la lista (1 ya estaba).`
- `Se agregaron 30 participantes a la lista.`
- `No se agregó ningún participante a la lista (480 ya estaban).`
- `No se agregó ningún participante a la lista.`

Las filas inválidas y repetidas no entran en el mensaje: van en `warnings` y en los contadores.

**Ejemplo crudo del stream** (`curl -N`; cada `data:` va en una sola línea, acá se corta por legibilidad):

```
event: progreso
id: 1
data: {"statusCode":200,"title":"Importando participantes","message":"Procesadas 500 de 1200 filas.","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","eventoId":"0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11","estado":"procesando","total":1200,"procesadas":500,"agregados":490,"personasNuevas":420,"yaEnLista":6,"invalidas":3,"repetidas":1}}}

: ping

event: fin
id: 2
data: {"statusCode":200,"title":"Importación terminada","message":"Se agregaron 1180 participantes a la lista (11 ya estaban).","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","eventoId":"0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11","estado":"terminada","total":1200,"procesadas":1200,"agregados":1180,"personasNuevas":900,"yaEnLista":11,"invalidas":6,"repetidas":3,"avisosOmitidos":0}},"warnings":[{"fila":15,"identidad":"0801-1997-0464","motivo":"Identidad inválida"}]}
```

### Datos de prueba y modo mocks

- Hace falta la cookie de admin (login con el usuario inicial, fase 3) y un evento (`GET /api/eventos`; la base de desarrollo trae "CENA 2027").
- Archivo mínimo de importación: `{"filas":[{"fila":2,"name":"Ana Pérez","identidad":"0801199900001"},{"fila":3,"name":"X","identidad":"123"}]}`: agrega 1 participante y avisa 1 fila (`Identidad inválida`).
- En mocks (MSW): devolver los ejemplos de arriba; para el stream, un handler que emita los eventos de ejemplo. Incluir un presente por QR, un excluido y una importación con avisos.

**Probar a mano** (backend en `localhost:3000`; la cookie sale del login con las credenciales `ADMIN_INITIAL_*` del `.env`):

```bash
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
E=http://localhost:3000/api/eventos/<eventoId>/participantes
curl -b cookies.txt "$E?buscar=%23012&estado=todos&pagina=1&porPagina=50"
curl -b cookies.txt -H 'content-type: application/json' -d '{"name":"Ana Pérez","identidad":"0801199900001"}' $E
curl -b cookies.txt -X PATCH -H 'content-type: application/json' -d '{"name":"Ana P."}' $E/<participanteId>
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"presente":true}' $E/<participanteId>/asistencia
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"excluido":true,"motivo":"Es del comité"}' $E/<participanteId>/exclusion
curl -b cookies.txt -X DELETE $E/<participanteId>
curl -b cookies.txt -H 'content-type: application/json' -d @importacion.json $E/importaciones
curl -N -b cookies.txt http://localhost:3000/api/participantes/importaciones/<importacionId>/eventos
curl -b cookies.txt http://localhost:3000/api/participantes/importaciones/<importacionId>
```

## Feature 2, fase 3: entrada al evento

Pantallas: **`/`** (con el teléfono registrado, el listado de álbumes: los eventos en cuya lista está la persona) y **`/evento/<slug>`** (el destino del QR). Módulo: `core` (`participant-routes.ts`, `event-participant-repository.ts`).

**El flujo:**
- El invitado escanea el QR (`/evento/<slug>`). Si el teléfono no está registrado, el frontend lo manda al registro de `/` y después vuelve al evento. **El registro no cambia.**
- **La lista del Admin decide quién entra.** Si la persona del token está en la lista de ese evento, entra (`200`); si no, `403` y el frontend muestra el aviso. Quien no está en la lista igual queda registrado: si el Admin lo agrega después, entra sin volver a registrarse.
- **Entrar no marca presente ni suma a la lista.** "Presente" lo marca solo el Admin al pasar lista y solo cuenta para el sorteo. Las dos rutas son de **solo lectura**: no modifican `event_participants` (ni asistencia ni boleto) y no tocan `last_seen_at`.
- Los valores `qr` de `presentePor` y `agregadoPor` (contrato de la fase 2) ya no los produce nadie; siguen en el enum.
- Un participante **excluido del sorteo** entra igual y la respuesta **no** lo dice (ni la asistencia): el participante solo ve el evento y su boleto.

**Acceso de las dos rutas:** participante, header `X-Device-Token` (`requireParticipant`). Comparten este error (se omite de las tablas):

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Registro no encontrado` | `Registrate para continuar.` | Sin header, token inventado o persona borrada. En una ruta del evento, el frontend borra el registro del teléfono y manda a `/`. | `null` |

### Esquema

Copiado textual de `src/modules/core/validators.ts` (sección "Feature 2, fase 3"). Es lo que ve el participante: **sin** `id`, `url` ni fechas de auditoría, y **sin** asistencia ni exclusión. `boleto` es el número de la persona en ese evento (el frontend lo muestra como `#012`).

```ts
export const eventoParticipanteSchema = z.object({
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    boleto: z.number().int().min(1)
});

export const eventosParticipanteDataSchema = z.object({ eventos: z.array(eventoParticipanteSchema) });
export const eventoParticipanteDataSchema = z.object({ evento: eventoParticipanteSchema });
```

### `GET /api/participantes/me/eventos`

Los eventos en cuya lista está la persona del token, del más reciente al más viejo (`eventDate` desc, después fecha de creación desc). **Sin paginación.** Si la quitan de la lista de un evento, ese evento deja de aparecer. No hay params ni query.

`200` `Tus eventos` / `Eventos en los que estás en la lista.`:

```json
{
  "statusCode": 200,
  "title": "Tus eventos",
  "message": "Eventos en los que estás en la lista.",
  "success": true,
  "data": {
    "eventos": [
      {
        "slug": "fiesta-de-fin-de-ano-2026",
        "name": "Fiesta de Fin de Año 2026",
        "description": "Salón principal, 7 p. m.",
        "eventDate": "2026-12-20",
        "boleto": 12
      },
      {
        "slug": "cena-2026",
        "name": "Cena 2026",
        "description": null,
        "eventDate": "2026-06-05",
        "boleto": 3
      }
    ]
  }
}
```

Sin eventos (`200`, misma `title` y `message`):

```json
{
  "statusCode": 200,
  "title": "Tus eventos",
  "message": "Eventos en los que estás en la lista.",
  "success": true,
  "data": { "eventos": [] }
}
```

Errores: solo el `401` de arriba.

### `GET /api/participantes/me/eventos/:slug`

Entrar a un evento por su slug (el del QR). Param `slug`: **cualquier texto**; no se valida con 400.

`200` `Evento` / `Estás en la lista de este evento.`:

```json
{
  "statusCode": 200,
  "title": "Evento",
  "message": "Estás en la lista de este evento.",
  "success": true,
  "data": {
    "evento": {
      "slug": "fiesta-de-fin-de-ano-2026",
      "name": "Fiesta de Fin de Año 2026",
      "description": null,
      "eventDate": "2026-12-20",
      "boleto": 12
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 403 | `No estás en la lista` | `Tu identidad no está en la lista de este evento. Hablá con el organizador.` | El evento existe pero la persona no está en su lista (nunca estuvo, o el Admin la quitó). | `null` |
| 404 | `Evento no disponible` | `Este evento ya no está disponible.` | No hay evento con ese slug. **Un slug con formato inválido (`ABC`, `a`) también es `404`, no `400`:** para el participante es una URL que no existe. | `null` |

```json
{
  "message": "Tu identidad no está en la lista de este evento. Hablá con el organizador.",
  "data": null,
  "title": "No estás en la lista",
  "success": false,
  "statusCode": 403
}
```

```json
{
  "message": "Este evento ya no está disponible.",
  "data": null,
  "title": "Evento no disponible",
  "success": false,
  "statusCode": 404
}
```

```json
{
  "message": "Registrate para continuar.",
  "data": null,
  "title": "Registro no encontrado",
  "success": false,
  "statusCode": 401
}
```

### Reglas

- La lista del Admin decide la entrada; entrar no marca presente, no suma a la lista ni cambia el boleto.
- Orden de las comprobaciones: `401` (token) → `404` (slug sin evento, incluido el de formato inválido) → `403` (no está en la lista) → `200`.
- Las respuestas nunca llevan la identidad de otras personas ni datos del Admin.

### Cambio de textos (Admin, fase 1 de la feature 2)

"dirección" pasa a "enlace" (ya actualizado arriba en la sección "Feature 2, fase 1: eventos"):
- `409` `Slug repetido`: `Ya hay un evento con ese enlace. Elegí otro.`
- `warnings` del `PATCH /api/eventos/:id` al cambiar el slug: `El enlace del evento cambió: los QR impresos antes dejan de funcionar.`

### Probar a mano

Un token de prueba: registrar a la persona (`POST /api/participantes/registro`, devuelve `data.token`), y con la cookie del Admin (login con `ADMIN_INITIAL_*` del `.env`) agregarla a la lista del evento (`POST /api/eventos/<eventoId>/participantes` con la misma identidad).

```bash
curl -s -H 'content-type: application/json' -d '{"name":"Ana Pérez","identidad":"0801199900001"}' http://localhost:3000/api/participantes/registro   # data.token
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
curl -b cookies.txt -H 'content-type: application/json' -d '{"name":"Ana Pérez","identidad":"0801199900001"}' http://localhost:3000/api/eventos/<eventoId>/participantes
curl -H 'X-Device-Token: <token>' http://localhost:3000/api/participantes/me/eventos
curl -H 'X-Device-Token: <token>' http://localhost:3000/api/participantes/me/eventos/<slug>
```

## Feature 3, fase 1: subida de fotos

Pantallas: **`/evento/<slug>/subir`** (el participante elige fotos y se suben en segundo plano) y el borrado del Admin (la pantalla de moderación llega en la fase 3). Módulo: **`photos`** (`src/modules/photos`; solo importa de `core`).

### Reglas generales

- **Quién sube:** cualquier persona **de la lista del evento** (presente o no), en cualquier momento mientras el evento exista. Autenticación: header `X-Device-Token` (`requireParticipant`). Las rutas de `/api/album/:slug/...` comparten estos errores (se omiten de las tablas):

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Registro no encontrado` | `Registrate para continuar.` | Sin header, token inventado o persona borrada. | `null` |
| 404 | `Evento no disponible` | `Este evento ya no está disponible.` | No hay evento con ese slug (también con formato inválido). | `null` |
| 403 | `No estás en la lista` | `Tu identidad no está en la lista de este evento. Hablá con el organizador.` | El evento existe pero la persona no está en su lista. | `null` |

  El orden es `401` → `429` (solo la subida) → `404` → `403` → el resto (archivo y campos). Se resuelve la lista **antes** de leer el archivo.
- **Una foto por request.** Cada archivo se sube con su propio `POST` y su propio `uploadId`.
- **Procesamiento del servidor (siempre vuelve a codificar):** se aplica la orientación EXIF; el lado mayor queda en **2560 px como máximo** (sin agrandar); sale **JPEG calidad 85 sin metadatos** (nada de GPS, ni EXIF, ni perfil); si el original tiene transparencia (PNG/WebP), el fondo es **blanco**. La miniatura es JPEG calidad 75 con el lado mayor de **640 px**. `ancho` y `alto` son los de la imagen ya procesada (y girada). Una imagen de más de 60 megapíxeles se rechaza con `415`.
- **El formato se detecta por el contenido**, no por la extensión ni por el `Content-Type` del archivo. Solo JPEG, PNG y WebP. Los GIF, HEIC, videos, PDF o un `.txt` renombrado a `.jpg` dan `415`.
- **Idempotencia:** `uploadId` (UUID) es **único en todo el sistema**.
  - Mismo `uploadId` de **la misma persona y el mismo evento**: `200` con la foto ya guardada (mismo `data` que el `201`), sin procesar ni guardar otra. El frontend reintenta con el mismo `uploadId` hasta tener respuesta.
  - Dos requests simultáneos con el mismo `uploadId`: una sola foto; el que pierde devuelve la existente (`200`).
  - `uploadId` que ya usó **otra persona u otro evento**: `409`.
- **Rate limit:** 60 subidas por minuto **por teléfono** (por el token, no por la IP: en un evento todos comparten el wifi). Cuentan todos los intentos. `429`.
- **Las imágenes no son JSON** (única excepción de la API, junto con el QR): `GET /api/fotos/:fotoId/imagen` y `.../miniatura` devuelven `image/jpeg`. Sus errores sí son `ApiError`.
- Las respuestas nunca llevan la identidad de nadie: el autor es solo `autor.nombre`.

### Esquemas

Copiados textual de `src/modules/photos/validators.ts`.

```ts
export const MAX_MB_PER_PHOTO = 15;
export const PHOTO_FORMATS = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const UPLOAD_ID_MESSAGE = 'El ID de subida no es válido.';
export const DESCRIPTION_MESSAGE = 'La descripción admite hasta 300 caracteres.';
export const PHOTO_FILE_MESSAGE = 'Elegí una foto para subir.';

/** Descripción: sin espacios en los extremos, hasta 300 caracteres; vacía se guarda `null`. */
export const descripcionSchema = z
    .string({ message: DESCRIPTION_MESSAGE })
    .trim()
    .max(300, { message: DESCRIPTION_MESSAGE })
    .transform((value) => (value === '' ? null : value));

export const fotoSchema = z.object({
    id: z.uuid(),
    descripcion: z.string().nullable(),
    ancho: z.number().int(),
    alto: z.number().int(),
    autor: z.object({ nombre: z.string() }),
    createdAt: z.iso.datetime(),
    urls: z.object({ imagen: z.string(), miniatura: z.string() })
});
export const fotoDataSchema = z.object({ foto: fotoSchema });

export const albumConfigDataSchema = z.object({
    maxFotosPorSubida: z.number().int().min(1),
    maxMbPorFoto: z.number().int().min(1),
    formatos: z.array(z.string())
});

/** Campos de texto del multipart de POST /api/album/:slug/fotos (el archivo `foto` se valida aparte). */
export const subirFotoBodySchema = z.object({
    uploadId: z.uuid({ message: UPLOAD_ID_MESSAGE }),
    descripcion: descripcionSchema.optional()
});

/** Body de PATCH /api/album/:slug/fotos/:fotoId */
export const editarFotoBodySchema = z.object(
    { descripcion: descripcionSchema.nullable() },
    { message: DESCRIPTION_MESSAGE }
);
```

`urls` son **rutas relativas** (`/api/fotos/<id>/imagen`, `/api/fotos/<id>/miniatura`): sirven tal cual en un `<img src>` (el navegador habla con el nginx del frontend, mismo origen).

### `GET /api/album/config` (público)

`200` `Configuración del álbum` / `Límites de la subida de fotos.` (el frontend lo usa para el contador y los avisos; `maxFotosPorSubida` sale de `MAX_PHOTOS_PER_UPLOAD`):

```json
{
  "statusCode": 200,
  "title": "Configuración del álbum",
  "message": "Límites de la subida de fotos.",
  "success": true,
  "data": {
    "maxFotosPorSubida": 4,
    "maxMbPorFoto": 15,
    "formatos": ["image/jpeg", "image/png", "image/webp"]
  }
}
```

### `POST /api/album/:slug/fotos` (participante en la lista)

`multipart/form-data` (no JSON; **no** pongas el `Content-Type` a mano: el navegador agrega el `boundary`):

| Campo | Tipo | Obligatorio | Notas |
|---|---|---|---|
| `foto` | archivo | sí | JPEG, PNG o WebP, hasta **15 MB**. Un solo archivo. |
| `uploadId` | texto (UUID) | sí | Lo genera el frontend por archivo (`crypto.randomUUID()`) y lo reusa en cada reintento. |
| `descripcion` | texto | no | Hasta 300 caracteres tras el `trim`; vacío = sin descripción. |

`201` `Foto compartida` / `Tu foto ya está en el álbum.` (el reintento de un `uploadId` ya guardado: `200`, mismo `data`):

```json
{
  "statusCode": 201,
  "title": "Foto compartida",
  "message": "Tu foto ya está en el álbum.",
  "success": true,
  "data": {
    "foto": {
      "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
      "descripcion": "El brindis",
      "ancho": 1920,
      "alto": 1280,
      "autor": { "nombre": "Ana Pérez" },
      "createdAt": "2026-12-20T20:15:42.123Z",
      "urls": {
        "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
        "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
      }
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Falta el archivo (`path: "foto"`, `Elegí una foto para subir.`; también si el archivo viene en otro campo), `uploadId` ausente o que no es UUID (`path: "uploadId"`), `descripcion` de más de 300 (`path: "descripcion"`). | `[{ path: "foto" \| "uploadId" \| "descripcion", message }]` |
| 409 | `ID de subida repetido` | `Generá un ID nuevo para esta foto.` | El `uploadId` ya lo usó otra persona u otro evento. | `null` |
| 413 | `Foto muy pesada` | `La foto supera los 15 MB.` | El archivo pesa más de 15 MB. | `null` |
| 415 | `Formato no soportado` | `Solo se pueden subir fotos JPEG, PNG o WebP.` | El contenido no es JPEG, PNG ni WebP, no se puede leer, o es de más de 60 megapíxeles. | `null` |
| 429 | `Demasiadas fotos` | `Esperá un minuto y volvé a probar.` | Más de 60 subidas en un minuto desde el mismo teléfono. | `null` |

```json
{ "message": "Solo se pueden subir fotos JPEG, PNG o WebP.", "data": null, "title": "Formato no soportado", "success": false, "statusCode": 415 }
```

```json
{
  "message": "Revisa los campos marcados.",
  "data": [{ "path": "foto", "message": "Elegí una foto para subir." }],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

### `PATCH /api/album/:slug/fotos/:fotoId` (participante en la lista, solo el autor)

Body JSON `{ "descripcion": "texto" | "" | null }` (la clave es obligatoria; `""` y `null` quitan la descripción). `fotoId` que no es UUID es un `404`.

`200` `Descripción guardada` / `Guardamos la descripción de tu foto.`, `data: { foto }` (la misma forma de arriba).

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `descripcion` ausente, que no es texto ni `null`, o de más de 300 (`path: "descripcion"`). | `[{ path, message }]` |
| 403 | `No es tu foto` | `Solo quien subió la foto puede cambiar la descripción.` | La foto es de otro participante del evento. | `null` |
| 404 | `Foto no encontrada` | `Puede que la hayan eliminado.` | No hay foto con ese id **en ese evento** (incluye la de otro evento y la oculta por el Admin). | `null` |

### `GET /api/fotos/:fotoId/imagen` y `GET /api/fotos/:fotoId/miniatura` (públicos por id)

Sin autenticación: un `<img>` no manda el `X-Device-Token`, y el id es un UUID imposible de adivinar. `200` con el binario `image/jpeg` y los headers `Cache-Control: private, max-age=3600` y `X-Content-Type-Options: nosniff`. La imagen tiene el lado mayor ≤ 2560 px; la miniatura ≤ 640 px.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 404 | `Foto no encontrada` | `Puede que la hayan eliminado.` | No existe (o el id no es UUID), está oculta por el Admin o falta el archivo. **JSON** (`ApiError`), no imagen. | `null` |

### `DELETE /api/fotos/:fotoId` (Admin)

Cookie del Admin (`requireAdmin`). Borra la fila y los dos archivos (si un archivo ya no está, no es error). `200` `Foto eliminada` / `La foto se eliminó del álbum.`, `data: null`.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `fotoId` que no es UUID (`path: "fotoId"`). | `[{ path, message }]` |
| 401 | `Sesión expirada` | `Tu sesión terminó. Iniciá sesión nuevamente.` | Sin cookie de Admin válida. | `null` |
| 404 | `Foto no encontrada` | `Puede que la hayan eliminado.` | No existe. | `null` |

### Cambios en rutas existentes

- `DELETE /api/eventos/:eventoId/participantes/:participanteId`: el `409` pasa a `No se puede quitar de la lista` / `Tiene fotos o ganó un premio en este evento.` (ya actualizado arriba, en la fase 2 de la feature 2).
- `DELETE /api/eventos/:id` con fotos: sigue siendo el `409` de siempre (las fotos impiden borrar el evento).

### Probar a mano

Hace falta un token de alguien **en la lista de un evento**: registrar a la persona (`POST /api/participantes/registro`, `data.token`) y, con la cookie del Admin (`ADMIN_INITIAL_*` del `.env`), agregarla a la lista (`POST /api/eventos/<eventoId>/participantes`).

```bash
curl -s http://localhost:3000/api/album/config
curl -i -H 'X-Device-Token: <token>' -F "foto=@./foto.jpg" -F "uploadId=$(uuidgen)" -F "descripcion=El brindis" http://localhost:3000/api/album/<slug>/fotos
# Reintento con el mismo uploadId: 200 y la misma foto
curl -i -X PATCH -H 'X-Device-Token: <token>' -H 'content-type: application/json' -d '{"descripcion":"Nueva"}' http://localhost:3000/api/album/<slug>/fotos/<fotoId>
curl -o miniatura.jpg http://localhost:3000/api/fotos/<fotoId>/miniatura
curl -o imagen.jpg http://localhost:3000/api/fotos/<fotoId>/imagen
curl -i -b cookies.txt -X DELETE http://localhost:3000/api/fotos/<fotoId>
```

## Feature 3, fase 2: álbum en tiempo real

Pantallas: **`/evento/<slug>`** (el álbum: grilla con scroll infinito y tiempo real) y **`/f/<fotoId>`** (el detalle de una foto, también destino del QR de la foto). Módulo: `photos` (`src/modules/photos`).

### Reglas generales

- **Quién ve el álbum:** el participante **en la lista del evento** (header `X-Device-Token`, `requireParticipant`). Las rutas de `/api/album/:slug/...` comparten los mismos `401` / `404` / `403` de la fase 1 (`Registro no encontrado`, `Evento no disponible`, `No estás en la lista`), siempre en JSON y **antes** de abrir el stream. Las fotos **ocultas** (`hidden_at`) no aparecen en la lista, ni en el detalle, ni como vecinas, ni en la imagen o el QR: solo las ve el Admin (fase 3).
- **El token solo viaja en el header `X-Device-Token`**, también en el stream: el backend **no** lo acepta por query string ni por cookie. `EventSource` no puede mandar headers, así que el frontend lee el stream con `fetch` (cuerpo en streaming) y un parser SSE propio, y manda `Last-Event-ID` a mano al reconectar.
- **Orden del álbum:** de la más reciente a la más vieja (`created_at desc, id desc`).

### Esquemas

Copiados textual de `src/modules/photos/validators.ts` (sección "Fase 2"). `fotoSchema` es el de la fase 1.

```ts
export const ALBUM_PAGE_DEFAULT = 30;
export const ALBUM_PAGE_MAX = 60;
export const CURSOR_MESSAGE = 'El cursor no es válido.';
export const LIMIT_MESSAGE = 'El límite tiene que ser un número entre 1 y 60.';
export const SINCE_MESSAGE = 'El parámetro desde tiene que ser un número entero.';

/** Query de GET /api/album/:slug/fotos (el cursor es opaco: se manda tal cual lo devolvió el servidor). */
export const listarFotosQuerySchema = z.object({
    cursor: z.string({ message: CURSOR_MESSAGE }) /* se decodifica y valida; inválido => 400 path "cursor" */.optional(),
    limite: z.coerce
        .number({ message: LIMIT_MESSAGE })
        .int({ message: LIMIT_MESSAGE })
        .min(1, { message: LIMIT_MESSAGE })
        .max(ALBUM_PAGE_MAX, { message: LIMIT_MESSAGE })
        .default(ALBUM_PAGE_DEFAULT)
});

export const listarFotosDataSchema = z.object({
    fotos: z.array(fotoSchema),
    siguienteCursor: z.string().nullable(),
    total: z.number().int().min(0),
    ultimoCambio: z.number().int().min(0)
});

/** Query de GET /api/album/:slug/eventos (el `Last-Event-ID` va en el header). */
export const albumStreamQuerySchema = z.object({
    desde: z.coerce.number({ message: SINCE_MESSAGE }).int({ message: SINCE_MESSAGE }).min(0, { message: SINCE_MESSAGE }).optional()
});

export const detalleFotoDataSchema = z.object({
    foto: fotoSchema,
    evento: z.object({ slug: z.string(), name: z.string(), eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    anteriorId: z.uuid().nullable(),
    siguienteId: z.uuid().nullable(),
    esMia: z.boolean()
});

/** Payloads (`data:`) de los eventos SSE. */
export const albumEventoFotoSchema = z.object({ foto: fotoSchema, total: z.number().int().min(0) });
export const albumEventoIdSchema = z.object({ id: z.uuid(), total: z.number().int().min(0) });
export const albumResetSchema = z.object({ ultimoCambio: z.number().int().min(0) });

export const fotoQrQuerySchema = z.object({ formato: z.enum(['png', 'svg'], { message: 'El formato debe ser png o svg.' }).default('png') });
```

### `GET /api/album/:slug/fotos` (participante en la lista)

Las fotos **visibles** del evento con cursor. Query: `cursor` (opaco; se omite en la primera página) y `limite` (1 a 60, por defecto 30).

- `siguienteCursor` es `null` en la última página. Una página que justo agota las fotos también devuelve `null`.
- **El cursor es estable:** las fotos nuevas que llegan arriba mientras se pagina **no** duplican ni corren las páginas siguientes (el cursor apunta a "las anteriores a esta foto", no a un número de página).
- `total` es la cantidad de fotos visibles del evento (sin importar la página).
- **`ultimoCambio`** es el `id` del último cambio del álbum de ese evento (si el evento no tiene cambios guardados, el del último cambio purgado del sistema, o `0` en uno nuevo: es un número opaco que sirve igual para abrir el stream). Se lee **antes** de leer las fotos: el cliente abre el stream con `desde=<ultimoCambio>` (o `Last-Event-ID`) y así no queda hueco entre la lista y el canal (a lo sumo recibe por SSE una foto que ya vio en la lista: se descarta por `id`). Es el de la **primera** página; las siguientes lo devuelven pero el cliente puede ignorarlo.

`200` `Fotos del álbum` / `Fotos del evento, de la más reciente a la más vieja.`:

```json
{
  "statusCode": 200,
  "title": "Fotos del álbum",
  "message": "Fotos del evento, de la más reciente a la más vieja.",
  "success": true,
  "data": {
    "fotos": [
      {
        "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
        "descripcion": "El brindis",
        "ancho": 1920,
        "alto": 1280,
        "autor": { "nombre": "Ana Pérez" },
        "createdAt": "2026-12-20T20:15:42.123Z",
        "urls": {
          "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
          "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
        }
      }
    ],
    "siguienteCursor": "MjAyNi0xMi0yMCAyMDoxNTo0Mi4xMjM0NTYrMDB8NmYxZDNjNTItOGEwZS00YzU3LWIxZjQtMmQ5YTdlMWMzYjkw",
    "total": 87,
    "ultimoCambio": 412
  }
}
```

Álbum vacío: `{ "fotos": [], "siguienteCursor": null, "total": 0, "ultimoCambio": 0 }`.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `cursor` que no emitió el servidor (`path: "cursor"`, `El cursor no es válido.`), `limite` fuera de 1 a 60 o que no es un entero (`path: "limite"`). | `[{ path, message }]` |

### `GET /api/album/:slug/eventos` (SSE, participante en la lista)

Stream `text/event-stream` con los cambios del álbum en vivo. Headers de la respuesta: `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`. Los errores `401`/`404`/`403` (y el `400` de `desde`) llegan como **JSON normal** antes de abrir el stream.

**Formato.** Cada evento es `event: <tipo>\nid: <n>\ndata: <json>\n\n`. Al abrir manda `retry: 3000` (el cliente espera 3 s antes de reconectar) y cada 15 s un comentario `: ping`. El `data` es **el payload tal cual** (JSON en una línea; **no** va envuelto en `ApiResponse`).

**El `id:` es el id del registro de cambios del evento** (no un contador del stream): crece, pero no es consecutivo (los cambios de otros eventos usan ids intermedios). El cliente guarda el último `id` que recibió y lo manda como `Last-Event-ID` al reconectar.

| `event:` | `data` | Cuándo |
|---|---|---|
| `foto-nueva` | `{ foto, total }` | Se subió una foto (solo la primera vez: el reintento idempotente de la subida **no** publica). |
| `foto-actualizada` | `{ foto, total }` | El autor cambió la descripción. |
| `foto-visible` | `{ foto, total }` | El Admin volvió a mostrar una foto oculta (fase 3). |
| `foto-oculta` | `{ id, total }` | El Admin ocultó una foto (fase 3): sacarla de la grilla, del detalle y de la presentación. |
| `foto-eliminada` | `{ id, total }` | El Admin eliminó una foto: igual que `foto-oculta`. |
| `reset` | `{ ultimoCambio }` | El servidor no puede reenviar lo perdido: **volver a cargar el álbum desde cero** (ver abajo). Su `id:` es el `ultimoCambio`. |

`total` es la cantidad de fotos visibles del evento **al momento de armar el evento** (en un reenvío, la de ese momento, no la de cuando ocurrió el cambio original). `foto` es el serializador de siempre, con `autor.nombre` (nunca la identidad). Un `foto-nueva` o `foto-actualizada` de una foto que ya está oculta o eliminada **no se reenvía** (los cambios posteriores la sacan igual).

Ejemplo:

```
retry: 3000

event: foto-nueva
id: 413
data: {"foto":{"id":"6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90","descripcion":null,"ancho":1920,"alto":1280,"autor":{"nombre":"Ana Pérez"},"createdAt":"2026-12-20T20:15:42.123Z","urls":{"imagen":"/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen","miniatura":"/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"}},"total":88}

: ping

event: foto-eliminada
id: 415
data: {"id":"6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90","total":87}

event: reset
id: 420
data: {"ultimoCambio":420}
```

**Cómo se usa y se reconecta:**
1. Cargar la primera página de `GET /api/album/:slug/fotos` y guardar `ultimoCambio`.
2. Abrir el stream con `fetch` y el header `X-Device-Token`, **con `Last-Event-ID: <ultimoCambio>`** (o el query `?desde=<ultimoCambio>`; el header manda si vienen los dos). El servidor manda primero, en orden, los cambios con `id` mayor, y sigue con los nuevos, sin repetir ni perder ninguno (se suscribe antes de leer los pendientes).
3. Cada evento que llega actualiza el `Last-Event-ID` guardado. Al cortarse la conexión, reconectar con ese valor (esperando los 3 s de `retry`).
4. **Sin `Last-Event-ID` ni `desde`**, solo llegan los cambios nuevos (no hay reenvío).
5. **`reset`** en lugar del reenvío cuando: el id es **más viejo** que lo que guarda el servidor (los cambios se conservan 48 horas y se purgan cada hora), es **mayor** que el último que existe, o hay **más de 500** cambios pendientes. El cliente descarta su estado, vuelve a cargar el álbum (paso 1) y reabre el stream. Un `Last-Event-ID` que no es un número se ignora (como si no viniera); un `desde` que no es un entero da `400`.
6. Los `403`/`404`/`401` al reconectar (te quitaron de la lista, el evento se borró, se perdió el registro) llegan como JSON antes del stream: el frontend deja de reconectar y muestra el aviso que corresponde.

Errores (JSON, antes del stream):

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `desde` que no es un entero mayor o igual a 0 (`path: "desde"`). | `[{ path, message }]` |

### `GET /api/fotos/:fotoId` (participante en la lista del evento de la foto)

El detalle. Hay que estar **en la lista del evento al que pertenece la foto**. `anteriorId` es la foto visible **más nueva** que esta y `siguienteId` la **más vieja** (el orden del álbum; saltan las ocultas): el frontend las usa para deslizar. `esMia` dice si la subió la persona del token (puede editar la descripción con el `PATCH` de la fase 1).

`200` `Foto` / `Detalle de la foto.`:

```json
{
  "statusCode": 200,
  "title": "Foto",
  "message": "Detalle de la foto.",
  "success": true,
  "data": {
    "foto": {
      "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
      "descripcion": "El brindis",
      "ancho": 1920,
      "alto": 1280,
      "autor": { "nombre": "Ana Pérez" },
      "createdAt": "2026-12-20T20:15:42.123Z",
      "urls": {
        "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
        "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
      }
    },
    "evento": { "slug": "fiesta-de-fin-de-ano-2026", "name": "Fiesta de Fin de Año 2026", "eventDate": "2026-12-20" },
    "anteriorId": "0c9e1a7e-52b4-4f0e-8d36-7a1b2c3d4e5f",
    "siguienteId": null,
    "esMia": false
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Registro no encontrado` | `Registrate para continuar.` | Sin header, token inventado o persona borrada. | `null` |
| 403 | `No estás en la lista` | `Tu identidad no está en la lista de este evento. Hablá con el organizador.` | La foto existe pero la persona no está en la lista de su evento. | `null` |
| 404 | `Foto no disponible` | `Esta foto ya no está disponible.` | No existe (o el id no es UUID) o está oculta. Se comprueba antes que el `403`. | `null` |

### Descarga y QR (públicos por id)

- **`GET /api/fotos/:fotoId/imagen?descargar=1`:** igual que en la fase 1 pero con `Content-Disposition: attachment; filename="<slug>-<primeros 8 del id>.jpg"` (por ejemplo `fiesta-de-fin-de-ano-2026-6f1d3c52.jpg`). Sin `descargar=1` es la imagen de siempre (sin `Content-Disposition`).
- **`GET /api/fotos/:fotoId/qr?formato=svg|png`** (por defecto `png`): el QR de `PUBLIC_BASE_URL/f/<fotoId>`, con las mismas opciones que el QR del evento (negro sobre blanco, margen 2, corrección M; PNG de 1024 px). `Content-Type: image/svg+xml` o `image/png`, `Content-Disposition: inline` (se muestra en la página), `Cache-Control: private, max-age=3600`. Una foto oculta o inexistente da el `404` de la fase 1 (`Foto no encontrada`, JSON); `formato` inválido da `400` (`path: "formato"`).

### Datos de prueba y modo mocks

- Un token de alguien **en la lista de un evento** (ver "Probar a mano" de la fase 1) y fotos subidas con `POST /api/album/<slug>/fotos`.
- En mocks (MSW): devolver los ejemplos de arriba; para el stream, un handler que emita cada tipo de evento y un `reset`.

### Probar a mano

```bash
curl -H 'X-Device-Token: <token>' "http://localhost:3000/api/album/<slug>/fotos?limite=30"
curl -H 'X-Device-Token: <token>' "http://localhost:3000/api/album/<slug>/fotos?cursor=<siguienteCursor>"
curl -N -H 'X-Device-Token: <token>' http://localhost:3000/api/album/<slug>/eventos
curl -N -H 'X-Device-Token: <token>' -H 'Last-Event-ID: <ultimoCambio>' http://localhost:3000/api/album/<slug>/eventos
curl -H 'X-Device-Token: <token>' http://localhost:3000/api/fotos/<fotoId>
curl -OJ "http://localhost:3000/api/fotos/<fotoId>/imagen?descargar=1"
curl -o qr.svg "http://localhost:3000/api/fotos/<fotoId>/qr?formato=svg"
```

## Feature 3, fase 3: moderación y ZIP

Pantalla: **`/admin/eventos/:id/fotos`** (moderación: todas las fotos del evento, ocultar y volver a mostrar, eliminar, descargar el ZIP). Módulo: `photos`.

### Reglas generales

- **Todas las rutas son del Admin** (cookie `album_admin`, `requireAdmin`). Sin sesión válida: `401` `Sesión expirada` / `Tu sesión terminó. Iniciá sesión nuevamente.` (`data: null`). Se omite de las tablas de errores.
- **Ocultar** no pide motivo y se puede deshacer; **eliminar** (`DELETE /api/fotos/:fotoId`, fase 1) es definitivo (fila y archivos). Las fotos **ocultas solo las ve el Admin**: ni su autor. Desaparecen del álbum, del detalle (`404`), de las vecinas, del `total` y de las imágenes públicas del participante. El ZIP lleva **solo las visibles**.
- Los errores `400` de validación de `:eventoId` y `:fotoId` que no son UUID usan `Datos inválidos` con `path: "eventoId"` / `"fotoId"`.
- `404` `Evento no encontrado` / `Puede que lo hayan eliminado. Actualizá la lista.` si el evento no existe (el mismo de `GET /api/eventos/:id`), en las rutas `/api/eventos/:eventoId/fotos...`.

### Esquemas

Copiados textual de `src/modules/photos/validators.ts` (sección "Fase 3"). `fotoSchema` es el de la fase 1.

```ts
export const ADMIN_PAGE_DEFAULT = 50;
export const ADMIN_PAGE_MAX = 100;
export const ADMIN_LIMIT_MESSAGE = 'El límite tiene que ser un número entre 1 y 100.';
export const ESTADO_MESSAGE = 'El estado tiene que ser todas, visibles u ocultas.';
export const VISIBILITY_MESSAGE = 'Indicá si la foto va oculta (true) o visible (false).';
export const ESTADOS_FOTO = ['todas', 'visibles', 'ocultas'] as const;

/** La foto para el Admin: la de siempre más si está oculta y el boleto del autor (`Ana Torres · #047`). */
export const fotoAdminSchema = fotoSchema.extend({
    oculta: z.boolean(),
    ocultaEn: z.iso.datetime().nullable(),
    autor: z.object({ nombre: z.string(), boleto: z.number().int().min(1) })
});
export const fotoAdminDataSchema = z.object({ foto: fotoAdminSchema });

export const resumenFotosSchema = z.object({
    total: z.number().int().min(0),
    visibles: z.number().int().min(0),
    ocultas: z.number().int().min(0)
});

/** Query de GET /api/eventos/:eventoId/fotos (el cursor es opaco, el mismo formato que el del álbum). */
export const listarFotosAdminQuerySchema = z.object({
    estado: z.enum(ESTADOS_FOTO, { message: ESTADO_MESSAGE }).default('todas'),
    cursor: z.string() /* se decodifica y valida; inválido => 400 path "cursor" */.optional(),
    limite: z.coerce.number().int().min(1).max(ADMIN_PAGE_MAX).default(ADMIN_PAGE_DEFAULT) /* mensaje: ADMIN_LIMIT_MESSAGE */
});

export const listarFotosAdminDataSchema = z.object({
    fotos: z.array(fotoAdminSchema),
    siguienteCursor: z.string().nullable(),
    resumen: resumenFotosSchema,
    ultimoCambio: z.number().int().min(0)
});

/** Body de PUT /api/fotos/:fotoId/visibilidad */
export const visibilidadBodySchema = z.object({ oculta: z.boolean({ message: VISIBILITY_MESSAGE }) }, { message: VISIBILITY_MESSAGE });

/** Payloads (`data:`) del SSE del Admin. */
export const adminEventoFotoSchema = z.object({ foto: fotoAdminSchema, resumen: resumenFotosSchema });
export const adminEventoIdSchema = z.object({ id: z.uuid(), resumen: resumenFotosSchema });
```

`autor.boleto` es el boleto de esa persona **en ese evento**: el frontend arma `Ana Torres · #047`. Solo el Admin recibe el boleto (las respuestas del participante siguen con `autor: { nombre }`).

### `GET /api/eventos/:eventoId/fotos`

Las fotos del evento, de la más reciente a la más vieja (`created_at desc, id desc`), con cursor (estable, igual que el del álbum). Query: `estado` (`todas` por defecto, `visibles` u `ocultas`), `cursor` (omitirlo en la primera página) y `limite` (1 a 100, 50 por defecto).

- `resumen` es del **evento completo** (no cambia con `estado` ni con la página): `total = visibles + ocultas`.
- `ultimoCambio` se usa igual que en el álbum: el frontend abre el SSE del Admin con `Last-Event-ID: <ultimoCambio>` (ver abajo). Se lee antes de las fotos.

`200` `Fotos del evento` / `Fotos del evento, visibles y ocultas.`:

```json
{
  "statusCode": 200,
  "title": "Fotos del evento",
  "message": "Fotos del evento, visibles y ocultas.",
  "success": true,
  "data": {
    "fotos": [
      {
        "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
        "descripcion": "El brindis",
        "ancho": 1920,
        "alto": 1280,
        "autor": { "nombre": "Ana Torres", "boleto": 47 },
        "createdAt": "2026-12-20T20:15:42.123Z",
        "urls": {
          "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
          "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
        },
        "oculta": true,
        "ocultaEn": "2026-12-20T21:02:10.000Z"
      }
    ],
    "siguienteCursor": "MjAyNi0xMi0yMCAyMDoxNTo0Mi4xMjM0NTYrMDB8NmYxZDNjNTItOGEwZS00YzU3LWIxZjQtMmQ5YTdlMWMzYjkw",
    "resumen": { "total": 88, "visibles": 85, "ocultas": 3 },
    "ultimoCambio": 412
  }
}
```

Evento sin fotos: `{ "fotos": [], "siguienteCursor": null, "resumen": { "total": 0, "visibles": 0, "ocultas": 0 }, "ultimoCambio": 0 }` (`ultimoCambio` puede ser un número mayor que 0: es opaco, ver la fase 2).

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `eventoId` que no es UUID, `estado` fuera de la lista (`path: "estado"`), `cursor` inválido (`path: "cursor"`, `El cursor no es válido.`), `limite` fuera de 1 a 100 (`path: "limite"`). | `[{ path, message }]` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | El evento no existe. | `null` |

### `PUT /api/fotos/:fotoId/visibilidad`

Body `{ "oculta": true | false }` (obligatorio y booleano). **Ocultar** pone `hidden_at` y publica `foto-oculta`; **mostrar** lo quita y publica `foto-visible`. Los dos cambios (la foto y el registro del cambio) van en la misma transacción. **Idempotente:** repetir el mismo estado no cambia nada, no publica nada y responde igual.

`200` `Foto oculta` / `La foto ya no se ve en el álbum.` (oculta) o `Foto visible` / `La foto vuelve a verse en el álbum.` (mostrar), `data: { foto: FotoAdmin }`:

```json
{
  "statusCode": 200,
  "title": "Foto oculta",
  "message": "La foto ya no se ve en el álbum.",
  "success": true,
  "data": {
    "foto": {
      "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
      "descripcion": "El brindis",
      "ancho": 1920,
      "alto": 1280,
      "autor": { "nombre": "Ana Torres", "boleto": 47 },
      "createdAt": "2026-12-20T20:15:42.123Z",
      "urls": {
        "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
        "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
      },
      "oculta": true,
      "ocultaEn": "2026-12-20T21:02:10.000Z"
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `fotoId` que no es UUID (`path: "fotoId"`), o `oculta` ausente o que no es booleano (`path: "oculta"`). | `[{ path, message }]` |
| 404 | `Foto no encontrada` | `Puede que la hayan eliminado.` | La foto no existe. | `null` |

### Imágenes ocultas para el Admin

`GET /api/fotos/:fotoId/imagen`, `/miniatura` y `/qr` (fases 1 y 2) siguen dando `404` `Foto no encontrada` **al público** cuando la foto está oculta. **Con la cookie del Admin responden `200`** (para la pantalla de moderación), y esa respuesta lleva `Cache-Control: private, no-store` (así una foto que se vuelve a ocultar o a mostrar no queda en la caché del navegador). Las fotos visibles se sirven igual que antes (también con la cookie).

### `GET /api/eventos/:eventoId/fotos/eventos` (SSE, Admin)

El mismo canal que el del participante (`GET /api/album/:slug/eventos`, fase 2: mismo formato de eventos, `retry: 3000`, ping, `id:` = id del registro de cambios, `reset`), pero para el Admin y con **`FotoAdmin`** en los payloads. Autenticación: **la cookie** (`EventSource` la manda sola, igual que el `Last-Event-ID` al reconectar; también vale `?desde=<n>`; el header manda). Los errores (`401`, `404`, `400` de `desde` o `eventoId`) llegan en JSON antes del stream.

| `event:` | `data` | Cuándo |
|---|---|---|
| `foto-nueva` | `{ foto: FotoAdmin, resumen }` | Se subió una foto. |
| `foto-actualizada` | `{ foto: FotoAdmin, resumen }` | El autor cambió la descripción. |
| `foto-oculta` | `{ foto: FotoAdmin, resumen }` | Se ocultó (desde cualquier pestaña): `foto.oculta` es `true`. |
| `foto-visible` | `{ foto: FotoAdmin, resumen }` | Se volvió a mostrar: `foto.oculta` es `false`. |
| `foto-eliminada` | `{ id, resumen }` | Se eliminó. |
| `reset` | `{ ultimoCambio }` | Igual que en la fase 2: volver a cargar la lista desde cero. |

Diferencias con el canal del participante: el Admin **no** recibe `total` sino `resumen` (`{ total, visibles, ocultas }` del evento **en el momento del cambio**: se guarda con el cambio en la misma transacción, así que también es exacto en un reenvío; el `total` del participante igual. Solo los cambios guardados antes de la migración `0008` lo calculan al armar el mensaje), y recibe también `foto-oculta` con la foto completa. En un reenvío, un `foto-nueva`, `foto-actualizada`, `foto-oculta` o `foto-visible` de una foto que ya no existe se omite (el `foto-eliminada` posterior la saca igual).

```
event: foto-oculta
id: 421
data: {"foto":{"id":"6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90","descripcion":null,"ancho":1920,"alto":1280,"autor":{"nombre":"Ana Torres","boleto":47},"createdAt":"2026-12-20T20:15:42.123Z","urls":{"imagen":"/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen","miniatura":"/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"},"oculta":true,"ocultaEn":"2026-12-20T21:02:10.000Z"},"resumen":{"total":88,"visibles":84,"ocultas":4}}

event: foto-eliminada
id: 422
data: {"id":"6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90","resumen":{"total":87,"visibles":84,"ocultas":3}}
```

Los cambios que hace el Admin (ocultar, mostrar, eliminar) llegan por este canal a **todas sus pestañas** y por el del participante a los participantes: `foto-oculta` `{ id, total }` y `foto-visible` `{ foto, total }` (fase 2).

### `GET /api/eventos/:eventoId/fotos/zip`

Descarga el álbum en un **ZIP en streaming**, con las fotos **visibles en el momento de pedirlo**, de la más vieja a la más nueva, **sin recomprimir** (método `store`: ya son JPEG). `Content-Type: application/zip`, `Content-Disposition: attachment; filename="<slug>-fotos.zip"`. El frontend lo descarga con un enlace (`<a href>`; la cookie viaja sola).

Contenido:
- **`fotos.csv`**: UTF-8 **con BOM** (para Excel), separado por comas, con una fila por foto y las columnas `archivo,autor,boleto,descripcion,subida,nota`. `subida` es ISO 8601 UTC. Los textos que empiezan con `=`, `+`, `-` o `@` llevan un apóstrofo delante (para que Excel no los tome por una fórmula).
- **Una imagen por foto**, con el nombre `NNNN-<boleto con 3 dígitos>-<primeros 8 del id>.jpg`, por ejemplo `0001-047-5d0c3a58.jpg` (`NNNN` es la posición, de 0001 en adelante, para que ordenen bien).
- Si el archivo de una foto falta en el disco, se **saltea**: no está en el ZIP, su fila del CSV queda con `nota` = `falta el archivo` y la descarga no se corta.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `eventoId` que no es UUID. | `[{ path, message }]` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | El evento no existe. | `null` |
| 409 | `No hay fotos para descargar` | `El álbum todavía no tiene fotos visibles.` | No hay fotos visibles (JSON, antes de empezar). | `null` |

Si el cliente corta la descarga, el servidor aborta el ZIP y libera los archivos abiertos.

### Datos de prueba y modo mocks

- Cookie del Admin (login con `ADMIN_INITIAL_*`) y un evento con fotos (ver "Probar a mano" de la fase 1).
- En mocks (MSW): los ejemplos de arriba, un stream del Admin que emita cada tipo de evento y un `reset`, y un ZIP mínimo.

### Probar a mano

```bash
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
E=http://localhost:3000/api/eventos/<eventoId>/fotos
curl -b cookies.txt "$E?estado=ocultas&limite=50"
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"oculta":true}' http://localhost:3000/api/fotos/<fotoId>/visibilidad
curl -b cookies.txt -o oculta.jpg http://localhost:3000/api/fotos/<fotoId>/miniatura   # 200 solo con la cookie
curl -N -b cookies.txt $E/eventos
curl -N -b cookies.txt -H 'Last-Event-ID: <ultimoCambio>' $E/eventos
curl -b cookies.txt -o fotos.zip $E/zip
```


## Feature 3, fase 4: presentación

Pantalla: **la presentación** (slideshow a pantalla completa de las fotos del evento, para proyectar). Módulo: `photos`. **No hay canal nuevo**: el tiempo real usa los SSE de la fase 2 (participante) y de la fase 3 (Admin).

### Reglas generales

- **Dos puertas al mismo dato:**
  - **Participante** en la lista del evento: `GET /api/album/:slug/presentacion` (header `X-Device-Token`). Comparte los `401` / `404` / `403` de `GET /api/album/:slug/fotos` (`Registro no encontrado`, `Evento no disponible`, `No estás en la lista`), siempre en JSON.
  - **Admin**: `GET /api/eventos/:eventoId/presentacion` (cookie `album_admin`, `requireAdmin`). La computadora que proyecta **no** necesita estar registrada como participante. Sin sesión válida: `401` `Sesión expirada` (se omite de la tabla). `eventoId` que no es UUID: `400` `Datos inválidos` con `path: "eventoId"`.
- **Solo fotos visibles**, también para el Admin (las ocultas y las eliminadas no salen). Con la descripción y el nombre del autor (`autor.nombre`, nunca el boleto ni la identidad).
- **Orden:** de la **más vieja a la más nueva** (`created_at asc, id asc`), al revés que el álbum.
- **Sin paginación, con tope de seguridad de 2000 fotos.** Si el evento tiene más de 2000 visibles, se devuelven las **2000 más recientes** (igual en orden ascendente) y `recortada: true`; si no, `recortada: false`. `total` es siempre `fotos.length` (lo que viene en la respuesta, no el total del evento).
- **`ultimoCambio`** se lee **antes** que las fotos (igual que `GET /api/album/:slug/fotos`): abrir el stream desde ahí no deja hueco. Puede llegar por SSE una foto que ya viene en la lista: se descarta por `id`.
- La forma `Foto` es la de la fase 1 (`id`, `descripcion`, `ancho`, `alto`, `autor: { nombre }`, `createdAt`, `urls: { imagen, miniatura }`). Las `urls` son relativas y las imágenes visibles son públicas por id.

### Esquemas

De `src/modules/photos/validators.ts` (sección "Fase 4"). `fotoSchema` es el de la fase 1; el param del Admin es `eventoFotosParamsSchema` (fase 3).

```ts
export const PRESENTATION_MAX_PHOTOS = 2000;

export const presentacionDataSchema = z.object({
    evento: z.object({ slug: z.string(), name: z.string(), eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    fotos: z.array(fotoSchema),
    total: z.number().int().min(0),
    recortada: z.boolean(),
    ultimoCambio: z.number().int().min(0)
});
```

### `GET /api/album/:slug/presentacion` y `GET /api/eventos/:eventoId/presentacion`

Sin query ni body. Misma respuesta en las dos. `200` `Presentación` / `Fotos del evento para la presentación.`:

```json
{
  "statusCode": 200,
  "title": "Presentación",
  "message": "Fotos del evento para la presentación.",
  "success": true,
  "data": {
    "evento": { "slug": "fiesta-de-fin-de-ano-2026", "name": "Fiesta de Fin de Año 2026", "eventDate": "2026-12-20" },
    "fotos": [
      {
        "id": "0c9e1a7e-52b4-4f0e-8d36-7a1b2c3d4e5f",
        "descripcion": null,
        "ancho": 1280,
        "alto": 1920,
        "autor": { "nombre": "Luis Gómez" },
        "createdAt": "2026-12-20T20:01:10.001Z",
        "urls": {
          "imagen": "/api/fotos/0c9e1a7e-52b4-4f0e-8d36-7a1b2c3d4e5f/imagen",
          "miniatura": "/api/fotos/0c9e1a7e-52b4-4f0e-8d36-7a1b2c3d4e5f/miniatura"
        }
      },
      {
        "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
        "descripcion": "El brindis",
        "ancho": 1920,
        "alto": 1280,
        "autor": { "nombre": "Ana Pérez" },
        "createdAt": "2026-12-20T20:15:42.123Z",
        "urls": {
          "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
          "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
        }
      }
    ],
    "total": 2,
    "recortada": false,
    "ultimoCambio": 418
  }
}
```

Un evento sin fotos visibles devuelve `fotos: []`, `total: 0`, `recortada: false` (el frontend muestra el estado vacío y queda a la espera de `foto-nueva`).

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Solo Admin: `eventoId` que no es UUID (`path: "eventoId"`). | `[{ path, message }]` |
| 401 | `Registro no encontrado` | `Registrate para continuar.` | Solo participante: sin header, token inventado o persona borrada. | `null` |
| 403 | `No estás en la lista` | `Tu identidad no está en la lista de este evento. Hablá con el organizador.` | Solo participante: existe el evento pero no está en su lista. | `null` |
| 404 | `Evento no disponible` | `Este evento ya no está disponible.` | Solo participante: el slug no existe o es inválido. | `null` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | Solo Admin: el evento no existe. | `null` |

### Cómo se mantiene en vivo (sin endpoints nuevos)

1. Cargar la presentación y guardar `ultimoCambio`.
2. Abrir el SSE **desde ahí**:
   - participante: `GET /api/album/:slug/eventos?desde=<ultimoCambio>` (header `X-Device-Token`; leer con `fetch` en streaming), o `Last-Event-ID: <ultimoCambio>`;
   - Admin: `GET /api/eventos/:eventoId/fotos/eventos?desde=<ultimoCambio>` (cookie; `EventSource` sirve).
   El formato, el `retry`, el ping y la reconexión con `Last-Event-ID` son los de las fases 2 y 3.
3. Qué hace la presentación con cada evento. El `foto` del canal del Admin es `FotoAdmin` (trae campos extra: usar solo los de `Foto` y **ignorar `oculta`/`ocultaEn`/boleto**, no mostrarlos):

| `event:` | Qué hace la presentación |
|---|---|
| `foto-nueva` | **Agrega** la foto al final (es la más nueva). Si el `id` ya está, la ignora. |
| `foto-visible` | **Agrega** la foto (se volvió a mostrar). Ya no es necesariamente la más nueva: **insertarla ordenada** por `createdAt` y `id` (si el `id` ya está, ignorarla). |
| `foto-actualizada` | **Cambia la descripción** de la foto con ese `id` (si no la tiene, la ignora). |
| `foto-oculta` | **Quita** la foto con ese `id` (en el canal del Admin viene `foto`: usar `foto.id`; en el del participante, `id`). |
| `foto-eliminada` | **Quita** la foto con ese `id` (`id` en los dos canales). |
| `reset` | **Recarga la presentación** (vuelve al paso 1 con el nuevo `ultimoCambio` y reabre el stream). |

Si la lista llegó `recortada: true`, las fotos más viejas que no entraron simplemente no están; las nuevas se siguen agregando (la lista puede crecer pasado el tope hasta el próximo `reset` o recarga).

### Datos de prueba y modo mocks

- Participante: un token de alguien en la lista del evento con fotos subidas (ver "Probar a mano" de las fases 1 y 2). Admin: la cookie del login.
- En mocks (MSW): el ejemplo de arriba para las dos rutas, el estado vacío, `recortada: true`, y los errores; para el stream, los handlers de las fases 2 y 3.

### Probar a mano

```bash
curl -H 'X-Device-Token: <token>' http://localhost:3000/api/album/<slug>/presentacion
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
curl -b cookies.txt http://localhost:3000/api/eventos/<eventoId>/presentacion
# En vivo, desde el ultimoCambio recibido:
curl -N -H 'X-Device-Token: <token>' "http://localhost:3000/api/album/<slug>/eventos?desde=<ultimoCambio>"
curl -N -b cookies.txt "http://localhost:3000/api/eventos/<eventoId>/fotos/eventos?desde=<ultimoCambio>"
```
