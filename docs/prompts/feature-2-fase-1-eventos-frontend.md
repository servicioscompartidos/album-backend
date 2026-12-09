# Objetivo
El panel del Admin con los colores de la marca UNO (sidebar azul UNO, el amarillo para el ítem activo y el logo oficial), el ítem "Contactos" renombrado a **"Participantes"**, y la pantalla `/admin/eventos`: lista, crear, editar, eliminar y el QR del evento para descargar.

# Contexto
- Leé `docs/project-context.md` (sobre todo "Descripción", "Dominio > Core > Evento", la tabla de variables de shadcn y "Reglas que no se discuten" del `CLAUDE.md`), `docs/frontend-arquitectura.md` y `docs/prompts/equipo-fullstack.md` (el protocolo con backend).
- **Cambio de modelo (2026-12-09):** el centro es el evento y su lista de participantes (la lista de asistencia). Esta es la **fase 1 de 3** de la feature 2 "Eventos y participantes". La fase 2 convierte la pantalla de contactos en la lista de participantes **de un evento**; acá solo se renombra.
- Hoy el sidebar del panel es casi negro (`--sidebar: uno-noche`), el logo es `LogoPlaceholder` y `/admin/eventos` muestra "Próximamente".
- El logo oficial ya está en `public/images/registro/logo-uno-icono.jpg` y lo usa `LogoUnoBadge` (`src/components/registro/glass-card.tsx`): el ícono en un recuadro blanco con esquinas redondeadas. **No se redibuja el logo.**
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 2, fase 1: eventos") con `CONTRATO eventos`. Mientras llega, armá la marca, la pantalla y los mocks con lo que dice la spec del backend (`docs/prompts/feature-2-fase-1-eventos.md`).

# Tareas
1. **Marca del panel:**
   - Tokens del sidebar en `src/index.css`: `--sidebar: azul-uno`, `--sidebar-foreground: blanco`, `--sidebar-primary: amarillo` con `--sidebar-primary-foreground: azul-uno` (el ítem activo), `--sidebar-accent: azul-medio` con `--sidebar-accent-foreground: blanco` (hover), `--sidebar-border: azul-medio`, `--sidebar-ring: amarillo` (foco visible sobre azul). Nada de texto blanco sobre amarillo ni sobre `azul-acento`.
   - El ítem activo del menú se ve **amarillo con texto azul UNO**; el resto, texto blanco sobre azul. El foco de teclado se ve.
   - **Logo oficial:** mové `LogoUnoBadge` a un componente compartido (`src/components/brand/logo-uno.tsx`), usalo en el header del sidebar, en el header móvil del panel y en `public-layout.tsx`, y **borrá `LogoPlaceholder`**. El `alt` es "UNO".
   - Revisá las pantallas del panel (contactos y eventos) y los componentes que usan (`Button`, `Badge`, `Table`, `Tabs`/`ToggleGroup`, `Progress`, diálogos): que todos los colores salgan de los tokens UNO y que los estados (activo, desactivado, error, éxito) usen la paleta (`ok`, `error`, `hielo`, `azul-medio`). Ningún hex en componentes.
2. **"Contactos" → "Participantes":** el ítem del sidebar se llama **Participantes** (orden: Eventos, Participantes, Rifas) y la ruta pasa a **`/admin/participantes`** (con los mismos search params). `/admin/contactos` redirige a `/admin/participantes` conservando la búsqueda. El título de la pantalla dice "Participantes". El resto de la pantalla no cambia en esta fase (la fase 2 la hace por evento). Actualizá las pruebas y los e2e que usan la ruta vieja.
3. **Capas** según el contrato: `schemas/events/` (formulario con la misma validación del backend, slug opcional), `types/events/`, `services/events/events.service.ts` (`list`, `get`, `create`, `update`, `remove`, `downloadQr`), `queries/events/` y `mutation/events/*` (cada mutación invalida la lista).
4. **Pantalla `/admin/eventos`** (`pages/eventos-page.tsx`):
   - Título "Eventos" y botón primario **"Nuevo evento"**.
   - Lista del más reciente al más viejo: nombre, fecha (en español, `formatDate`), descripción corta y la URL pública (`/evento/slug`). En escritorio, tabla; **en móvil, tarjetas**. Estados: carga (`Skeleton`), vacío ("Todavía no hay eventos. Creá el primero para armar su lista de participantes.") y error.
   - Acciones por evento (`DropdownMenu`): **QR**, **Editar**, **Copiar enlace**, **Eliminar**.
5. **Crear y editar** en el `ResponsiveModal` de la fase 5 (Dialog en escritorio, Sheet en móvil): Nombre, Fecha (input `date`), Descripción (opcional, textarea) y **Dirección** (slug, opcional al crear): mientras se escribe el nombre se muestra la vista previa de la URL con el slug que se generaría (misma regla que el backend: minúsculas, sin tildes, guiones), y el Admin puede escribir uno propio. `400` y `409` (`path: ['slug']`) en el campo con `applyValidationErrors`. **Al editar el slug** se muestra un aviso antes de guardar: "Si cambiás la dirección, los QR impresos dejan de funcionar." y, al guardar, el `warnings` de la API en un Sonner.
6. **QR del evento** (modal): el nombre, la URL con un botón "Copiar enlace", la imagen del QR (pedida por el service con Axios como `blob`, mostrada con `URL.createObjectURL` y liberada al cerrar) y dos botones: **"Descargar PNG"** y **"Descargar SVG"** (con el nombre de archivo del `Content-Disposition`). Un `401` pasa por el interceptor (modal de sesión expirada).
7. **Eliminar:** `AlertDialog` "¿Eliminar «Fiesta de fin de año»? Se borra el evento y su dirección deja de funcionar." El `409` se muestra con su `title` y `message`.
8. **MSW:** handlers de `events` con los ejemplos del contrato (lista, crear con slug generado y `409`, editar con `warnings`, eliminar con un caso `409`, QR devolviendo un PNG chico de prueba).
9. **Pruebas:**
   - Unitarias: la vista previa del slug (`"Fiesta de Fin de Año 2026"` → `fiesta-de-fin-de-ano-2026`, `ñ`, espacios y símbolos); validación del formulario.
   - Componente: lista y vacío; crear con el slug generado; `409` del slug en el campo; editar el slug muestra el aviso y el Sonner del `warnings`; eliminar con `409`; el modal del QR muestra la imagen y los dos botones; el sidebar marca "Participantes" activo en `/admin/participantes` y `/admin/contactos` redirige.
   - e2e contra la API real (nombres únicos por corrida): crear un evento, verlo en la lista, abrir su QR y descargar el PNG (verificar que se descarga un archivo `.png`), editar la fecha, eliminarlo. El e2e de contactos pasa por la ruta nueva. Los e2e anteriores siguen en verde.
   - Revisá el panel en 390, 720 y 1100 px y confirmá a ojo el contraste del sidebar (ítem activo amarillo con texto azul UNO).

# Restricciones
- Las de la arquitectura: ningún componente llama a Axios directo; nada de `fetch` fuera de `features/axios` (salvo `/config.json`); nada de `any`; ningún color hex suelto (tokens del tema); nada de texto blanco sobre amarillo ni sobre `azul-acento`; no redibujes el logo UNO (usá la imagen oficial).
- Mobile first: todo usable en 390 px, controles de al menos 44 px.
- No conviertas todavía la pantalla de participantes en una lista por evento (fase 2) ni hagas `/evento/$slug` (fase 3).
- Sin dependencias nuevas (el QR lo genera el backend).
- No toques `nginx/`, `compose.deploy.yaml`, el `Dockerfile` ni los workflows.
- **No hagas commits ni push.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` y `pnpm test:e2e` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
