# Roadmap

Lista de features y fases del proyecto, con su estado. Se actualiza al cerrar cada fase (commit en `main` y deploy en verde).

- **Contexto y alcance:** `docs/project-context.md`. **Specs de cada fase:** `docs/prompts/feature-N-fase-M-*.md`, una para el backend y otra para el frontend. **Contratos de la API:** `docs/api/contratos.md`.
- Cada feature tiene como máximo 5 fases. Cada fase incluye backend y frontend, y la implementan dos agentes coordinados por contrato (`docs/prompts/equipo-fullstack.md`).
- Al terminar una feature, se documenta en `docs/features/<feature>.md` y se agrega a "Features implementadas" en el contexto.

**Estados:** ✅ en producción · 🔨 en curso · ⏳ pendiente · 💡 propuesta (las fases se definen al planificar la feature y pueden cambiar)

## Feature 1: Base del proyecto y Core ✅

| Fase | Qué incluye | Specs | Estado |
|---|---|---|---|
| 1. Esqueleto | Backend Express + Drizzle + PostgreSQL, `ApiResponse`/`ApiError`, health. Frontend React + Vite + TanStack, tema UNO, rutas con "Próximamente", pantalla `/estado`. | `feature-1-fase-1-esqueleto*.md` | ✅ 2026-12-07 |
| 2. Despliegue | Docker, Portainer (stacks `album-backend-prod` y `album-frontend-prod`), CI/CD en GitHub Actions con runner propio, solo producción, migrator en cada deploy. | `feature-1-fase-2-despliegue.md`, `docs/despliegue.md` | ✅ 2026-12-08 |
| 3. Login del Admin | Tabla de admins y admin inicial, argon2id, sesión en cookie firmada de 12 h, límite de 5 intentos fallidos por minuto, `requireAdmin`. Frontend migrado a la arquitectura del kit (`docs/frontend-arquitectura.md`), `/admin/login`, guard de `/admin` y `/sorteo`, modal "Sesión expirada". | `feature-1-fase-3-auth*.md` | ✅ 2026-12-08 |
| 4. Registro del invitado | Tablas `contacts` (nombre + identidad única) y `device_sessions`, `POST /api/participantes/registro`, `GET /api/participantes/me`, `requireParticipant`. `/` con el formulario (y el listado con registro), guard de las páginas del evento. Diseño nuevo: foto de la estación, nubes WebGL, tarjeta de vidrio. | `feature-1-fase-4-registro*.md` | ✅ 2026-12-08 |
| 5. Contactos del Admin | Gestión de contactos (lista, alta, edición, desactivar, eliminar) e importación de Excel o CSV en segundo plano con el avance por SSE. Queda como base: la feature 2 la convierte en participantes por evento. | `feature-1-fase-5-contactos*.md` | ✅ 2026-12-09 |

## Feature 2: Eventos y participantes ✅

Cambio de modelo (2026-12-09): el centro es el evento y su lista de participantes (lista de asistencia). Las rifas son de un evento y sortean entre los presentes. Ver "Dominio" en `docs/project-context.md`.

| Fase | Qué incluye | Specs | Estado |
|---|---|---|---|
| 1. Marca del panel y eventos | Sidebar en azul UNO con el amarillo para el ítem activo, logo oficial y revisión de la paleta del panel. "Contactos" pasa a "Participantes" (`/admin/participantes`), con un switch Activo/Desactivado por fila. Eventos (`/admin/eventos`) en una cuadrícula de tarjetas: crear, editar (lápiz), eliminar, copiar el enlace y QR en PNG o SVG. URL pública `/evento/<slug>`. | `feature-2-fase-1-eventos*.md` | ✅ 2026-12-09 |
| 2. Participantes del evento | `/admin/participantes` por evento: selector de evento, resumen "X de Y llegaron", alta (modal) e importación por SSE por evento, pasar lista (Marcar presente / Deshacer), excluir del sorteo con motivo, editar a la persona y quitar de la lista. Boleto consecutivo por evento que no se reutiliza. Tabla `event_participants` (migración `0005`); las personas pierden el estado global y se retira `/api/contactos`. En Eventos, "Ver participantes". Incluye el pulido de Eventos y Participantes (skill unslop) y los toasts abajo a la derecha. | `feature-2-fase-2-participantes*.md` | ✅ 2026-12-09 |
| 3. Entrada por QR | `/evento/$slug`: sin registro, el formulario y de vuelta. **La lista del evento decide quién entra** (fuera de la lista, un aviso con "Cambiar de persona"); entrar no marca presente (eso lo hace solo el Admin, para el sorteo). Cabecera del evento con el chip `Boleto #012` y página del boleto. Listado de `/` con los eventos de la persona. Textos de la API: "dirección" → "enlace". | `feature-2-fase-3-entrada-qr*.md` | ✅ 2026-12-10 |

## Feature 3: Fotos 🔨

Depende de la feature 2 (la lista del evento decide quién ve y sube). Decisiones (2026-12-10): se entra también con datos móviles (dominio y HTTPS de TI), el navegador achica las fotos y el servidor genera miniaturas, solo fotos, el autor se ve en el detalle, tiempo real por SSE y la presentación la abren el Admin y los participantes. Ver "Decisiones pendientes" en `docs/project-context.md`.

| Fase | Qué incluye | Specs | Estado |
|---|---|---|---|
| 1. Subida de fotos | `/evento/$slug/subir`: el navegador achica cada foto y la sube en su propio request, con progreso, reintentos solos y un ID por archivo (sin duplicados). El servidor la vuelve a codificar sin metadatos y genera la miniatura. Descripción opcional (la edita quien subió la foto), hasta `MAX_PHOTOS_PER_UPLOAD` por vez, la cola sigue al navegar. Tabla `photos`. | `feature-3-fase-1-subida*.md` | ✅ 2026-12-10 |
| 2. Álbum en tiempo real | `/evento/$slug/album` con infinite scroll (cursor), SSE con "En vivo", píldora de fotos nuevas y reconexión con `Last-Event-ID`. Detalle `/f/$photoId` que se desliza a la anterior y la siguiente, con "Subida por …", su QR, la descarga y la edición de la descripción por su autor. Registro de cambios para reconectar; el SSE se lee con `fetch` (lleva el `X-Device-Token`). Prueba de 50 fotos. | `feature-3-fase-2-album*.md` | ✅ 2026-12-10 |
| 3. Moderación y ZIP | `/admin/eventos/$id/fotos`: ocultar, volver a mostrar y eliminar fotos (se reflejan al instante en todos los teléfonos). Canal en vivo del Admin. Descarga del álbum en ZIP (solo visibles, con `fotos.csv`). | `feature-3-fase-3-moderacion*.md` | ✅ 2026-12-11 |
| 4. Presentación | Slideshow a pantalla completa de las fotos visibles (de la más vieja a la más nueva, en bucle, 7 s por foto), con descripción y autor. Las nuevas se muestran enseguida y las ocultas o eliminadas salen al instante (SSE existentes). La abre el Admin desde el panel en una pestaña nueva (`/admin/presentacion/<id>`, sin registrar la computadora) y los participantes desde el álbum. Teclado y control de presentaciones. | `feature-3-fase-4-presentacion*.md` | 🔨 en `dev` 2026-12-11 (e2e escrito, sin correr) |
| 5. Publicación con HTTPS | La app detrás del proxy de TI en `https://momentos-que-nos-unen.uno-ca.com`: el nginx del frontend acepta `X-Forwarded-For`/`X-Forwarded-Proto` solo del proxy (`TRUSTED_PROXY_CIDR`) y le pasa al backend la IP real y `https` (cookie `Secure`, límites por teléfono), HSTS solo en HTTPS, log con la IP del proxy. Límite de registros configurable (`REGISTRO_MAX_POR_MINUTO`). Apagado ordenado (cierra SSE y ZIP en curso). | `feature-3-fase-5-https*.md` | 🔨 en `dev` 2026-12-11 (falta configurar Portainer y la IP del proxy de TI) |

## Feature 4: Rifas por evento 💡

Depende de la feature 2 (eventos y participantes), no de Fotos.

| Fase | Qué incluye | Estado |
|---|---|---|
| 1. Rifas e inventario | Crear rifas dentro de un evento (`/admin/rifas`) y su inventario de premios (nombre, foto, cantidad, orden). | 💡 |
| 2. Bloques | `/admin/rifas/$id/bloques`: agrupar los lugares en bloques y ordenarlos. Cantidad de elegibles del evento. | 💡 |
| 3. Sorteo | Sorteo transaccional de un bloque completo entre los presentes del evento (nadie gana dos veces en el evento, ningún bloque se sortea dos veces) y pantalla `/sorteo/$rifaId` con la tómbola (bolas con el número de boleto). | 💡 |
| 4. Resultados y ganadores | Ganadores por bloque con premio y hora, inventario sin sortear, y ganadores en Participantes (filtro y vista por evento). | 💡 |

## Pendientes sueltos

- **GitHub (lo hace el usuario):** activar la protección de la rama `main`; borrar los secretos viejos `HEALTH_URL` (en los dos repos) y `WEBHOOK_URL_FRONTEND`, y el environment `prod` del frontend.
- **Avisos del CI (no frenan nada):** acciones de GitHub que todavía usan Node 20 y `FROM --platform` fijo en el `Dockerfile` del backend.
- **Decisiones pendientes:** las de `docs/project-context.md` (nombre distinto para una identidad existente y las de Rifas).
- **TI:** dominio y proxy con certificado para publicar el sitio en internet (lo necesita la feature 3, fase 5).
- **Toasts en el celular del Admin:** en 390 px los toasts apilados tapan los controles de la lista (el switch de exclusión) al pasar lista. El e2e de Participantes los vuelve transparentes a los clics; falta resolverlo en la pantalla (menos toasts o más arriba en móvil).
- **Cierre de la feature 2:** documentarla en `docs/features/eventos-participantes.md` y agregarla a "Features implementadas" del contexto.
- **Detalles de Participantes (chicos):** el nombre y la fecha del evento se repiten en el selector y en el eyebrow; "Anterior" y "Siguiente" se ven con una sola página.
- **Personas de prueba del registro:** los e2e del registro no pueden borrar las personas que crean (no hay endpoint desde que se retiró `/api/contactos`); quedan en la base local.
- **Admin de producción:** cambiar la contraseña del admin existente (las variables `ADMIN_INITIAL_*` solo crean el primero). Falta elegir cómo.
