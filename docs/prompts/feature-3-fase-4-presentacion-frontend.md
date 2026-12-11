# Objetivo
La presentación: un slideshow a pantalla completa de las fotos visibles de un evento que se actualiza en vivo. La abre el **Admin** desde el panel, para proyectarla sin registrar la computadora, y los **participantes de la lista** desde el álbum.

# Contexto
- Leé `docs/project-context.md` ("Funcionalidades > Fotos > 11"), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` y las "Reglas que no se discuten" del `CLAUDE.md`.
- Es la **fase 4 de 5** de la feature 3 "Fotos". En `dev` ya están: el álbum en tiempo real y el detalle del participante, la moderación del Admin (`/admin/eventos/$id/fotos`) y `features/sse` (el cliente `EventSource` con cookie para el Admin y el de `fetch` con `X-Device-Token` para el participante, los dos con `Last-Event-ID` y `reset`). `/evento/$slug/presentacion` es un "Próximamente" y el botón "Presentación" del álbum también.
- **No hay mockup de esta pantalla:** seguí la estética del sitio y la marca UNO (fondo oscuro de la marca para proyectar, el logo oficial chico, la tipografía y los tokens del tema).
- **Decisiones (2026-12-11):** solo fotos visibles, de la más vieja a la más nueva, en bucle; la descripción y el nombre del autor sobre la foto; las fotos nuevas se muestran **enseguida** (pasan a ser la siguiente); una foto oculta o eliminada desaparece al instante, también si se estaba mostrando.
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 3, fase 4: presentación") con `CONTRATO presentacion`. Mientras llega, usá `docs/prompts/feature-3-fase-4-presentacion.md`: `GET /api/album/:slug/presentacion` (participante) y `GET /api/eventos/:eventoId/presentacion` (Admin), los dos con `data: { evento, fotos, total, ultimoCambio, recortada }`. En vivo se usan los SSE que ya existen, abiertos con `desde=<ultimoCambio>`.

# Tareas
1. **Capas:** esquemas, tipos, service y queries de las dos presentaciones. **Una sola pantalla** `PresentationPage` que recibe el origen de datos (participante o Admin) por props: el resto (cola, controles, en vivo) es el mismo.
2. **Rutas, a pantalla completa (sin la cabecera del evento ni el sidebar del panel):**
   - `/evento/$slug/presentacion` (participante): los mismos guardas que el álbum (registro y lista, con sus pantallas 403 y 404).
   - `/admin/presentacion/$id` (Admin), **fuera de `_panel`**, con el guarda del Admin. Si el evento no existe: el toast `Ese evento ya no existe.` y vuelve a `/admin/eventos`.
3. **Entradas:**
   - en el álbum, el botón **"Presentación"** deja de ser "Próximamente" y abre la presentación;
   - en `/admin/eventos`, el menú ⋮ de cada tarjeta suma **"Presentación"**, que abre `/admin/presentacion/<id>` en una **pestaña nueva** (es para llevarla al proyector);
   - en la moderación, un botón **"Presentación"** junto a "Descargar todo (ZIP)", que también abre una pestaña nueva.
4. **Slideshow:**
   - Una foto a la vez, completa (`object-contain`), sobre el fondo oscuro, con un fundido corto entre fotos. Usa la imagen grande (`urls.imagen`) y **precarga la siguiente** antes de pasar; si una imagen falla, se saltea.
   - Cada foto dura **7 segundos** y la cola vuelve a empezar al terminar.
   - Abajo, sobre un degradado para que se lea, la descripción (si tiene) y `Subida por <nombre>`. Arriba, chico, el nombre del evento y el logo oficial.
   - **Sin fotos:** `Todavía no hay fotos` y `Las fotos que se compartan van a aparecer acá.` La pantalla se queda esperando y arranca sola con la primera que llegue.
   - Si `recortada` es `true`, no hace falta avisar nada en pantalla.
5. **Controles:**
   - Teclado (y control de presentaciones): `Espacio` pausa o sigue, `→` y `←` pasan a la siguiente y a la anterior, `F` entra o sale de pantalla completa, `Esc` sale de pantalla completa.
   - En pantalla: anterior, pausa/seguir, siguiente, pantalla completa y salir (al álbum o a la moderación). Aparecen al mover el mouse o al tocar, y **se esconden a los 3 segundos** sin actividad, junto con el cursor. Áreas de 44 px. En el celular también se pasa deslizando.
   - Pausada: una marca `En pausa` discreta.
   - Si el navegador lo permite (`navigator.wakeLock`, que solo existe con HTTPS), que la pantalla no se apague mientras corre. Si no existe, no pasa nada: sin avisos ni errores.
6. **En vivo** (con `features/sse`, el canal del participante o el del Admin según el origen, desde `ultimoCambio`):
   - `foto-nueva` y `foto-visible`: la foto entra en su lugar del orden y **pasa a ser la siguiente** en mostrarse (si hay varias nuevas, en el orden en que llegaron). Precargala al recibirla.
   - `foto-actualizada`: cambia la descripción, también si se está mostrando.
   - `foto-oculta` y `foto-eliminada`: sale de la cola. Si se estaba mostrando, pasa a la siguiente **en ese momento**.
   - `reset`: recarga la presentación sin perder el lugar si la foto actual sigue existiendo.
   - Indicador chico `En vivo` / `Reconectando…`, que se esconde con los controles salvo cuando está reconectando. Un `401` del Admin abre el modal "Sesión expirada", y uno del participante va al registro, como en el álbum.
7. **Mocks (MSW)** con los ejemplos del contrato: con fotos, sin fotos y el stream.
8. **Pruebas:**
   - De componente (con timers falsos): avanza a los 7 s y vuelve a empezar; pausa con `Espacio`; `→` y `←`; los controles se esconden a los 3 s; una foto nueva pasa a ser la siguiente; una oculta que se estaba mostrando pasa a la siguiente al instante; `foto-actualizada` cambia el texto; la pantalla vacía arranca sola con la primera foto; una imagen que falla se saltea.
   - e2e contra la API real (`e2e/presentacion.spec.ts`): crear un evento con una persona por API y subir **dos** fotos por API. El Admin abre la presentación desde el menú ⋮ (pestaña nueva) y ve la primera foto. Pausa, pasa con `→` y ve la segunda. Un teléfono sube una foto nueva: con `→` la presentación la muestra a continuación. El Admin la oculta por API: si se estaba mostrando, desaparece sin recargar. El participante abre la presentación desde el álbum y ve las fotos. Limpieza en `finally`.

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. Logo oficial, sin redibujarlo. Nada de `any`. `EventSource` y el stream de `fetch` solo en `features/sse`.
- Sin dependencias nuevas (el fundido y el deslizamiento, con CSS y los eventos del puntero).
- No cambies el álbum, el detalle ni la moderación más allá de sus botones de entrada, salvo que una prueba e2e muestre un error.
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
