# Objetivo
Moderación de fotos en el backend: la lista de fotos de un evento para el Admin (visibles y ocultas), ocultar y volver a mostrar (con su evento de tiempo real), el canal SSE del Admin, el acceso del Admin a las imágenes ocultas y la descarga del álbum en ZIP.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Fotos", "Funcionalidades > Fotos > 9 y 10") y `docs/prompts/equipo-fullstack.md`.
- Es la **fase 3 de 5** de la feature 3 "Fotos". En `dev` (y en producción) ya están las fases 1 y 2 (`src/modules/photos`): `photos` con `hidden_at`, la subida, el álbum con cursor, el registro de cambios `album_changes` con `applyAndPublish` / `publishAlbumChange` (que ya contemplan `foto-oculta` y `foto-visible`), el SSE del participante, el detalle, la descarga, el QR y el `DELETE /api/fotos/:id` del Admin (que ya publica `foto-eliminada`).
- **Reglas del módulo:** Fotos solo importa de `core/index.ts` y nunca lee tablas de Core. Los autores salen de Core por lotes.
- **Decisiones (2026-12-10):** ocultar no pide motivo y se puede deshacer; eliminar es definitivo (fila y archivos). Las fotos ocultas **solo las ve el Admin** (ni su autor). El ZIP lleva **solo las visibles**.

# Tareas
1. **Autor para el Admin:** Core expone (por lotes, desde `core/index.ts`) el nombre y el **boleto** de cada participante, para mostrar `Ana Torres · #047`. Reutilizá o extendé `getParticipantAuthors` sin romper lo que usa el participante (que no recibe el boleto de otros).
2. **`GET /api/eventos/:eventoId/fotos`** (`requireAdmin`): las fotos del evento, de la más reciente a la más vieja, con cursor (el mismo formato que el álbum).
   - Query: `estado` (`todas` | `visibles` | `ocultas`, default `todas`), `cursor`, `limite` (1 a 100, default 50).
   - `200` `data: { fotos: FotoAdmin[], siguienteCursor, resumen: { total, visibles, ocultas }, ultimoCambio }`. `FotoAdmin` = la foto de siempre más `oculta: boolean`, `ocultaEn: string | null` y `autor: { nombre, boleto }`.
   - `404` `Evento no encontrado` si el evento no existe (el de `/api/eventos/:id`).
3. **`PUT /api/fotos/:fotoId/visibilidad`** (`requireAdmin`), body `{ oculta: boolean }`:
   - Ocultar pone `hidden_at` y publica `foto-oculta`; mostrar lo quita y publica `foto-visible` (con `applyAndPublish`, en la misma transacción). Repetir el mismo estado no publica nada y responde igual (idempotente).
   - `200` `Foto oculta` / `Foto visible`, `data: { foto: FotoAdmin }`. `404` si no existe.
4. **Imágenes ocultas para el Admin:** `imagen`, `miniatura` y `qr` de una foto oculta siguen dando `404` al público, pero **con la cookie del Admin** responden `200` (para la pantalla de moderación). La respuesta con la cookie lleva `Cache-Control: private, no-store`.
5. **`GET /api/eventos/:eventoId/fotos/eventos`** (SSE, `requireAdmin` con la cookie: el Admin usa `EventSource`): los mismos cambios del evento que el canal del participante, pero con **`FotoAdmin`** en los payloads (así la pantalla ve llegar las fotos nuevas y los cambios hechos desde otra pestaña), con `Last-Event-ID`, `reset` y `retry` iguales. Reutilizá el pub/sub y el registro; solo cambia el serializador.
6. **`GET /api/eventos/:eventoId/fotos/zip`** (`requireAdmin`):
   - Un ZIP **en streaming** (dependencia nueva **`archiver`** y `@types/archiver`, la prevista en el contexto) con las fotos **visibles** en el momento de pedirlo, de la más vieja a la más nueva, **sin recomprimir** (`store`: ya son JPEG).
   - Nombre de cada archivo: `NNNN-<boleto con 3 dígitos>-<primeros 8 del id>.jpg` (`0001-047-5d0c3a58.jpg`), para que ordenen bien. Más un `fotos.csv` (UTF-8 con BOM, para Excel) con `archivo, autor, boleto, descripcion, subida`.
   - `Content-Type: application/zip`, `Content-Disposition: attachment; filename="<slug>-fotos.zip"`. Sin fotos visibles: `409` `No hay fotos para descargar` / `El álbum todavía no tiene fotos visibles.` (JSON, antes de empezar).
   - Si un archivo falta en disco, se saltea y se anota en el CSV (`falta el archivo`); no corta el ZIP. Si el cliente corta la descarga, se aborta el `archiver` y se liberan los archivos abiertos.
7. **Contrato** en `docs/api/contratos.md`, sección "Feature 3, fase 3: moderación y ZIP": cada endpoint con esquemas y ejemplos, los eventos SSE del Admin y sus payloads, el acceso del Admin a las ocultas y el formato del ZIP. Publicalo **antes de implementar** y mandá `CONTRATO moderacion` a frontend.
8. **Pruebas** (base de pruebas, `UPLOADS_DIR` temporal):
   - Lista: cada `estado`, el `resumen`, el autor con boleto, cursor, `404`, `401`.
   - Visibilidad: ocultar publica `foto-oculta` en el canal del participante y en el del Admin; mostrar publica `foto-visible`; repetir no publica; la oculta desaparece del álbum, del detalle (`404`), de las vecinas y del `total` del participante; el participante (también el autor) recibe `404` en `imagen`/`miniatura`/`qr` y el Admin `200`.
   - SSE del Admin: payloads con `FotoAdmin`, `Last-Event-ID`, `401` sin cookie.
   - ZIP: abrí el ZIP en la prueba (con `yauzl` o lo que ya traiga `archiver` como dev; si necesitás una dependencia de desarrollo para leerlo, que sea solo dev) y comprobá nombres, orden, que no estén las ocultas, el CSV y el `409` sin fotos; un archivo faltante no corta el ZIP.
   - `DELETE` (ya existe): sigue publicando `foto-eliminada` también en el canal del Admin.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`, salvo los binarios, el ZIP y los streams. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Fotos solo importa de `core/index.ts`.
- Dependencias nuevas: `archiver` y `@types/archiver` (y, si hace falta, una solo de desarrollo para leer el ZIP en las pruebas).
- No cambies las respuestas del participante (salvo que una oculta ya no aparece). No hagas la presentación (fase 4) ni HTTPS (fase 5).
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
