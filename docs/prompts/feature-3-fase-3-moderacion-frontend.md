# Objetivo
La pantalla de moderación del Admin en `/admin/eventos/$id/fotos`: ver todas las fotos de un evento (visibles y ocultas) en vivo, ocultarlas, volver a mostrarlas, eliminarlas y descargar el álbum en ZIP.

# Contexto
- Leé `docs/project-context.md` ("Funcionalidades > Fotos > 9 y 10"), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` y las "Reglas que no se discuten" del `CLAUDE.md`.
- **Diseño:** la pantalla "Admin" de `docs/design/mockup.html` (`<section id="adm">`): eyebrow `Moderación · 248 fotos`, el nombre del evento, el botón **Descargar todo (ZIP)**, el segmentado `Todas` / `Visibles` / `Ocultas · 3` y una fila por foto (miniatura, descripción o `Sin descripción`, `Ana Torres · #047`, `04 Dic · 10:42`, la marca `Oculta` y las acciones). Va dentro del panel del Admin que ya existe (sidebar azul UNO, como Eventos y Participantes), con su estética.
- Es la **fase 3 de 5** de la feature 3 "Fotos". En `dev` ya están: el panel (Eventos con su menú ⋮ y "Ver participantes", Participantes con su lista y tabla/tarjetas), el álbum en tiempo real del participante (que ya reacciona a `foto-oculta`, `foto-visible` y `foto-eliminada`) y `features/sse` (el cliente `EventSource` con cookie para el Admin y el de `fetch` para el participante). `/admin/eventos/$id/fotos` es un "Próximamente".
- **Decisiones (2026-12-10):** ocultar no pide motivo y se deshace con "Mostrar"; **eliminar es definitivo** (pide confirmación). Las ocultas solo las ve el Admin. El ZIP trae solo las visibles.
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 3, fase 3: moderación y ZIP") con `CONTRATO moderacion`. Mientras llega, usá `docs/prompts/feature-3-fase-3-moderacion.md`: `GET /api/eventos/:eventoId/fotos` (`estado`, `cursor`, `limite`; `fotos`, `siguienteCursor`, `resumen`, `ultimoCambio`), `PUT /api/fotos/:id/visibilidad`, `DELETE /api/fotos/:id`, `GET /api/eventos/:eventoId/fotos/eventos` (SSE con cookie) y `GET /api/eventos/:eventoId/fotos/zip`.

# Tareas
1. **Capas** del Admin para fotos (esquemas, tipos, service, queries con `eventoId` y `estado` en la clave, mutaciones). Las mutaciones actualizan la caché de la lista.
2. **Entrada:** en `/admin/eventos`, el menú ⋮ de cada tarjeta suma **"Fotos"** (`/admin/eventos/<id>/fotos`), junto a "Ver participantes". En la pantalla, un enlace para volver a Eventos. Si el evento no existe: el toast `Ese evento ya no existe.` y vuelve a `/admin/eventos`.
3. **Encabezado:** eyebrow `Moderación · <total> fotos`, el nombre y la fecha del evento, y **Descargar todo (ZIP)** (primario, amarillo con texto azul): descarga con un enlace normal al endpoint (el navegador maneja la descarga en streaming). Deshabilitado con 0 visibles. Un `409` se muestra con su toast.
4. **Segmentado** `Todas · N` / `Visibles · N` / `Ocultas · N` (el seleccionado en azul UNO, como los filtros de Participantes), en la URL (`?estado=`).
5. **Lista** (tabla en escritorio, tarjetas en el celular; infinite scroll con el cursor, de a 50):
   - Miniatura (con la cookie del Admin también se ven las ocultas; `loading="lazy"`), descripción o `Sin descripción` en `muted-foreground`, `Autor · #boleto`, `Día Mes · hora`.
   - Oculta: la marca **`Oculta`** y la fila atenuada (como el excluido en Participantes).
   - Acciones: **Ocultar** / **Mostrar** (contorno, cambio optimista que vuelve atrás si falla; toast `Foto oculta` con la acción `Deshacer`) y **Eliminar** (diálogo `Se elimina la foto de <autor> para todos. No se puede deshacer.`). Áreas de 44 px.
   - Tocar la miniatura abre la foto grande en un modal (con la cookie se ve aunque esté oculta).
   - Estados: esqueletos, vacío (`Todavía no hay fotos en este evento.` / `No hay fotos ocultas.`), error con `Reintentar`.
6. **En vivo** (SSE del Admin con `EventSource` y la cookie, en `features/sse`): las fotos nuevas entran arriba si se está arriba (si no, una píldora `↑ N fotos nuevas`, como en el álbum), y los cambios hechos desde otra pestaña o por otro Admin se reflejan (ocultar, mostrar, eliminar, descripción). Los contadores del segmentado se actualizan. Indicador `En vivo` / `Reconectando…`. Un `401` abre el modal "Sesión expirada".
7. **Mocks (MSW)** con los ejemplos del contrato (visibles y ocultas, varias páginas, el stream y el `409` del ZIP).
8. **Pruebas:**
   - De componente: el segmentado y la URL, ocultar y mostrar (optimista y con error), deshacer, eliminar con confirmación, el modal de la foto, los eventos en vivo (nueva arriba, píldora, oculta desde otra pestaña), el ZIP deshabilitado y su `409`.
   - e2e contra la API real (`e2e/moderacion.spec.ts`): crear un evento con una persona por API y subir **tres** fotos por API. En paralelo, un teléfono con el álbum abierto. El Admin oculta una: **desaparece en el teléfono sin recargar**, y aparece con `Oculta` en `Ocultas · 1`. La muestra: vuelve en el teléfono. Elimina otra: desaparece en los dos. Descarga el ZIP (`page.waitForEvent('download')`) y comprueba que tiene el tamaño de un ZIP con las fotos visibles. Una foto subida desde el teléfono aparece sola en la pantalla del Admin. Limpieza en `finally`.

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. Logo oficial. Nada de `any`. `EventSource` solo en `features/sse`.
- Sin dependencias nuevas.
- No cambies el álbum ni el detalle del participante (ya reaccionan a los eventos), salvo que una prueba e2e muestre un error.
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
