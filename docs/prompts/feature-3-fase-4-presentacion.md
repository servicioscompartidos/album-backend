# Objetivo
La presentación en el backend: un endpoint que entrega **todas las fotos visibles de un evento, en orden de subida**, para el slideshow. Hay dos puertas al mismo dato: la del participante de la lista (por slug, con `X-Device-Token`) y la del Admin (por id, con su cookie, sin registrar la computadora que proyecta). El tiempo real usa los canales SSE que ya existen.

# Contexto
- Leé `docs/project-context.md` ("Funcionalidades > Fotos > 11" y "Roles") y `docs/prompts/equipo-fullstack.md`.
- Es la **fase 4 de 5** de la feature 3 "Fotos". En `dev` y en producción ya están las fases 1 a 3 (`src/modules/photos`): la subida, el álbum con cursor, el registro de cambios `album_changes` con `visible_count`/`hidden_count` (migración `0008`), el SSE del participante (`GET /api/album/:slug/eventos`), la lista y el SSE del Admin (`GET /api/eventos/:eventoId/fotos` y `/fotos/eventos`), la visibilidad y el ZIP.
- **Reglas del módulo:** Fotos solo importa de `core/index.ts` y nunca lee tablas de Core. Los autores salen de Core por lotes (`getParticipantAuthors`).
- **Decisiones (2026-12-11):** la presentación muestra **solo las fotos visibles**, de la más vieja a la más nueva, con la descripción y el nombre del autor (sin boleto). Las fotos nuevas, ocultas y eliminadas llegan por los canales SSE de siempre: **no hay canal nuevo**.

# Tareas
1. **Servicio único** `getPresentation(eventId)` en Fotos: lee `ultimoCambio` (el id más alto de `album_changes` del evento, o `0`) **antes** de leer las fotos, igual que la lista del álbum, para que el cliente abra el SSE desde ahí sin perder cambios. Devuelve las fotos visibles ordenadas por `created_at` ascendente y `id` ascendente, con la forma `Foto` del álbum (fase 2: `id`, `descripcion`, `ancho`, `alto`, `autor: { nombre }`, `createdAt`, `urls`).
2. **`GET /api/album/:slug/presentacion`** (participante en la lista, con los mismos 401/403/404 que `GET /api/album/:slug/fotos`):
   - `200` `data: { evento: { slug, name, eventDate }, fotos: Foto[], total, ultimoCambio }`. `total` es la cantidad de fotos visibles (igual a `fotos.length`).
3. **`GET /api/eventos/:eventoId/presentacion`** (`requireAdmin`): la misma respuesta. `404` `Evento no encontrado` si el evento no existe (el de `/api/eventos/:id`). El Admin ve **solo las visibles**, igual que el público.
4. **Sin paginación**, con un tope de seguridad: si un evento tuviera más de **2000** fotos visibles, se devuelven las 2000 **más recientes** (en orden ascendente) y `data.recortada: true`. En otro caso, `recortada: false`. Documentá el tope en el contrato.
5. **Contrato** en `docs/api/contratos.md`, sección "Feature 3, fase 4: presentación":
   - los dos endpoints, con esquemas y ejemplos;
   - **cómo se mantiene en vivo**, sin endpoints nuevos: el participante abre `GET /api/album/:slug/eventos?desde=<ultimoCambio>` y el Admin `GET /api/eventos/:eventoId/fotos/eventos?desde=<ultimoCambio>`, y qué hace la presentación con cada evento (`foto-nueva` y `foto-visible` agregan, `foto-actualizada` cambia la descripción, `foto-oculta` y `foto-eliminada` quitan, `reset` recarga la presentación);
   - un "Probar a mano" con `curl`.
   Publicalo **antes de implementar** y mandá `CONTRATO presentacion` a frontend.
6. **Pruebas** (base de pruebas, `UPLOADS_DIR` temporal):
   - orden ascendente y desempate por `id`;
   - las ocultas no salen (tampoco para el Admin) y las eliminadas tampoco;
   - `total` y `ultimoCambio` correctos; un cambio hecho después de leer tiene un id mayor que `ultimoCambio`;
   - el tope: con un tope chico inyectado en la prueba (no hace falta crear 2000 fotos), salen las más recientes en orden ascendente y `recortada: true`;
   - participante: `401` sin token, `403` fuera de la lista, `404` evento inexistente o slug inválido;
   - Admin: `401` sin cookie, `404` evento inexistente, `200` sin estar registrado como participante.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Fotos solo importa de `core/index.ts`.
- **Sin migraciones y sin dependencias nuevas.** No cambies los canales SSE ni las respuestas existentes.
- No hagas HTTPS ni el apagado ordenado (fase 5).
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
