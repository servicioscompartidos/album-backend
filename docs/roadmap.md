# Roadmap

Lista de features y fases del proyecto, con su estado. Se actualiza al cerrar cada fase (commit en `main` y deploy en verde).

- **Contexto y alcance:** `docs/project-context.md`. **Specs de cada fase:** `docs/prompts/feature-N-fase-M-*.md`, una para el backend y otra para el frontend. **Contratos de la API:** `docs/api/contratos.md`.
- Cada feature tiene como máximo 5 fases. Cada fase incluye backend y frontend, y la implementan dos agentes coordinados por contrato (`docs/prompts/equipo-fullstack.md`).
- Al terminar una feature, se documenta en `docs/features/<feature>.md` y se agrega a "Features implementadas" en el contexto.

**Estados:** ✅ en producción · 🔨 en curso · ⏳ pendiente · 💡 propuesta (las fases se definen al planificar la feature y pueden cambiar)

## Feature 1: Base del proyecto y Core 🔨

| Fase | Qué incluye | Specs | Estado |
|---|---|---|---|
| 1. Esqueleto | Backend Express + Drizzle + PostgreSQL, `ApiResponse`/`ApiError`, health. Frontend React + Vite + TanStack, tema UNO, rutas con "Próximamente", pantalla `/estado`. | `feature-1-fase-1-esqueleto*.md` | ✅ 2026-12-07 |
| 2. Despliegue | Docker, Portainer (stacks `album-backend-prod` y `album-frontend-prod`), CI/CD en GitHub Actions con runner propio, solo producción, migrator en cada deploy. | `feature-1-fase-2-despliegue.md`, `docs/despliegue.md` | ✅ 2026-12-08 |
| 3. Login del Admin | Tabla de admins y admin inicial, argon2id, sesión en cookie firmada de 12 h, límite de 5 intentos fallidos por minuto, `requireAdmin`. Frontend migrado a la arquitectura del kit (`docs/frontend-arquitectura.md`), `/admin/login`, guard de `/admin` y `/sorteo`, modal "Sesión expirada". | `feature-1-fase-3-auth*.md` | ✅ 2026-12-08 |
| 4. Registro del invitado | Tablas `contacts` (nombre + identidad única) y `device_sessions`, `POST /api/participantes/registro`, `GET /api/participantes/me`, `requireParticipant`. `/` con el formulario (y el listado con registro), guard de las páginas del evento. Diseño nuevo: foto de la estación, nubes WebGL, tarjeta de vidrio. | `feature-1-fase-4-registro*.md` | ✅ 2026-12-08 |
| 5. Contactos del Admin | Pantalla `/admin/contactos`: lista con resumen, búsqueda y filtros, alta, edición, desactivar y reactivar, eliminar (si no ganó un premio) e importación de Excel o CSV en segundo plano, con el avance por SSE. | `feature-1-fase-5-contactos*.md` | ⏳ |

## Feature 2: Fotos 💡

Depende de la feature 1. Antes de la fase de subida hay que definir el acceso y HTTPS (ver "Decisiones pendientes").

| Fase | Qué incluye | Estado |
|---|---|---|
| 1. Eventos | Crear y editar eventos (Admin, `/admin/eventos`), slug y QR del evento. Entrada `/e/$slug`: asigna el boleto la primera vez y lo muestra. Listado de álbumes en `/` con los eventos reales. | 💡 |
| 2. Subida de fotos | `/e/$slug/subir`: subida en segundo plano con reintentos, subidas idempotentes (ID por archivo), límites de tamaño y formato, descripción opcional. | 💡 |
| 3. Álbum en tiempo real | `/e/$slug/album` con infinite scroll (cursor), canal de tiempo real (SSE), píldora de fotos nuevas, reconexión. Detalle `/f/$photoId` con su QR y descarga de a una. | 💡 |
| 4. Moderación y ZIP | `/admin/eventos/$id/fotos`: ocultar, volver a mostrar y eliminar fotos (se reflejan al instante en todos los teléfonos). Descarga del álbum en ZIP. | 💡 |
| 5. Presentación | `/e/$slug/presentacion`: slideshow de las fotos visibles, que se actualiza en vivo. | 💡 |

## Feature 3: Rifas 💡

Depende solo de la feature 1 (de los contactos), no de Fotos.

| Fase | Qué incluye | Estado |
|---|---|---|
| 1. Rifas e inventario | Crear rifas (`/admin/rifas`) y su inventario de premios (nombre, foto, cantidad, orden). | 💡 |
| 2. Participantes | Armar la lista de participantes de la rifa desde los contactos (todos, una selección o los registrados en un evento), con número de participante. | 💡 |
| 3. Bloques | `/admin/rifas/$id/bloques`: agrupar los lugares en bloques y ordenarlos. | 💡 |
| 4. Sorteo | Sorteo transaccional de un bloque completo (nadie gana dos veces, ningún bloque se sortea dos veces) y pantalla `/sorteo/$rifaId` para proyectar, con la animación de la tómbola. | 💡 |
| 5. Resultados | Ganadores por bloque con premio y hora, inventario sin sortear. | 💡 |

## Pendientes sueltos

- **GitHub (lo hace el usuario):** activar la protección de la rama `main`; borrar los secretos viejos `HEALTH_URL` (en los dos repos) y `WEBHOOK_URL_FRONTEND`, y el environment `prod` del frontend.
- **Prueba de 50 fotos con infinite scroll:** va con la fase 3 de Fotos.
- **Avisos del CI (no frenan nada):** acciones de GitHub que todavía usan Node 20 y `FROM --platform` fijo en el `Dockerfile` del backend.
- **Decisiones pendientes:** las de `docs/project-context.md`, sobre todo acceso y HTTPS (antes de la subida de fotos) y la tecnología del tiempo real.
