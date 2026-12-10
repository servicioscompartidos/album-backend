# Objetivo
El álbum en el backend: la lista de fotos visibles de un evento con cursor, el detalle de una foto con sus vecinas, el QR y la descarga de cada foto, y el **canal de tiempo real por SSE** (foto nueva, actualizada, oculta, visible y eliminada) con un registro de cambios que permite reconectar sin perder nada.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Fotos", "Funcionalidades > Fotos > 7", los "Criterios de aceptación de UX" 2 y 3 y "Decisiones pendientes": tiempo real por SSE) y `docs/prompts/equipo-fullstack.md`.
- Es la **fase 2 de 5** de la feature 3 "Fotos". En `dev` ya está la fase 1 (`src/modules/photos`): tabla `photos` (con `hidden_at` y el índice `(event_id, created_at desc, id desc)`), subida idempotente, `PATCH` de la descripción, imagen y miniatura por id, `DELETE` del Admin, `resolveEventEntry` y `getParticipantAuthors` de Core. El helper SSE es `src/shared/http/sse.ts` (lo usa la importación de participantes).
- **Reglas del módulo:** Fotos solo importa de `core/index.ts` y nunca lee tablas de Core (los autores salen de `getParticipantAuthors`, por lotes).
- **Decisiones (2026-12-10):** el detalle se recorre deslizando a la foto anterior y siguiente (en el orden del álbum); el autor se muestra en el detalle; quien subió la foto puede editar su descripción desde el detalle; las fotos ocultas solo las ve el Admin. **Ocultar y volver a mostrar desde el panel es la fase 3**, pero el canal ya tiene que soportar `foto-oculta` y `foto-visible` (las pruebas ponen `hidden_at` a mano y publican con la función del servicio).
- **El token del participante viaja en el header `X-Device-Token`**, que `EventSource` no puede mandar. El frontend va a leer el stream con `fetch` (que sí manda headers y `Last-Event-ID`). El backend no acepta el token por query string.

# Tareas
1. **Registro de cambios del álbum** (tabla `album_changes` en `src/modules/photos/schema.ts`, migración `drizzle/0007_album_changes.sql` con el tag del journal actualizado):
   - `id` (`bigserial`: es el id del evento SSE), `event_id` (FK `events`, `ON DELETE CASCADE`), `type` (enum `album_change_type`: `foto-nueva` | `foto-actualizada` | `foto-oculta` | `foto-visible` | `foto-eliminada`), `photo_id` (uuid, **sin FK**: la foto borrada ya no existe), `created_at`. Índice `(event_id, id)`.
   - **Una sola función del servicio publica un cambio:** inserta la fila **en la misma transacción** que el cambio de la foto y, después del commit, avisa a los suscriptores conectados de ese evento (pub/sub en memoria; hay una sola instancia del backend).
   - Publican: la subida (`foto-nueva`, solo la primera vez: el reintento idempotente no publica), el `PATCH` de la descripción (`foto-actualizada`) y el `DELETE` del Admin (`foto-eliminada`). Dejá lista la función para que la fase 3 publique `foto-oculta` y `foto-visible`.
   - **Retención:** se borran los cambios de más de 48 h (al arrancar y una vez por hora, sin bloquear).
2. **Payloads de los eventos SSE** (esquemas zod en `validators.ts`): `foto-nueva`, `foto-actualizada` y `foto-visible` traen `{ foto }` (el serializador de siempre, con `autor.nombre`); `foto-oculta` y `foto-eliminada` traen `{ id }`. Además, `total` (la cantidad de fotos visibles después del cambio) en todos. Un evento `reset` (sin datos útiles) le dice al cliente que vuelva a cargar el álbum desde cero.
3. **`GET /api/album/:slug/fotos`** (`requireParticipant` + en la lista): fotos **visibles** del evento, de la más reciente a la más vieja (`created_at desc, id desc`).
   - Query: `cursor` (opaco, base64url de `created_at` + `id`; inválido → `400` con `path: "cursor"`) y `limite` (1 a 60, default 30).
   - `200` `data: { fotos: Foto[], siguienteCursor: string | null, total: number, ultimoCambio: number }`. `total` es la cantidad de visibles; `ultimoCambio` es el `id` del último registro de cambios del evento (0 si no hay): **el cliente abre el SSE desde ahí**, así no hay hueco entre la lista y el canal.
   - El cursor es **estable**: las fotos nuevas que llegan arriba no duplican ni corren las páginas siguientes.
4. **`GET /api/album/:slug/eventos`** (SSE; `requireParticipant` + en la lista, con los mismos `401`/`403`/`404` en JSON **antes** de abrir el stream):
   - Lee `Last-Event-ID` (header) o, si no viene, el query `desde` (número). Si viene: primero manda, en orden, los cambios del evento con `id` mayor; si ese id ya no está en el registro (más viejo que la retención) o es mayor que el último, manda `reset`. Sin `Last-Event-ID` ni `desde`, solo los cambios nuevos.
   - **El `id:` de cada evento SSE es el `id` del registro de cambios** (no un contador del stream): extendé `openSse` para aceptar un id explícito sin romper la importación.
   - Sin carreras: suscribite al pub/sub **antes** de leer los cambios pendientes y descartá los repetidos por `id`, para no perder un cambio que llegue entre la lectura y la suscripción.
   - `retry: 3000` al abrir. El ping de siempre. Al desconectarse el cliente, se borra la suscripción (sin fugas: probalo).
5. **`GET /api/fotos/:fotoId`** (`requireParticipant`; la persona tiene que estar en la lista **del evento de la foto**): el detalle.
   - `200` `data: { foto, evento: { slug, name, eventDate }, anteriorId: string | null, siguienteId: string | null, esMia: boolean }`. `anteriorId` es la foto visible **más nueva** que esta y `siguienteId` la **más vieja** (el orden del álbum).
   - `404` `Foto no disponible` / `Esta foto ya no está disponible.` si no existe o está oculta; `403` `No estás en la lista` si la persona no está en la lista de ese evento; `401` como siempre.
6. **Descarga y QR:**
   - `GET /api/fotos/:fotoId/imagen?descargar=1`: igual que ahora pero con `Content-Disposition: attachment; filename="<slug>-<primeros 8 del id>.jpg"`.
   - `GET /api/fotos/:fotoId/qr?formato=svg|png` (público por id, como la imagen; oculta → `404`): QR de `PUBLIC_BASE_URL + '/f/' + id`, con las mismas opciones que el QR del evento (reutilizá esa función de Core, exportándola desde `core/index.ts`). `Content-Disposition: inline` (se muestra en la página).
7. **Contrato** en `docs/api/contratos.md`, sección "Feature 3, fase 2: álbum en tiempo real": los endpoints con sus esquemas y ejemplos, **cada evento SSE con su payload**, cómo se reconecta (`Last-Event-ID`, `desde`, `reset`), cómo se usa `ultimoCambio`, y que el stream se lee con el header `X-Device-Token`. Publicalo **antes de implementar** y mandá `CONTRATO album` a frontend.
8. **Pruebas** (vitest + supertest, base de pruebas, `UPLOADS_DIR` temporal):
   - Lista: orden, `limite`, cursor de punta a punta sin duplicados ni huecos **mientras se suben fotos nuevas entre página y página**, ocultas excluidas, `total`, `ultimoCambio`, cursor inválido `400`, `401`/`403`/`404`.
   - SSE (leé el stream con `fetch` o con un cliente HTTP en la prueba): recibe `foto-nueva` al subir (y no al reintentar el mismo `uploadId`), `foto-actualizada` al editar, `foto-eliminada` al borrar, `foto-oculta`/`foto-visible` publicados por el servicio; `Last-Event-ID` reenvía lo perdido en orden y sin repetir; un id viejo o futuro da `reset`; otro evento no recibe nada; la suscripción se borra al cortar; errores en JSON antes de abrir.
   - Detalle: vecinas correctas (primera, del medio, última, saltando ocultas), `esMia`, oculta `404`, de otro evento `403`.
   - Descarga con `Content-Disposition`; QR SVG y PNG; QR de una oculta `404`.
   - Retención: un cambio de más de 48 h se borra.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`, salvo los binarios y el stream SSE. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Fotos solo importa de `core/index.ts`.
- **No** aceptes el token del participante por query string ni por cookie: solo el header.
- Sin dependencias nuevas.
- No cambies la forma de las respuestas de la fase 1 (sí podés agregar campos si el contrato lo dice). No hagas la pantalla de moderación ni los endpoints de ocultar (fase 3).
- No toques `compose.deploy.yaml` ni los workflows. No toques `docs/` salvo `docs/api/contratos.md` y el README.
- **No hagas commits ni push.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
