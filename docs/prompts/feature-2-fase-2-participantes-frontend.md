# Objetivo
La pantalla `/admin/participantes` pasa a ser **la lista de asistencia de un evento**: se elige el evento, se cargan los invitados (alta e importación), se pasa lista marcando presentes, se excluye del sorteo con un motivo y se quita de la lista. Desaparece la lista general de contactos.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Core > Participante del evento" y "Funcionalidades > Core > 1"), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` (el protocolo con backend) y las "Reglas que no se discuten" del `CLAUDE.md`.
- Es la **fase 2 de 3** de la feature 2 "Eventos y participantes". En `dev` ya están: el panel con la marca UNO, `/admin/eventos` con la cuadrícula (bloque de fecha, Próximos y Anteriores, `src/lib/event-date.ts`), y `/admin/participantes` con la lista general de contactos de la feature 1, fase 5, ya pulida (switch, "participante" en los textos, selector de archivo propio, importación por SSE con `features/sse` y `store/contact-import.store.ts`, e2e que limpian con `e2e/helpers/cleanup.ts`).
- **Reutilizá** lo que ya existe (formulario de alta con la máscara de identidad, importación con lectura de Excel/CSV y barra por SSE, paginación, búsqueda con debounce, `ResponsiveModal`, switch), moviéndolo y adaptándolo. Lo que deja de servir se borra: no quedan servicios, mocks, tipos ni pruebas de `/api/contactos`.
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 2, fase 2: participantes del evento") con `CONTRATO participantes`. Mientras llega, armá la pantalla y los mocks con `docs/prompts/feature-2-fase-2-participantes.md`.
- Hay dos ideas del pulido (2026-12-09) que entran acá: el **resumen compacto de asistencia** y **"Agregar participante" como botón amarillo con modal**, igual que en Eventos.
- La fase 3 hace la entrada por QR: quien entra así aparece **presente** con `presentePor: 'qr'`. Mostralo ya (lo prueban los mocks).

# Tareas
1. **Capas** según el contrato: `schemas/participants/`, `types/participants/`, `services/participants/participants.service.ts` (`list`, `create`, `update`, `setAttendance`, `setExclusion`, `remove`, `startImport`, `getImport`), `queries/participants/` (con `eventoId` en la clave) y `mutation/participants/*`. Las mutaciones invalidan la lista **de ese evento**. Borrá las capas de `contacts` que queden sin uso.
2. **Ruta y evento elegido:** `/admin/participantes` con search params `evento` (id), `buscar`, `estado` (`todos` | `invitados` | `presentes` | `excluidos`) y `pagina`.
   - Arriba, un **selector de evento** (nombre y fecha, con los próximos primero en el orden de `splitEvents`). Cambiar de evento reinicia `buscar`, `estado` y `pagina`.
   - Sin `evento` en la URL: se elige el **próximo más cercano** (o, si no hay próximos, el anterior más reciente) y se reemplaza la URL (`replace`, sin sumar historial). Si el `evento` de la URL no existe, lo mismo, con un toast `Ese evento ya no existe.`.
   - Sin eventos: estado vacío `Todavía no hay eventos. Creá uno en Eventos para armar su lista.` con un botón a `/admin/eventos`.
   - En `/admin/eventos`, el menú ⋮ de cada tarjeta suma **"Ver participantes"**, que abre `/admin/participantes?evento=<id>`.
3. **Encabezado:** eyebrow con el nombre del evento y su fecha, título "Participantes". Botones: **"Agregar participante"** (primario, amarillo, abre un modal con el formulario de nombre e identidad) e **"Importar"** (contorno, abre la importación del evento).
4. **Resumen de asistencia** (reemplaza las cuatro tarjetas): una sola franja con **"<presentes> de <total> llegaron"** en grande, una barra de avance presentes/total (tokens UNO, con `aria-valuenow`) y al lado los números chicos: Invitados, Presentes, Excluidos. Con 0 participantes muestra `Todavía nadie en la lista.`.
5. **Filtros y búsqueda:** Todos, Invitados, Presentes, Excluidos (el seleccionado en azul UNO, como ahora). Buscador `Buscar por nombre, identidad o boleto` (con debounce, como ahora). Al buscar un boleto exacto (`12` o `#012`) y encontrarlo, el resultado queda primero (lo hace el backend).
6. **Lista** (tabla en escritorio, tarjetas en el celular; orden por boleto):
   - **Boleto** `#012` (tres dígitos mínimo, `tabular-nums`, `font-black`), **Nombre** (`font-medium`), **Identidad** (`tabular-nums`).
   - **Asistencia**, la acción principal al pasar lista: si es invitado, botón **"Marcar presente"** (contorno, 44 px de alto); si es presente, la marca **"Presente"** con la hora (`7:42 p. m.`) y "por QR" si vino así, en `ok` sobre fondo suave, más un botón chico **"Deshacer"**. Cambia al instante (actualización optimista) y vuelve atrás con el error si falla. Toast `Marcado como presente` con la acción "Deshacer".
   - **Sorteo:** el switch de hoy pasa a significar **"Participa en las rifas"**. Encendido = participa (texto en `muted-foreground`). Al apagarlo se abre un diálogo **"Excluir del sorteo"** con el **motivo obligatorio** (3 a 200); al cancelar el switch vuelve a encendido. Excluido: "Excluido" con el motivo y la fecha debajo, y la fila con el fondo atenuado de ahora. Encenderlo lo incluye directo.
   - Menú ⋮: **Editar** (nombre e identidad; si la respuesta trae `warnings`, se muestran como toast informativo) y **Quitar de la lista** (diálogo `Se quita a <nombre> de la lista de este evento. Su boleto #012 no se vuelve a usar.`).
   - En el celular, la tarjeta pone el boleto grande a la izquierda y el botón "Marcar presente" a lo ancho: es la pantalla que usa el Admin en la puerta.
   - Estados vacíos: `Todavía nadie en la lista. Agregá participantes o importá una lista.` y `Nadie coincide con la búsqueda.`.
7. **Alta:** el modal reutiliza el formulario de ahora. `409` "Ya está en la lista" se muestra en el campo identidad. `warnings` (nombre conservado) como toast informativo.
8. **Importación por evento:** la de ahora, apuntando al evento elegido (`POST /api/eventos/:eventoId/participantes/importaciones` y el SSE nuevo). El título del modal dice `Importar a <evento>`. El resultado muestra agregados, ya estaban en la lista, inválidas y repetidas, con los avisos. Si hay una importación en curso de **otro** evento, el modal lo dice (`Hay una importación en curso en <evento>. Esperá a que termine.`) y muestra su barra. Al terminar se invalida la lista del evento importado.
9. **Mocks (MSW)** con los mismos ejemplos del contrato, incluido un presente por QR, un excluido y una importación con avisos.
10. **Pruebas:**
    - Unitarias: formato del boleto, elección del evento por defecto (próximo más cercano, anterior más reciente, ninguno).
    - De componente: selector de evento y URL, resumen, cada filtro, marcar y deshacer presente (optimista y con error), excluir con motivo obligatorio y cancelar, incluir, editar con `warnings`, quitar de la lista, alta con `409`, importación con un evento en curso de otro evento.
    - e2e contra la API real (`e2e/participantes.spec.ts`): crear un evento por API, agregar un participante, importar dos, pasar lista, excluir e incluir, quitar de la lista, y un caso en el celular de "Marcar presente". Todo se limpia al final con `e2e/helpers/cleanup.ts` (participantes y evento), aunque la prueba falle.

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. Nada de `any`. `EventSource` solo en `features/sse`.
- Mobile first: todo se puede hacer con el pulgar en 390 px; áreas táctiles de 44 px.
- Sin dependencias nuevas.
- No toques las pantallas públicas ni el registro (fase 3).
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
