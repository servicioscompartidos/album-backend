# Objetivo
Pantalla `/admin/contactos`: lista con resumen, búsqueda, filtro y paginación; alta, edición, desactivar, reactivar y eliminar; e **importación de Excel o CSV con una barra de avance** que sigue el procesamiento del servidor por SSE.

# Contexto
- Leé `docs/project-context.md` (funcionalidad 1 "Lista de contactos", "Dominio > Core > Contacto", diseño y componentes previstos), `docs/frontend-arquitectura.md` (capas, errores por status, modal 401) y `docs/prompts/equipo-fullstack.md` (el protocolo con backend).
- Es la **fase 5 de 5** de la feature "Base del proyecto y Core". Hoy `/admin/contactos` muestra "Próximamente" dentro del panel del Admin (`admin-layout.tsx`, con el `requireAdmin` de la fase 3).
- Diseño: la vista "Contactos" de `docs/design/sorteo-bloques.html` (resumen arriba, formulario de alta en línea, filtro Todos/Activos/Desactivados, búsqueda, tabla con Nombre, Identidad, Estado y Motivo). **Sin la columna "#"**: el número de participante es de cada rifa (feature 3). Búsqueda: placeholder "Buscar por nombre o identidad".
- El contrato lo publica backend en `docs/api/contratos.md` ("Fase 5: contactos del Admin") con `CONTRATO contactos`. Mientras llega, armá las pantallas, la lectura del archivo y los mocks con lo que dice esta spec.

# Tareas
1. **Capas** según el contrato: `schemas/contacts/` (formulario con los mismos esquemas de nombre e identidad del registro, sin duplicar la regla), `types/contacts/`, `services/contacts/contacts.service.ts` (`list`, `create`, `update`, `deactivate`, `reactivate`, `remove`, `startImport`, `getImport`), `queries/contacts/` (`contactsListOptions(params)` con `placeholderData: keepPreviousData`) y `mutation/contacts/*`. Cada mutación invalida la lista (y con ella el resumen).
2. **Estado de la lista en la URL:** `/admin/contactos` valida con zod los search params `buscar`, `estado` (`todos` | `activos` | `desactivados`) y `pagina`. La búsqueda tiene debounce de 300 ms y vuelve a la página 1; cambiar el filtro también.
3. **Pantalla** (`pages/admin/contactos-page.tsx` o el patrón que ya use el panel):
   - **Resumen**: Total, Activos, Desactivados y "Por ganar un premio", del `resumen` de la API.
   - **Alta en línea**: Nombre e Identidad (con la máscara `0000-0000-00000` del registro, reutilizada) y "Agregar contacto". `409` de identidad repetida y `400` en el campo (`applyValidationErrors`). Al crear: Sonner "Contacto agregado" y se limpia el formulario.
   - **Filtro** con `ToggleGroup`/`Tabs` y **búsqueda**.
   - **Tabla** (el `Table` de shadcn que ya está; la paginación y el filtro son del servidor, no hace falta TanStack Table): Nombre, Identidad, Estado (`Badge`: activo / desactivado, y el de premio distinto), Motivo con la fecha, y un `DropdownMenu` de acciones: Editar, Desactivar o Reactivar, Eliminar. **En móvil las filas pasan a tarjetas** (mobile first).
   - Paginación abajo: anterior / siguiente y "Página 2 de 14 · 683 contactos". Estados de carga (`Skeleton`), vacío ("Todavía no hay contactos. Agregá uno o importá una lista.") y sin resultados de búsqueda.
4. **Acciones:**
   - **Editar** en un `Dialog` (en móvil, `Sheet`) con nombre e identidad; `409`/`400` en el campo; `404` → Sonner con el `message` y se refresca la lista.
   - **Desactivar**: directo, Sonner "Contacto desactivado".
   - **Reactivar**: si el contacto es `premio`, primero un `AlertDialog` con el motivo ("Ana Pérez ganó [motivo]. Si lo reactivás, vuelve a entrar en los sorteos.") y después manda `confirmar: true`. Si la API igual responde `409` con `requiereConfirmacion`, abrí ese mismo diálogo.
   - **Eliminar**: `AlertDialog` "¿Eliminar a Ana Pérez? Se borra de la lista y su teléfono tiene que volver a registrarse." El `409` (tiene premio) se muestra con su `title` y `message` y ofrece "Desactivar" en su lugar.
5. **Importar** (botón "Importar" junto al título, abre un `Dialog`/`Sheet`):
   - Acepta `.xlsx` y `.csv` (máx. 10 MB). Link **"Descargar plantilla"**: un CSV generado en el navegador con BOM UTF-8, encabezados `Nombre,Identidad` y una fila de ejemplo.
   - **Lectura en el navegador** con dos dependencias nuevas: `read-excel-file` (xlsx) y `papaparse` (csv, con detección del separador: Excel en español exporta con `;`). No uses `xlsx` (SheetJS) de npm: esa versión tiene vulnerabilidades sin arreglar. Cargalas con `import()` dinámico solo al importar.
   - La primera fila son los encabezados: buscá las columnas **Nombre** e **Identidad** sin distinguir mayúsculas, tildes ni espacios (en cualquier orden, con otras columnas que se ignoran). Si falta alguna: error en el diálogo "El archivo tiene que tener las columnas Nombre e Identidad." y no se manda nada.
   - Cada fila sale como `{ fila, name, identidad }` con `fila` = número de fila de la planilla (encabezado = 1). Se ignoran las filas totalmente vacías. **Identidad leída como número de Excel:** convertila a texto sin decimales ni notación científica y, si quedó con 12 dígitos, completá el 0 de adelante (Excel le saca el 0 a `0801…`). El resto de la validación la hace el backend.
   - Más de 50.000 filas: error antes de mandar.
   - **Barra de avance** (`Progress`) con etapas y texto debajo:
     1. "Leyendo el archivo…" (indeterminada).
     2. "Subiendo…" con el porcentaje de `onUploadProgress` de Axios (pasale un timeout propio, más largo que los 10 s por defecto).
     3. "Importando… 12.500 de 40.000" con `procesadas / total` de los eventos `progreso` del SSE.
     4. Resultado (evento `fin`): el `message` de la API, los conteos (agregados, ya existían, salteadas) y, si hay `warnings`, una lista con scroll (Fila, Identidad, Motivo), "y N más" si vino `avisosOmitidos`, y "Descargar avisos (CSV)". Botón "Listo", que invalida la lista.
   - **SSE**: un helper en `src/features/sse/` (no un `fetch`; usa `EventSource`, mismo origen, la cookie viaja sola) que abre `/api/contactos/importaciones/:id/eventos`, parsea el `data` de cada evento con zod (`progreso`, `fin`, `fallo`), **cierra el `EventSource` al recibir `fin` o `fallo`** (si no, se reconecta solo) y al desmontar. Si el `EventSource` queda `CLOSED` por un error, pedí `getImport(id)` por Axios: si respondió, mostrá ese estado y volvé a abrir el stream si sigue `procesando`; un `401` pasa por el interceptor y muestra el modal de sesión expirada, y un `404` muestra "La importación ya no está disponible. Revisá la lista: lo importado quedó guardado.".
   - **`409` "Importación en curso"**: tomá el `id` del `data` y engancháte a esa importación (con su barra) en lugar de mostrar un error.
   - El diálogo **se puede cerrar** mientras importa: la importación sigue en el servidor. El `id` en curso queda en un store de Zustand en memoria (sin `persist`); al volver a abrir el diálogo se reengancha, y mientras tanto el botón dice "Importando… 45 %".
   - `fallo`: alerta con `title` y `message`, aclarando que lo agregado hasta ese momento quedó guardado.
6. **MSW:** handlers de `contacts` con los ejemplos del contrato (lista con paginación, búsqueda y filtro sobre datos en memoria; alta, edición, desactivar, reactivar con confirmación, eliminar con un caso `409`; importación `202` y `409`, y el stream con `sse` de MSW emitiendo varios `progreso` y un `fin`).
7. **Pruebas:**
   - Unitarias: lectura de encabezados (orden distinto, tildes y mayúsculas, columna faltante); fila vacía ignorada; identidad numérica de 12 dígitos completada con el 0; `fila` correcta; CSV con `;` y con `,`; límite de 50.000 filas; la plantilla trae BOM y encabezados.
   - Componente: el resumen y la tabla con los datos del mock; búsqueda con debounce actualiza la URL y vuelve a la página 1; `409` del alta en el campo identidad; reactivar un ganador pide confirmación; eliminar con `409` ofrece desactivar; la barra pasa por "Importando… x de y" y muestra el resultado con los avisos; `409` en curso se engancha; el helper SSE cierra el `EventSource` al `fin` (con un `EventSource` falso en jsdom).
   - e2e contra la API real (identidades aleatorias válidas por corrida): agregar un contacto, buscarlo, editarlo, desactivarlo, reactivarlo y eliminarlo; importar un CSV generado en la prueba con filas válidas, una inválida y una repetida, ver la barra y el resultado con 2 avisos, y encontrar los importados con la búsqueda. Los e2e anteriores siguen en verde.

# Restricciones
- Las de la arquitectura: ningún componente llama a Axios ni a `EventSource` directo (solo a través de `services` y `features/sse`); nada de `fetch` fuera de `features/axios` (salvo `/config.json`); nada de `any`; ningún color hex suelto (tokens del tema); nada de texto blanco sobre amarillo ni sobre `azul-acento`; no redibujes el logo UNO.
- Mobile first: la pantalla tiene que poder usarse en 390 px (tarjetas, `Sheet`, acciones al alcance del pulgar).
- No implementes nada de Rifas (número de participante, ganadores) ni de eventos.
- Dependencias nuevas: solo `read-excel-file` y `papaparse` (y `@types/papaparse`).
- No toques `nginx/` (el proxy de `/api` ya está preparado para SSE y acepta 25 MB), `compose.deploy.yaml`, el `Dockerfile` ni los workflows.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` y `pnpm test:e2e` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
