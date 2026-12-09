# Objetivo
Participantes del evento en el backend: la lista de asistencia de cada evento (boleto, invitado o presente, excluido del sorteo), con alta manual, importación por SSE, pasar lista, excluir e incluir y quitar de la lista. Las personas dejan de tener estado global y se retiran los endpoints de `/api/contactos`.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Core": Persona, Evento y **Participante del evento**; "Funcionalidades > Core > 1") y `docs/prompts/equipo-fullstack.md` (el protocolo con frontend).
- Es la **fase 2 de 3** de la feature 2 "Eventos y participantes". En `dev` ya están: eventos (`events`, `/api/eventos`, QR), personas (`contacts`), registro del participante con sesión de dispositivo y la gestión de contactos de la feature 1, fase 5 (`/api/contactos`, importación por SSE con `src/shared/http/sse.ts`). Seguí los mismos patrones: `ApiResponse`/`ApiError`, `validate`, repository/service/routes en `src/modules/core`, traducción de `23505`/`23503`.
- **Esta fase reemplaza a la fase 5:** lo que se hacía sobre el contacto (lista, desactivar, importar) ahora se hace sobre la lista de **un evento**. Reutilizá todo lo que sirva (búsqueda sin tildes, importación por lotes, SSE, validación de identidad) moviéndolo, no copiándolo.
- La fase 3 hace la entrada por QR (`/evento/$slug`), que deja a la persona presente con `present_by = 'qr'`. Esta fase **no** crea rutas públicas, pero el modelo ya contempla ese caso.
- Rifas (feature 4) va a crear la tabla de ganadores con una FK a `event_participants` con `ON DELETE RESTRICT`. Por eso "quitar de la lista" traduce `23503` a un `409` genérico desde ya.

# Tareas
1. **Modelo** en `src/modules/core/schema.ts` (migración con `pnpm db:generate`, renombrala a `drizzle/0005_event_participants.sql` y actualizá el tag del journal, como en `0004_events`):
   - `events`: columna nueva `last_ticket_number` (`integer`, no nula, default `0`). Es el contador de boletos del evento.
   - Tabla **`event_participants`**:
     - `id` (uuid), `event_id` (FK `events`, `ON DELETE RESTRICT`), `contact_id` (FK `contacts`, `ON DELETE RESTRICT`).
     - `ticket_number` (`integer`, no nulo).
     - `attendance` (enum `event_attendance`: `invitado` | `presente`, default `invitado`), `present_at` (timestamptz, nullable), `present_by` (enum `event_presence_source`: `admin` | `qr`, nullable).
     - `excluded_at` (timestamptz, nullable), `excluded_reason` (texto, nullable).
     - `added_via` (enum `event_participant_origin`: `importacion` | `manual` | `qr`).
     - `created_at`, `updated_at`.
     - Únicos: `(event_id, contact_id)` y `(event_id, ticket_number)`. Índice en `contact_id`.
     - CHECK: `invitado` ⇔ `present_at` y `present_by` nulos; `presente` ⇒ los dos presentes. `excluded_at` y `excluded_reason` los dos nulos o los dos presentes.
   - **`contacts` pierde el estado global:** se borran `status`, `deactivation_kind`, `deactivation_reason`, `deactivated_at`, su CHECK y los enums `contact_status` y `contact_deactivation_kind`. `origin` se queda. Actualizá el comentario de la tabla.
2. **Boleto:** se asigna al entrar a la lista, consecutivo por evento, con `UPDATE events SET last_ticket_number = last_ticket_number + n … RETURNING` dentro de la misma transacción que el insert (atómico, sin carreras). **Los números no se reutilizan:** si se quita a alguien de la lista, su número queda libre para siempre. En la API viaja como número (`boleto: 12`); el formato `#012` lo hace el frontend.
3. **Participante en las respuestas** (un solo serializador): `{ id, boleto, persona: { id, name, identidad }, asistencia: 'invitado' | 'presente', presenteEn: string | null, presentePor: 'admin' | 'qr' | null, excluido: boolean, exclusion: { motivo, fecha } | null, agregadoPor: 'importacion' | 'manual' | 'qr', createdAt }`.
4. **Endpoints del Admin** (todos con `requireAdmin`, bajo `/api/eventos/:eventoId/participantes`). Si el evento no existe: `404` `Evento no encontrado` (el mismo de `/api/eventos/:id`). Si el participante no existe **en ese evento**: `404` `Participante no encontrado` / `Puede que lo hayan quitado de la lista. Actualizá la lista.`.
   - `GET /` con `buscar`, `estado` (`todos` | `invitados` | `presentes` | `excluidos`, default `todos`), `pagina` (default 1) y `porPagina` (default 50, máx. 100).
     - `buscar` encuentra por nombre (sin tildes ni mayúsculas, con `unaccent` como en la fase 5), por identidad (con o sin guiones, coincidencia parcial) o por **boleto** (`12`, `012` o `#012` encuentran el boleto 12, coincidencia exacta).
     - `excluidos` lista los excluidos (presentes o no). `invitados` y `presentes` filtran por asistencia, incluyan o no excluidos.
     - Orden por boleto ascendente; si `buscar` coincide exactamente con un boleto, ese participante va primero.
     - `data: { participantes, resumen: { total, invitados, presentes, excluidos }, paginacion: { pagina, porPagina, total, totalPaginas } }`. El resumen es del evento completo (no depende de la búsqueda ni del filtro).
   - `POST /`, body `{ name, identidad }` (las mismas reglas de la fase 5) → `201` `Participante agregado`.
     - Si la persona no existe, se crea con `origin = 'manual'`. Si existe (por identidad), se reutiliza y **se conserva su nombre**; si el nombre mandado es distinto, la respuesta lleva `warnings: ['Esa identidad ya estaba registrada como «<nombre>»; se conservó ese nombre.']`.
     - Si ya está en la lista del evento: `409` `Ya está en la lista` / `<nombre> ya tiene el boleto #<n> en este evento.`, `data: { path: ['identidad'] }`.
     - Queda `invitado`, `added_via = 'manual'`, con el boleto siguiente.
   - `PATCH /:participanteId`, body `{ name?, identidad? }` (al menos uno) → `200` `Participante actualizado`. Edita **la persona** (es global). Si esa persona está en otros eventos, `warnings: ['El cambio se ve en los <n> eventos de esta persona.']` (con `n` el total de eventos). Identidad repetida: `409` como en la fase 5, con `path`.
   - `PUT /:participanteId/asistencia`, body `{ presente: boolean }` → `200` `Marcado como presente` / `Marcado como invitado`. Al marcar: `present_at = now()`, `present_by = 'admin'`. Es idempotente: marcar a alguien ya presente no cambia su hora ni su origen.
   - `PUT /:participanteId/exclusion`, body `{ excluido: true, motivo }` o `{ excluido: false }` → `200` `Excluido del sorteo` / `Incluido en el sorteo`. `motivo` es obligatorio al excluir: `trim`, 3 a 200, mensaje `Escribí el motivo (3 a 200 caracteres).`. Volver a excluir a un excluido actualiza el motivo y la fecha.
   - `DELETE /:participanteId` → `200` `Participante quitado de la lista`. **La persona no se borra** (queda para otros eventos y para volver a agregarla). Si una FK lo impide (`23503`): `409` `No se puede quitar de la lista` / `Ganó un premio en este evento.`.
5. **Importación por evento** (la de la fase 5, movida y adaptada; mismos límites: 50.000 filas, parser de 10 MB solo en esta ruta, lotes de 500, una importación a la vez en todo el servidor, estado en memoria, avisos hasta 1.000 con `avisosOmitidos`):
   - `POST /api/eventos/:eventoId/participantes/importaciones`, body `{ filas: [{ fila, name, identidad }] }` → `202` con `{ importacion }`. Si ya hay una en curso: `409` con la que está en curso en `data`, como en la fase 5.
   - `GET /api/participantes/importaciones/:id/eventos` (SSE: `progreso`, `fin`, `fallo`) y `GET /api/participantes/importaciones/:id` (estado). La importación lleva `eventoId`.
   - Por cada fila válida: crea la persona si no existe (`origin = 'importacion'`, conservando el nombre de las que ya existen) y la agrega a la lista con `added_via = 'importacion'` y su boleto. **Solo se saltea si ya estaba en la lista de ese evento.**
   - Resultado: `{ total, agregados, personasNuevas, yaEnLista, invalidas, repetidas }`, donde `personasNuevas ⊆ agregados`. Mensaje del `fin`: `Se agregaron <agregados> participantes a la lista (<yaEnLista> ya estaban).` (con singular y plural bien). Los avisos listan las inválidas y las repetidas en el archivo, con su fila y motivo; las que ya estaban en la lista solo se cuentan.
   - Los boletos de un lote se reservan con un solo `UPDATE … + n` y se asignan en el orden de las filas.
   - Si el evento se borra mientras importa (no debería poder, por la FK): `fallo` con un mensaje claro, sin `500`.
6. **Se retira `/api/contactos`** (lista, alta, edición, desactivar, reactivar, borrar e importaciones) con su código, sus pruebas y el estado global. No queda ningún endpoint de personas sueltas: el Admin las ve y las edita a través de la lista de un evento. El registro del participante (`/api/participantes/registro`, `/api/participantes/me`) **no cambia**.
7. **Contrato** en `docs/api/contratos.md`, sección nueva "Feature 2, fase 2: participantes del evento": cada endpoint con sus esquemas zod, ejemplos JSON completos de éxito y de cada error, el SSE con sus tres eventos, la búsqueda por boleto y las reglas del boleto. Marcá la sección "Fase 5: contactos del Admin" como **retirada en la feature 2, fase 2** (dejala como historial, con una línea arriba que lo diga). Publicalo **antes de implementar** y mandá `CONTRATO participantes` a frontend.
8. **Pruebas** (vitest + supertest, contra la base de pruebas; cada prueba crea su evento y sus identidades únicas):
   - Sin sesión: `401` en todas. Evento inexistente: `404`. Participante de otro evento: `404`.
   - Alta: persona nueva (`201`, boleto 1, luego 2), persona existente con otro nombre (conserva el nombre, `warnings`), ya en la lista (`409` con `path`), identidad inválida `400`.
   - Boletos: quitar a alguien y agregar otro no reutiliza el número; dos altas en paralelo en el mismo evento dan boletos distintos, ninguna `500`; dos eventos tienen su propia numeración.
   - Lista: búsqueda por nombre sin tildes, por identidad sin guiones, por boleto (`12`, `#012`); cada filtro; orden por boleto; resumen independiente del filtro; paginación.
   - Asistencia: marcar (`presentePor: 'admin'`, fecha), marcar de nuevo no cambia la hora, desmarcar limpia fecha y origen.
   - Exclusión: excluir sin motivo `400`, con motivo `200`, incluir limpia motivo y fecha.
   - Edición: nombre, identidad, identidad repetida `409`, `warnings` cuando la persona está en dos eventos.
   - Quitar: `200`, la persona sigue existiendo y se puede volver a agregar (con boleto nuevo); con una tabla temporal de prueba que referencia `event_participants` con `ON DELETE RESTRICT`: `409`.
   - Importación: agrega personas nuevas y existentes, saltea las que ya estaban en la lista, inválidas y repetidas como avisos, boletos consecutivos en el orden de las filas, SSE con `progreso` y `fin`, una a la vez (`409`).
   - Borrar un evento con participantes: `409` (el que ya existe).
   - `/api/contactos` ya no existe: `404`.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError` (el QR sigue siendo la única excepción). Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Ningún módulo importa de otro que no sea `core`.
- La migración no pierde personas: solo borra las columnas de estado. No hace falta pasar el estado viejo a ningún evento.
- No toques el registro del participante ni las sesiones de dispositivo. No crees rutas públicas del evento (fase 3) ni nada de Rifas.
- Sin dependencias nuevas.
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
