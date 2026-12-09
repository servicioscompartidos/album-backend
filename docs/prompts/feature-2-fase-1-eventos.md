# Objetivo
Eventos en el backend: la tabla de eventos en Core, el CRUD del Admin (`/api/eventos`), el slug con la URL pública y el QR del evento para descargar.

# Contexto
- Leé `docs/project-context.md` (sobre todo "Arquitectura por módulos", "Dominio > Core > Evento" y "Participante del evento") y `docs/prompts/equipo-fullstack.md` (el protocolo con frontend).
- **Cambio de modelo (2026-12-09):** el centro del sistema es el evento y su lista de participantes. Por eso **los eventos viven en Core** (no en `photos`): los usan Fotos y Rifas, y un módulo solo importa de Core.
- Es la **fase 1 de 3** de la feature 2 "Eventos y participantes". La feature 1 está completa en `dev`: login del Admin (`requireAdmin`), personas (`contacts`), registro del participante, gestión de contactos con importación por SSE (fase 5). Seguí los mismos patrones (`ApiResponse`/`ApiError`, `validate`, repository/service/routes en `src/modules/core`, traducción de `23505`/`23503`).
- Fase 2 agrega los participantes del evento (tabla que referencia `events`) y fase 3 la entrada por QR (`/evento/$slug`). Esta fase **no** crea participantes ni rutas públicas.

# Tareas
1. **Tabla `events`** en `src/modules/core/schema.ts` (migración con `pnpm db:generate`, `drizzle/0004_*.sql`):
   - `id` (uuid), `name` (texto), `description` (texto, nullable), `event_date` (`date`, sin hora), `slug` (texto, **único**), `created_at`, `updated_at`.
2. **Validación** (`validators.ts`):
   - `name`: `trim`, entre 3 y 120 caracteres. Mensaje `Escribí el nombre del evento (3 a 120 caracteres).`.
   - `description`: opcional, `trim`, máx. 500; vacío se guarda como `null`.
   - `eventDate`: `YYYY-MM-DD` válido. Mensaje `Elegí la fecha del evento.`.
   - `slug`: opcional al crear. Minúsculas, dígitos y guiones, sin guion al principio ni al final ni dos seguidos, entre 3 y 60. Mensaje `Usá solo minúsculas, números y guiones (3 a 60).`. Palabras reservadas que no pueden ser slug: `admin`, `api`, `nuevo`.
3. **Slug automático:** si no viene, se genera del nombre: minúsculas, sin tildes (`normalize('NFD')`), `ñ` → `n`, todo lo que no sea `[a-z0-9]` → guion, guiones colapsados y recortado a 60. Si ya existe, se prueba `-2`, `-3`… Si el Admin manda un slug que ya existe: `409` `Slug repetido` / `Ya hay un evento con esa dirección. Elegí otra.`, `data: { path: ['slug'] }`. Sin carreras: restricción única y reintento (nunca un 500).
4. **Evento en las respuestas** (un solo serializador): `{ id, name, description, eventDate, slug, url, createdAt, updatedAt }`, con `url = PUBLIC_BASE_URL + '/evento/' + slug` (sin doble barra).
5. **Endpoints del Admin** (todos con `requireAdmin`):
   - `GET /api/eventos`: todos, del más reciente al más viejo (`event_date` desc, después `created_at` desc). `data: { eventos: Evento[] }`. Sin paginación (son pocos).
   - `POST /api/eventos`, body `{ name, description?, eventDate, slug? }` → `201` `Evento creado`.
   - `GET /api/eventos/:id` → `200`, o `404` `Evento no encontrado` / `Puede que lo hayan eliminado. Actualizá la lista.`.
   - `PATCH /api/eventos/:id`, body con al menos un campo → `200` `Evento actualizado`. **Cambiar el slug cambia la URL:** respondé con `warnings: ['La dirección del evento cambió: los QR impresos antes dejan de funcionar.']` cuando cambia.
   - `DELETE /api/eventos/:id` → `200` `Evento eliminado`. Si una FK lo impide (`23503`, cuando existan participantes, fotos o rifas): `409` `No se puede eliminar` / `El evento ya tiene participantes, fotos o rifas.`. Traducción genérica, sin depender de tablas que todavía no existen.
6. **QR del evento:** `GET /api/eventos/:id/qr?formato=png|svg` (default `png`), con `requireAdmin`. Dependencia nueva **`qrcode`** (la prevista en el contexto) y `@types/qrcode`.
   - Codifica la `url` del evento. PNG de 1024 px, margen 2, corrección de errores `M`, colores negro sobre blanco (los lectores de QR los leen mejor que los de marca).
   - Es la **única respuesta que no es `ApiResponse`**: `Content-Type` `image/png` o `image/svg+xml`, `Content-Disposition: attachment; filename="qr-<slug>.<ext>"` y `Cache-Control: no-store`. Los errores (`401`, `404`, `400` de formato) sí son `ApiError` JSON.
   - El QR se genera en el momento (no se guarda en disco).
7. **Contrato** en `docs/api/contratos.md`, sección "Feature 2, fase 1: eventos": cada endpoint con sus esquemas zod, ejemplos JSON completos de éxito y de cada error, el algoritmo del slug, la excepción del QR (binario) y la `url`. Publicalo **antes de implementar** y mandá `CONTRATO eventos` a frontend.
8. **Pruebas** (vitest + supertest, contra la base de pruebas, nombres y slugs únicos por prueba):
   - Sin sesión: `401` en todas.
   - Crear: `201` con slug generado (`"Fiesta de Fin de Año 2026"` → `fiesta-de-fin-de-ano-2026`); dos con el mismo nombre → `-2`; slug explícito; slug explícito repetido `409` con `path`; slug reservado o inválido `400`; nombre corto, fecha inválida `400`; descripción vacía queda `null`.
   - Listar: orden por fecha desc. Obtener: `200` y `404`. Editar: cada campo, `warnings` solo si cambia el slug, `404`, body vacío `400`.
   - Eliminar: `200`; con una tabla temporal de prueba que referencia `events` con `ON DELETE RESTRICT`: `409`.
   - QR: `200` PNG (firma `\x89PNG`) y SVG con su `Content-Type` y `Content-Disposition` (no hace falta decodificar el QR); `formato=gif` `400`; id inexistente `404`.
   - Dos `POST` en paralelo con el mismo nombre: dos eventos con slugs distintos, ninguno `500`.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`, salvo el binario del QR. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts` (usá `env.PUBLIC_BASE_URL`). Ningún módulo importa de otro que no sea `core`.
- No crees la tabla de participantes del evento ni toques `contacts` (eso es la fase 2). No crees rutas públicas del evento (fase 3).
- Dependencias nuevas: solo `qrcode` y `@types/qrcode`.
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
