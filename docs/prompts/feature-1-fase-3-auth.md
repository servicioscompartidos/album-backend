# Objetivo
Login del Admin en el backend: tabla de admins, admin inicial desde las variables de entorno, sesión en una cookie firmada de 12 horas, los endpoints `login`, `logout` y `me`, y el middleware `requireAdmin` que van a usar todas las rutas de gestión.

# Contexto
- Leé `docs/project-context.md` (sobre todo "Roles", "Stack" y "Convenciones") y `docs/prompts/equipo-fullstack.md` (el protocolo con frontend).
- Es la **fase 3 de 5** de la feature "Base del proyecto y Core". Las fases 1 (esqueleto) y 2 (despliegue) están hechas: hay `ApiResponse`/`ApiError`, `validate`, manejo de errores, logs, migraciones con Drizzle y el servicio `migrator` en el deploy, que aplica las migraciones antes de arrancar el backend.
- **Hay un solo rol de gestión: Admin.** No hay Operador ni roles.
- Variables que ya existen y ya se validan en `src/config/env.ts`: `SESSION_SECRET` (≥ 32), `ADMIN_INITIAL_USERNAME` (≥ 3), `ADMIN_INITIAL_PASSWORD` (≥ 8), `TRUST_PROXY`.
- Producción hoy es **HTTP** (`http://10.253.7.199:10076`, nginx del frontend delante). Una cookie `Secure` no se guardaría.
- El frontend llega por el mismo origen (proxy de Vite en desarrollo, nginx en producción).

# Tareas
1. **Tabla `admin_users`** en `src/modules/core/schema.ts`: `id` (uuid, default aleatorio), `username` (texto, único, guardado normalizado: `trim` + minúsculas), `password_hash`, `created_at`, `updated_at`, `last_login_at` (nullable). Generá la migración con `pnpm db:generate` (queda como `drizzle/0001_*.sql`) y commiteala.
2. **Hash de contraseñas:** argon2id con `@node-rs/argon2` (binarios precompilados: no necesita compilar ni scripts de instalación, ni en Windows ni en la imagen `node:22-bookworm-slim`). Un solo archivo `src/modules/core/password.ts` con `hashPassword` y `verifyPassword`.
3. **Admin inicial:** `ensureInitialAdmin()` en el service de core. Si la tabla **no tiene ningún admin**, crea uno con `ADMIN_INITIAL_USERNAME` y `ADMIN_INITIAL_PASSWORD`; si ya hay alguno, no hace nada (no pisa la clave). Tiene que ser seguro si dos procesos arrancan a la vez (`INSERT … ON CONFLICT DO NOTHING` sobre `username`). Se llama en `src/server.ts` antes de `listen`; si falla, se loguea y el proceso sale con código 1 (Docker lo reinicia). Log `info` cuando lo crea (sin la clave).
4. **Sesión en cookie firmada** (`src/modules/core/session.ts`), sin tabla de sesiones y sin librerías de JWT:
   - Valor: `base64url(JSON{ sub: adminId, username, exp })` + `.` + firma HMAC-SHA256 con `SESSION_SECRET` (base64url). Verificación con `crypto.timingSafeEqual`; una firma inválida, un JSON roto o un `exp` vencido = sin sesión.
   - Duración: **12 horas** (`SESSION_TTL_SECONDS = 43200`). El `exp` va dentro del valor firmado: no se confía solo en el `Max-Age`.
   - Cookie `album_admin`: `HttpOnly`, `SameSite=Lax`, `Path=/api`, `Max-Age=43200`, y **`Secure` solo si `req.secure`** (con `trust proxy`, es `true` cuando el proxy manda `X-Forwarded-Proto: https`). Así hoy funciona por HTTP y se vuelve `Secure` sola cuando haya HTTPS.
   - Para leer cookies, `cookie-parser` sin secreto (la firma es la propia).
5. **Endpoints** en `src/modules/core/routes.ts` (rutas de auth en un router propio del módulo si queda más claro), todos con `ApiResponse` / `ApiError` y `validate`:
   - `POST /api/auth/login`, body `{ username, password }` (los dos `string` no vacíos; `username` se normaliza igual que en la tabla). Éxito: `200`, setea la cookie, actualiza `last_login_at` y devuelve `data: { admin: { id, username }, expiresAt }` (ISO). Usuario inexistente o clave incorrecta: `401`, title `Credenciales incorrectas`, message `El usuario o la contraseña no son correctos.` (el mismo para los dos casos; con usuario inexistente se verifica igual contra un hash de relleno para que el tiempo de respuesta no lo delate).
   - `POST /api/auth/logout`: borra la cookie (mismos atributos, `Max-Age=0`). `200` siempre, haya sesión o no.
   - `GET /api/auth/me`: con sesión válida, `200` con `data: { admin: { id, username }, expiresAt }`; si no, `401`, title `Sesión no iniciada`, message `Iniciá sesión para continuar.`. Si el admin de la cookie ya no existe en la tabla, también `401`.
6. **Límite de intentos de login:** `express-rate-limit` en `POST /api/auth/login`, **5 intentos fallidos por minuto por IP** (`skipSuccessfulRequests: true`, ventana de 60 s, store en memoria). Al pasarse: `429`, title `Demasiados intentos`, message `Esperá un minuto y volvé a probar.`, con el formato de `ApiError` (handler propio, no el texto por defecto de la librería). La IP sale de `req.ip` (respeta `TRUST_PROXY`).
7. **Middleware `requireAdmin`** exportado desde `src/modules/core/index.ts` (es la única forma en que los otros módulos lo usan): verifica la cookie, deja `req.admin = { id, username }` (tipado con module augmentation de Express, sin `any`) o responde `401` title `Sesión expirada`, message `Tu sesión terminó. Iniciá sesión nuevamente.`. No consulta la base en cada request (la cookie firmada alcanza); `me` sí verifica que el admin exista.
8. **Contrato** en `docs/api/contratos.md`, sección "Fase 3: autenticación": los tres endpoints con sus esquemas zod, ejemplos JSON completos de éxito y de cada error (400 con sus `path`, 401, 429), los atributos de la cookie y el comportamiento de `requireAdmin`. Publicalo **antes de implementar** y mandá `CONTRATO login` a frontend (protocolo de `equipo-fullstack.md`).
9. **Pruebas** (vitest + supertest contra la base de pruebas):
   - Admin inicial: se crea con la tabla vacía; con un admin existente no crea otro ni cambia su clave; llamarlo dos veces no falla.
   - Login correcto: `200`, `data`, cookie con `HttpOnly`, `SameSite=Lax`, `Path=/api`, `Max-Age=43200` y **sin** `Secure`; con `X-Forwarded-Proto: https` (y `trust proxy`), **con** `Secure`. Usuario con mayúsculas o espacios entra igual.
   - Login incorrecto (usuario inexistente y clave mala): `401` con el mismo `title` y `message`. Body inválido: `400` con `path`.
   - Rate limit: el 6.º intento fallido dentro del minuto da `429`; un login correcto no cuenta. (Usá una app nueva por prueba o reseteá el store para no contaminar otras pruebas.)
   - `me`: con cookie válida `200`; sin cookie, con firma alterada, con `exp` vencido (firmá un valor con `exp` pasado) y con admin borrado: `401`.
   - `logout`: `200` y la cookie vuelve con `Max-Age=0`; después, `me` da `401`.
   - `requireAdmin`: con `extraRouters` de `createApp`, una ruta de prueba protegida da `401` sin sesión y `200` con sesión.
10. **Datos de desarrollo:** el `.env` local ya tiene `ADMIN_INITIAL_*`; documentá en el README (sección de variables) que el admin inicial se crea al arrancar si no hay ninguno, y cómo entrar en local. En `.env.test` usá valores de prueba.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError` (archivo fijo `src/shared/http/api-response.ts`, no se toca).
- Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Ningún módulo importa de otro que no sea `core`.
- No guardes la contraseña ni el valor de la cookie en los logs (pino: agregá `redact` para `req.headers.cookie` y `res.headers["set-cookie"]` si hace falta).
- No agregues roles, gestión de usuarios, cambio de clave ni recuperación de clave: no son de esta fase.
- No toques `compose.deploy.yaml` ni los workflows. No toques `docs/` salvo `docs/api/contratos.md` y el README.
- Dependencias nuevas permitidas: `@node-rs/argon2`, `cookie-parser` (+ `@types/cookie-parser`), `express-rate-limit`. Nada más sin avisar al líder.
- `pnpm typecheck`, `pnpm lint` y `pnpm test` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
