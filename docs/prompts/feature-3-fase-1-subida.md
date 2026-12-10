# Objetivo
Subida de fotos en el backend: la tabla `photos` (módulo `photos`), el endpoint de subida idempotente (una foto por request), que vuelve a codificar la imagen sin metadatos y genera su miniatura, la edición de la descripción por su autor, la entrega de la imagen y la miniatura, y el borrado del Admin.

# Contexto
- Leé `docs/project-context.md` ("Arquitectura por módulos", "Dominio > Fotos > Foto", "Funcionalidades > Fotos > 8" y "Decisiones pendientes", con las decididas para la feature 3) y `docs/prompts/equipo-fullstack.md` (el protocolo con frontend).
- Es la **fase 1 de 5** de la feature 3 "Fotos". En `dev` ya están: eventos, participantes del evento (la lista decide quién entra) y la entrada por QR (`GET /api/participantes/me/eventos/:slug`, con `403 No estás en la lista` / `404 Evento no disponible`). Seguí los mismos patrones: `ApiResponse`/`ApiError`, `validate`, repository/service/routes, traducción de `23505`/`23503`, rate limit con `express-rate-limit`.
- **Reglas del módulo:** todo lo nuevo va en `src/modules/photos` (hoy vacío). Fotos **solo importa de Core** y a través de `src/modules/core/index.ts`: si necesitás algo de Core (resolver el participante de un evento por slug, las tablas para las FK), exportalo desde ahí. Core no importa nada de Fotos.
- **Decisiones (2026-12-10):** el navegador ya achica las fotos (lado mayor de 2560 px, JPEG) antes de subirlas; el servidor igual las vuelve a codificar (orientación EXIF aplicada, **sin metadatos**: nada de GPS) y genera la miniatura. Solo fotos: JPEG, PNG y WebP. Tope del servidor: **15 MB** por archivo. Cada archivo trae un **ID de subida** (UUID) que hace idempotente el reintento. Puede subir cualquiera de la lista del evento (presente o no), en cualquier momento. El autor se va a mostrar en el detalle (fase 2): la respuesta ya trae su nombre.
- Las fases siguientes hacen el álbum con cursor y SSE (2), la moderación y el ZIP (3), la presentación (4) y HTTPS (5). El borrado del Admin entra **ya** porque las pruebas e2e lo necesitan para limpiar (las fotos impiden borrar el evento).

# Tareas
1. **Tabla `photos`** en `src/modules/photos/schema.ts` (migración con `pnpm db:generate`, renombrala a `drizzle/0006_photos.sql` y actualizá el tag del journal, como en `0005`):
   - `id` (uuid), `event_id` (FK `events`, `ON DELETE RESTRICT`), `event_participant_id` (FK `event_participants`, `ON DELETE RESTRICT`), `upload_id` (uuid, **único**), `description` (texto, nullable), `width` e `height` (enteros), `image_path` y `thumb_path` (texto, relativos a `UPLOADS_DIR`), `size_bytes` (entero), `hidden_at` (timestamptz, nullable: lo usa la fase 3), `created_at`, `updated_at`.
   - Índice `(event_id, created_at desc, id desc)` para el cursor de la fase 2.
2. **Core:**
   - Exportá desde `core/index.ts` una función del servicio que, con el slug y el id de la persona, devuelva el evento y el participante (`{ eventId, participanteId, ... }`), o el mismo `404 Evento no disponible` / `403 No estás en la lista` de la fase 3 (reutilizá esa lógica, no la copies).
   - "Quitar de la lista" a alguien con fotos choca con la FK (`23503`): cambiá el mensaje del `409` a `No se puede quitar de la lista` / `Tiene fotos o ganó un premio en este evento.`. Actualizá el contrato y su prueba.
3. **Validación** (`src/modules/photos/validators.ts`):
   - `uploadId`: uuid. Mensaje `El ID de subida no es válido.`.
   - `descripcion`: opcional, `trim`, máx. 300; vacía se guarda `null`. Mensaje `La descripción admite hasta 300 caracteres.`.
   - **Foto en las respuestas** (un solo serializador): `{ id, descripcion, ancho, alto, autor: { nombre }, createdAt, urls: { imagen, miniatura } }`. `autor.nombre` es el nombre de la persona (nunca su identidad). Las `urls` son rutas relativas: `/api/fotos/<id>/imagen` y `/api/fotos/<id>/miniatura`.
4. **`GET /api/album/config`** (público): `200` `data: { maxFotosPorSubida: env.MAX_PHOTOS_PER_UPLOAD, maxMbPorFoto: 15, formatos: ['image/jpeg', 'image/png', 'image/webp'] }`. El frontend lo usa para el contador y los avisos.
5. **`POST /api/album/:slug/fotos`** (`requireParticipant` + estar en la lista del evento): `multipart/form-data` con `foto` (el archivo), `uploadId` y `descripcion` (opcional).
   - **`multer` en memoria** (dependencias nuevas: `multer`, `@types/multer`), con `fileSize` de 15 MB, un solo archivo y límites para los campos. Sus errores salen como `ApiError`: archivo grande `413` `Foto muy pesada` / `La foto supera los 15 MB.`; sin archivo `400` con `path: "foto"`.
   - **El formato se detecta por el contenido**, no por la extensión ni el `Content-Type`: con `sharp` (dependencia nueva). Si no es JPEG, PNG ni WebP, o no se puede leer: `415` `Formato no soportado` / `Solo se pueden subir fotos JPEG, PNG o WebP.`. Poné `limitInputPixels` (por ejemplo 60 MP) para que una imagen gigante no tumbe el servidor.
   - **Procesamiento:** `rotate()` (aplica la orientación EXIF), imagen con el lado mayor de **2560 px** como máximo (sin agrandar), JPEG calidad 85, **sin metadatos**; miniatura con el lado mayor de **640 px**, JPEG calidad 75. Si la imagen tiene transparencia (PNG/WebP), fondo blanco.
   - **Disco:** `UPLOADS_DIR/fotos/<eventId>/<photoId>.jpg` y `<photoId>-mini.jpg`. Escribí a un archivo temporal y renombrá (nunca un archivo a medias). Si falla el insert, borrá los archivos.
   - **Idempotencia:** `upload_id` único. Si ya existe una foto con ese `uploadId` **del mismo participante y del mismo evento**, `200` con esa foto (sin procesar ni guardar otra). Si existe de **otro** participante o evento: `409` `ID de subida repetido` / `Generá un ID nuevo para esta foto.`. Sin carreras: dos requests simultáneos con el mismo `uploadId` dan una sola foto (la restricción única decide; el perdedor borra sus archivos y devuelve la existente). Nunca un `500`.
   - **Éxito:** `201` `Foto compartida` / `Tu foto ya está en el álbum.`, `data: { foto }`; el reintento, `200` con el mismo `data`.
   - **Rate limit** por teléfono (por el hash del token, no por IP: en un evento todos comparten el wifi): 60 subidas por minuto. `429` `Demasiadas fotos` / `Esperá un minuto y volvé a probar.`.
   - `401`, `403`, `404` como en la fase 3.
6. **`PATCH /api/album/:slug/fotos/:fotoId`** (`requireParticipant` + en la lista): body `{ descripcion }` (string o `null`). Solo el **autor**: si no, `403` `No es tu foto` / `Solo quien subió la foto puede cambiar la descripción.`. Foto que no existe en ese evento: `404` `Foto no encontrada` / `Puede que la hayan eliminado.`. `200` `Descripción guardada`, `data: { foto }`.
7. **`GET /api/fotos/:fotoId/imagen`** y **`GET /api/fotos/:fotoId/miniatura`**: **públicos por id** (un `<img>` no manda el `X-Device-Token`; el id es un UUID imposible de adivinar). `image/jpeg` con `Cache-Control: private, max-age=3600` y `X-Content-Type-Options: nosniff`. Una foto con `hidden_at` responde `404` (lo usa la fase 3). Errores en JSON (`ApiError`): `404` `Foto no encontrada`. Es la única respuesta que no es `ApiResponse`, como el QR.
8. **`DELETE /api/fotos/:fotoId`** (`requireAdmin`): borra la fila y los dos archivos (si un archivo ya no está, no es error). `200` `Foto eliminada`. `404` si no existe. La fase 3 le agrega el evento de tiempo real y la pantalla.
9. **Contrato** en `docs/api/contratos.md`, sección "Feature 3, fase 1: subida de fotos": cada endpoint con sus esquemas zod, los campos del multipart, ejemplos JSON completos de éxito y de cada error, la idempotencia, el procesamiento, la excepción de las imágenes (binario) y el cambio del mensaje de "Quitar de la lista". Publicalo **antes de implementar** y mandá `CONTRATO subida` a frontend.
10. **Docker:** `sharp` trae binarios precompilados por plataforma. Verificá que la imagen del `Dockerfile` se construye y que `sharp` carga dentro del contenedor (`docker build` y un `docker run --rm <imagen> node -e "require('sharp')"` o equivalente en ESM). No toques `compose.deploy.yaml` (el volumen `uploads` y `UPLOADS_DIR` ya están).
11. **Pruebas** (vitest + supertest, contra la base de pruebas y un `UPLOADS_DIR` temporal; las imágenes de prueba se generan con `sharp` en la prueba):
    - Subida `201` con la foto, los dos archivos en disco, la imagen con el lado mayor ≤ 2560 y la miniatura ≤ 640, **sin EXIF** (subí una con GPS y orientación: sale sin metadatos y girada), PNG con transparencia a JPEG.
    - Idempotencia: el mismo `uploadId` dos veces da `200` y una sola fila y un solo par de archivos; dos en paralelo, una sola foto; el `uploadId` de otro participante, `409`.
    - Errores: sin archivo `400`; `uploadId` inválido `400`; descripción larga `400`; 16 MB `413`; un `.txt` renombrado a `.jpg` y un GIF `415`; fuera de la lista `403`; slug inexistente `404`; sin token `401`; el rate limit `429`.
    - `PATCH`: el autor `200`; otro participante de la lista `403`; foto de otro evento `404`.
    - Imagen y miniatura: `200` con `image/jpeg` y los headers; oculta (poné `hidden_at` en la prueba) `404`; inexistente `404`.
    - `DELETE`: el Admin `200` y los archivos borrados; sin sesión `401`. Quitar de la lista a alguien con fotos: `409` con el mensaje nuevo; borrar un evento con fotos: el `409` de siempre.
    - `GET /api/album/config`.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`, salvo los binarios de las imágenes. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts` (usá `env.UPLOADS_DIR` y `env.MAX_PHOTOS_PER_UPLOAD`). Fotos solo importa de `core/index.ts`.
- Dependencias nuevas: solo `multer`, `@types/multer` y `sharp`.
- No subas el límite de `express.json` (la foto va por multipart). No sirvas `UPLOADS_DIR` como carpeta estática: solo por los endpoints de la tarea 7.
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
