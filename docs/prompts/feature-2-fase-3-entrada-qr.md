# Objetivo
Entrada al evento en el backend: dos endpoints del participante para saber **a qué eventos puede entrar** (los de cuya lista forma parte) y para entrar a uno por su slug con su boleto. Además, los textos de la API que todavía dicen "dirección" pasan a decir "enlace".

# Contexto
- Leé `docs/project-context.md` ("Dominio > Core": Participante del evento y Sesión de dispositivo; "Funcionalidades > Fotos > 5 y 6") y `docs/prompts/equipo-fullstack.md` (el protocolo con frontend).
- Es la **fase 3 de 3** de la feature 2 "Eventos y participantes". En `dev` ya están: eventos (`events`, `/api/eventos`, QR), participantes del evento (`event_participants`, boleto consecutivo, asistencia, exclusión, importación por SSE) y el registro del participante (`POST /api/participantes/registro`, `GET /api/participantes/me`, `requireParticipant` con `X-Device-Token`). Seguí los mismos patrones: `ApiResponse`/`ApiError`, `validate`, repository/service/routes en `src/modules/core`.
- **El flujo (decidido el 2026-12-10):**
  - El invitado escanea el QR (`/evento/<slug>`). Si el teléfono no está registrado, el frontend lo manda al registro de `/` y después vuelve al evento. **El registro no cambia.**
  - **La lista del Admin decide quién entra.** Si la identidad de la persona está en la lista de ese evento, entra; si no, ve un aviso. Quien no está en la lista igual queda registrado (si el Admin lo agrega después, entra sin volver a registrarse).
  - **Entrar no marca presente ni suma a la lista.** "Presente" lo marca solo el Admin al pasar lista y solo cuenta para el sorteo. Los valores `qr` de `present_by` y `added_via` quedan en la base sin uso: **no hagas migración**.
  - El listado de álbumes de `/` muestra solo los eventos en cuya lista está la persona.
- **Esta fase no tiene migraciones.** Todo sale de `events`, `event_participants` y `contacts`.

# Tareas
1. **Evento del participante** (`validators.ts`, un solo serializador). Es lo que ve el participante, **sin** datos del Admin (ni `id`, ni `url`, ni fechas de auditoría) y **sin** la asistencia ni la exclusión:
   ```ts
   export const eventoParticipanteSchema = z.object({
       slug: z.string(),
       name: z.string(),
       description: z.string().nullable(),
       eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
       boleto: z.number().int().min(1)
   });
   ```
   `boleto` es el `ticket_number` de la persona en ese evento.
2. **`GET /api/participantes/me/eventos`** (`requireParticipant`): los eventos en cuya lista está la persona del token, del más reciente al más viejo (`event_date` desc, después `created_at` desc). Sin paginación.
   - `200`, `title: "Tus eventos"`, `message: "Eventos en los que estás en la lista."`, `data: { eventos: EventoParticipante[] }` (vacío: `{ "eventos": [] }`).
3. **`GET /api/participantes/me/eventos/:slug`** (`requireParticipant`): entrar a un evento.
   - `200`, `title: "Evento"`, `message: "Estás en la lista de este evento."`, `data: { evento: EventoParticipante }`.
   - `404` `Evento no disponible` / `Este evento ya no está disponible.` (`data: null`): no hay evento con ese slug. **Un slug con formato inválido también es este `404`** (no un `400`): para el participante es una URL que no existe.
   - `403` `No estás en la lista` / `Tu identidad no está en la lista de este evento. Hablá con el organizador.` (`data: null`): el evento existe pero la persona no está en su lista (nunca estuvo o el Admin la quitó).
   - Es de solo lectura: **no** modifica `event_participants` (ni asistencia ni boleto) y **no** toca `last_seen_at`.
4. Las dos rutas van en el router del participante (`participant-routes.ts`) y comparten el `401` `Registro no encontrado` / `Registrate para continuar.` de `requireParticipant` (sin token, token inventado o persona borrada). El evento y el participante se buscan en el repositorio de Core (una sola consulta con `JOIN` por ruta).
5. **Textos "dirección" → "enlace"** (pendiente del roadmap):
   - `409` `Slug repetido`: `Ya hay un evento con ese enlace. Elegí otro.`.
   - `warnings` del `PATCH /api/eventos/:id` al cambiar el slug: `El enlace del evento cambió: los QR impresos antes dejan de funcionar.`.
   - Actualizá las pruebas que los comparan y el contrato de la "Feature 2, fase 1" (los ejemplos JSON también). Buscá en `src/` y `docs/api/contratos.md` que no quede otro texto de la API con "dirección" o "contacto" que vea el usuario (las secciones de la feature 1, fase 5, retiradas, quedan como historia: no las toques).
6. **Contrato** en `docs/api/contratos.md`, sección nueva "Feature 2, fase 3: entrada al evento": las dos rutas con el esquema zod, ejemplos JSON completos de éxito (con un evento y con la lista vacía) y de cada error (`401`, `403`, `404`), y las reglas (la lista decide la entrada, no marca presente, slug inválido = `404`, el orden). Publicalo **antes de implementar** y mandá `CONTRATO entrada` a frontend, avisando también el cambio de los dos textos.
7. **Pruebas** (vitest + supertest, contra la base de pruebas; eventos, slugs e identidades únicos por prueba):
   - `GET /me/eventos`: solo los eventos en cuya lista está la persona (no los de otro evento ni los de otra persona), el orden por fecha, la lista vacía, y que un evento del que la quitaron deja de aparecer.
   - `GET /me/eventos/:slug`: `200` con el boleto correcto; `403` si no está en la lista y si la quitaron; `404` con un slug inexistente y con uno de formato inválido (`ABC`, `a`); `401` sin token y con uno inventado.
   - Entrar **no cambia** la asistencia: un invitado sigue `invitado` (y sin `present_at`) después del `GET`, y un presente sigue presente.
   - Los participantes excluidos del sorteo entran igual (`200`) y la respuesta no dice que están excluidos.
   - Los dos textos nuevos de "enlace".

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Ningún módulo importa de otro que no sea `core`.
- **No cambies** el registro (`POST /api/participantes/registro`, `GET /api/participantes/me`), las rutas del Admin (salvo los dos textos) ni el esquema de la base. Sin migraciones.
- Las respuestas del participante nunca llevan la identidad de otras personas ni datos del Admin.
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
