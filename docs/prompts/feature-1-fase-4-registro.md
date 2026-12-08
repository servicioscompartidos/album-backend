# Objetivo
Registro del invitado en el backend: la tabla de contactos (nombre + identidad única), la sesión de dispositivo con su token, `POST /api/participantes/registro`, `GET /api/participantes/me` y el middleware `requireParticipant` que van a usar las rutas de los eventos.

# Contexto
- Leé `docs/project-context.md` (sobre todo "Roles", "Dominio > Core", "Sesión de dispositivo" y la funcionalidad 5) y `docs/prompts/equipo-fullstack.md` (el protocolo con frontend).
- Es la **fase 4 de 5** de la feature "Base del proyecto y Core". Las fases 1 a 3 están hechas: esqueleto, despliegue y login del Admin (`admin_users`, cookie `album_admin`, `requireAdmin`, rate limit con `express-rate-limit`). Seguí los mismos patrones (`ApiResponse`/`ApiError`, `validate`, repository/service/routes en `src/modules/core`).
- **El invitado se registra una sola vez en la raíz del sitio (`/`)** con nombre e identidad. El token del dispositivo es **del contacto, no de un evento**: con él entra a todos los eventos. Los eventos y los boletos todavía no existen (son de la feature 2): esta fase no crea ninguna tabla de Fotos.
- La gestión de contactos del Admin (lista, alta manual, edición, desactivar, importar) es de la fase 5. Acá solo se crea la tabla y lo que necesita el registro.

# Tareas
1. **Tabla `contacts`** en `src/modules/core/schema.ts`:
   - `id` (uuid), `name` (texto), `identidad` (texto, **único**, siempre con guiones `0000-0000-00000`).
   - `status` (`activo` | `desactivado`, default `activo`), `deactivation_reason` (nullable), `deactivated_at` (nullable): los usa la fase 5 y Rifas, hoy solo se crean con el default.
   - `origin` (`registro` | `manual` | `importacion`), `created_at`, `updated_at`.
2. **Tabla `device_sessions`**: `id` (uuid), `contact_id` (FK a `contacts`, `on delete cascade`), `token_hash` (texto, único), `created_at`, `last_seen_at`. Generá la migración con `pnpm db:generate` (`drizzle/0002_*.sql`).
3. **Identidad** (en `validators.ts`, un solo lugar, reutilizable por la fase 5): esquema zod que acepta 13 dígitos con o sin guiones (y espacios alrededor), rechaza cualquier otra cosa y **transforma** a la forma `0000-0000-00000`. Mensaje: `Escribí una identidad válida (0000-0000-00000).`. `name`: `trim`, entre 2 y 100 caracteres, mensaje `Escribí tu nombre.`.
4. **Token de dispositivo:** 32 bytes aleatorios (`crypto.randomBytes`) en base64url. Se devuelve **una sola vez** al registrarse; en la base se guarda solo su SHA-256 (`token_hash`). Viaja en el header **`X-Device-Token`** (no en una cookie, para no mezclarse con la del Admin). Agregá `x-device-token` al `redact` de pino.
5. **`POST /api/participantes/registro`**, body `{ name, identidad }`, en una transacción:
   - Busca el contacto por identidad (normalizada). Si no existe, lo crea con `origin = 'registro'`. **Si existe, lo reutiliza y conserva su nombre** (no lo pisa con el nuevo; queda anotado como decisión pendiente en el contexto). Dos registros simultáneos con la misma identidad nuevo no pueden crear dos contactos ni fallar con 500: `INSERT … ON CONFLICT (identidad) DO NOTHING` y después `SELECT`.
   - Crea una sesión de dispositivo nueva (un contacto puede tener varios teléfonos).
   - Responde `201` (contacto nuevo) o `200` (contacto existente), title `Registro listo`, con `data: { participante: { id, name, identidad }, token }`.
   - Un contacto `desactivado` puede registrarse igual (el estado solo cuenta para los sorteos).
   - Límite: **20 registros por minuto por IP** (`express-rate-limit`, todos los intentos cuentan) → `429` `Demasiados intentos` / `Esperá un minuto y volvé a probar.`, con formato `ApiError`.
6. **`GET /api/participantes/me`**, con `X-Device-Token`: `200` con `data: { participante: { id, name, identidad } }` y actualiza `last_seen_at`. Sin header, con token desconocido o con el contacto borrado: `401`, title `Registro no encontrado`, message `Registrate para continuar.`.
7. **Middleware `requireParticipant`** exportado desde `src/modules/core/index.ts` (lo van a usar los módulos de Fotos): busca la sesión por el hash del token, deja `req.participante = { id, name, identidad }` (module augmentation de Express, sin `any`) o responde el mismo `401` del punto 6. Este sí consulta la base (el token no está firmado).
8. **Contrato** en `docs/api/contratos.md`, sección "Fase 4: registro del invitado": los dos endpoints con sus esquemas zod, ejemplos JSON completos de éxito (201 y 200) y de cada error (400 con sus `path`, 401, 429), el header `X-Device-Token`, cómo se normaliza la identidad y el comportamiento de `requireParticipant`. Publicalo **antes de implementar** y mandá `CONTRATO registro` a frontend.
9. **Pruebas** (vitest + supertest, contra la base de pruebas; usá identidades distintas por prueba):
   - Identidad: `0801199704643`, `0801-1997-04643` y ` 0801-1997-04643 ` se guardan igual; 12 o 14 dígitos, letras o guiones en otro lugar dan `400` con `path: ["identidad"]`. Nombre vacío o de 1 letra: `400`.
   - Registro nuevo: `201`, contacto con `origin = 'registro'` y `status = 'activo'`, token devuelto y **solo su hash en la base**.
   - Misma identidad con otro formato y otro nombre: `200`, el mismo `id`, el nombre original y un token nuevo; los dos tokens sirven.
   - Dos registros en paralelo con la misma identidad nueva: un solo contacto, ninguno da 500.
   - `me`: con token válido `200` y `last_seen_at` actualizado; sin header, con token inventado y con el contacto borrado: `401`.
   - `requireParticipant` con una ruta de prueba (`extraRouters`): `401` sin token, `200` con token.
   - Rate limit: el 21.º registro del minuto da `429` (app nueva o store reseteado).

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Ningún módulo importa de otro que no sea `core`.
- No guardes el token en claro ni lo escribas en los logs.
- No crees tablas de eventos, registros en eventos ni boletos (feature 2). No hagas la gestión de contactos del Admin (fase 5).
- No toques `compose.deploy.yaml` ni los workflows. No toques `docs/` salvo `docs/api/contratos.md` y el README.
- Sin dependencias nuevas.
- `pnpm typecheck`, `pnpm lint` y `pnpm test` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
