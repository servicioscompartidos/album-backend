# Objetivo
La entrada al evento por QR: `/evento/$slug` valida que la persona esté en la lista del evento y la lleva al álbum, con su boleto siempre a la vista. El listado de `/` muestra los eventos reales de la persona.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Core": Participante del evento y Sesión de dispositivo; "Funcionalidades > Fotos > 5 y 6"), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` (el protocolo con backend) y las "Reglas que no se discuten" del `CLAUDE.md`.
- Es la **fase 3 de 3** de la feature 2 "Eventos y participantes". En `dev` ya están: el registro de `/` (`SkyLayout`, `GlassCard`, `RegistroPage`, `InicioPage` con el listado vacío), el store del registro (`store/participant.store.ts`), el guard `requireParticipantRegistration` (sin registro manda a `/?redirect=<página>` y el registro vuelve ahí) y las rutas del evento como "Próximamente" (`src/routes/_public/evento/$slug/*`). El Admin ya tiene Eventos (QR, copiar enlace) y Participantes (lista, boleto, pasar lista).
- **El flujo (decidido el 2026-12-10):**
  1. El invitado escanea el QR (`/evento/<slug>`). Sin registro en el teléfono, va al formulario de `/` (nombre e identidad) y vuelve al evento. Con el teléfono registrado, entra directo. **El registro no cambia.**
  2. **La lista del Admin decide quién entra.** En la lista: entra al evento, que es donde van a estar las fotos (el álbum). Fuera de la lista: un aviso. Quien no está en la lista igual queda registrado; si el Admin lo agrega después, al volver a escanear entra.
  3. **Entrar no marca presente.** "Presente" lo marca solo el Admin y solo cuenta para el sorteo. La pantalla del participante **no** muestra si está presente ni si está excluido.
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 2, fase 3: entrada al evento") con `CONTRATO entrada`. Mientras llega, armá las pantallas y los mocks con `docs/prompts/feature-2-fase-3-entrada-qr.md`: `GET /api/participantes/me/eventos` (`{ eventos }`) y `GET /api/participantes/me/eventos/:slug` (`{ evento }`, `403 No estás en la lista`, `404 Evento no disponible`), los dos con `X-Device-Token`. Cada evento es `{ slug, name, description, eventDate, boleto }`.
- El álbum (fotos, subida, presentación) es la feature 3: en esta fase esas páginas siguen como "Próximamente", pero ya **dentro** del evento (con su cabecera y el chip) y protegidas por la lista.

# Tareas
1. **Capas** según el contrato, en las carpetas del participante: esquemas y tipos de `EventoParticipante`, `services/participants/` (`listMyEvents`, `getMyEvent(slug)`), `queries/participants/` (`myEventsOptions`, `myEventOptions(slug)`, con el slug en la clave). Las dos mandan el `X-Device-Token` como `GET /api/participantes/me`.
2. **Ruta del evento** (`src/routes/_public/evento/$slug/route.tsx`): además del guard de registro que ya tiene, un `loader` que pide `myEventOptions(slug)` y un layout con la cabecera del evento para **todas** sus páginas (`/`, `album`, `boleto`, `subir`, `presentacion`).
   - **En la lista:** la cabecera muestra el nombre del evento, su fecha (`formatDate`) y, a la derecha, el **chip `Boleto #012`** (tres dígitos mínimo, `tabular-nums`, como en Participantes; reutilizá el formateador del boleto). El chip es un enlace a `/evento/$slug/boleto`, con área táctil de 44 px.
   - **`401`:** borra el registro del teléfono (como `validateParticipantRegistration`) y manda a `/?redirect=<página pedida>` (`replace`).
   - **`403` No estás en la lista:** pantalla sobre el fondo del registro (`SkyLayout` + `GlassCard`, logo oficial): título `No estás en la lista`, el `message` de la API, y debajo `Te registraste como <nombre>.` con el botón **"¿No sos vos? Cambiar de persona"**, que borra el registro y manda a `/?redirect=/evento/<slug>` (al registrarse con otra identidad vuelve al evento). Un enlace `Ver mis álbumes` a `/`.
   - **`404` Evento no disponible:** misma estética: título `Este evento ya no está disponible`, texto `Puede que lo hayan cambiado o eliminado.` y el enlace `Ver mis álbumes`.
   - **Sin conexión u otro error:** el mensaje de error con un botón `Reintentar` (vuelve a pedir el evento). No borra el registro.
   - Mientras carga: un esqueleto de la cabecera y del contenido (no la pantalla en blanco).
3. **`/evento/$slug`** (index): con el evento cargado, redirige a `/evento/$slug/album` con `replace` (el botón atrás del teléfono no vuelve a la redirección).
4. **`/evento/$slug/album`:** dentro del layout, un estado "Próximamente" propio del evento: `Acá van a aparecer las fotos del evento.` (sin el componente genérico de "Próximamente" que dice el nombre de la ruta). `subir` y `presentacion` quedan con su "Próximamente" actual, pero dentro del layout.
5. **`/evento/$slug/boleto`:** el boleto en grande: `#012` enorme (`font-black`, `tabular-nums`), arriba `Tu boleto`, debajo el nombre de la persona y del evento, y el texto `Es tu número en las rifas del evento.`. Un botón `Ir al álbum`. Tiene que verse bien al mostrarle el teléfono a otra persona (alto contraste, número legible a un metro).
6. **Listado de `/`** (`InicioPage`): reemplazá el estado vacío fijo por `myEventsOptions()`.
   - Una fila o tarjeta por evento, del más reciente al más viejo (el orden de la API): el bloque de fecha (reutilizá `dateBlockParts` de `src/lib/event-date.ts`), el nombre y el boleto `#012`. Si la fecha es hoy, una marca **Hoy**. Al tocarla, va a `/evento/$slug`.
   - Vacío: `Todavía no estás en ningún evento. Cuando el organizador te agregue a uno, aparece acá.` (el diseño del estado vacío de ahora).
   - Cargando: esqueletos dentro de la tarjeta; error: mensaje con `Reintentar`.
   - Se mantienen el saludo y "¿No sos vos? Cambiar de persona".
7. **Textos "dirección" → "enlace"** que cambia el backend: `409 Slug repetido` → `Ya hay un evento con ese enlace. Elegí otro.` y el `warnings` del cambio de slug → `El enlace del evento cambió: los QR impresos antes dejan de funcionar.`. Actualizá los mocks (`events.handlers.ts`), las pruebas que los comparan y los comentarios que hablen de "dirección" del evento (`event-form.tsx`).
8. **Mocks (MSW)** con los ejemplos del contrato: el token de prueba existente con dos eventos (uno de hoy y uno anterior), un slug en el que no está (`403`), uno inexistente (`404`) y un token con la lista vacía.
9. **Pruebas:**
   - De componente: el listado (con eventos, marca Hoy, vacío, error y reintentar); el layout del evento con el chip; el `403` con "Cambiar de persona" y la redirección con `redirect`; el `404`; el `401` que borra el registro; la redirección de `/evento/$slug` al álbum; la página del boleto.
   - e2e contra la API real (`e2e/entrada.spec.ts`): por la API del Admin, crear un evento y agregar a una persona con una identidad nueva. En el teléfono (viewport 390 px): abrir `/evento/<slug>` sin registro, llenar el formulario, volver al álbum del evento con el chip del boleto correcto, abrir el boleto, volver a `/` y ver el evento en el listado. Un segundo caso: otra identidad que no está en la lista ve `No estás en la lista`, y "Cambiar de persona" lleva al registro. Comprobar por la API del Admin que la persona **sigue como invitada** (entrar no marca presente). Todo se limpia al final con `e2e/helpers/cleanup.ts` (participantes y evento), aunque la prueba falle. Las personas creadas quedan en la base (pendiente conocido). Cuidá el límite de 20 registros por minuto por IP.

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. El logo es la imagen oficial, no se redibuja. Nada de `any`.
- Mobile first: todo pensado para 390 px y el pulgar; áreas táctiles de 44 px.
- No muestres en las pantallas del participante si está presente ni si está excluido.
- No cambies el formulario de registro, el guard de registro ni las pantallas del Admin (salvo los textos y mocks de "enlace").
- Sin dependencias nuevas.
- **No hagas commits ni push.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` y `pnpm test:e2e` (contra la API real) en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
