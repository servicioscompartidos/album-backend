# Objetivo
Crear el esqueleto del frontend `album-frontend`: una SPA con Vite, React y TypeScript, con el ruteo de todas las pantallas previstas (vacías), el tema de shadcn/ui con la marca UNO, el cliente HTTP que entiende `ApiResponse` / `ApiError`, mocks con MSW y la base de pruebas. **Esta fase no implementa ninguna pantalla de negocio.** La única pantalla real es `/estado`, que consume el health del backend y sirve para estrenar el ciclo de contrato entre los dos agentes.

# Contexto
- Antes de empezar, leé:
  - `album-backend/docs/project-context.md`: stack del frontend, rutas previstas, tabla de variables de shadcn, responsive, ambientes y convención de respuestas.
  - `album-backend/docs/prompts/equipo-fullstack.md`: cómo se consume la API y cómo te coordinás con el agente backend.
  - Los mockups `album-backend/docs/design/mockup.html` y `album-backend/docs/design/sorteo-bloques.html`, solo para tomar el look de los layouts (header público, sidebar de admin).
- La carpeta `C:/Users/galvarado/Documents/Proyectos/Proyectos-frontend/album-frontend` está vacía.
- Es la fase 1 de 5 de la feature "Base del proyecto y Core". El backend arma su esqueleto en paralelo (`docs/prompts/feature-1-fase-1-esqueleto.md`).
- En la fase 2 este proyecto se va a servir con nginx, que hace de proxy de `/api` hacia el backend. Por eso **toda llamada a la API usa rutas relativas `/api/...`**, sin URL base configurable.

# Tareas
1. **Proyecto:**
   - Vite + React + TypeScript en modo `strict`, Node 22.
   - **pnpm**, con `"packageManager": "pnpm@<versión>"` en `package.json` y `pnpm-lock.yaml` commiteado.
   - Scripts: `dev`, `build` (`tsc -b && vite build`), `preview`, `typecheck`, `lint`, `format`, `test` (vitest), `test:e2e` (Playwright).
   - ESLint (flat config + typescript-eslint + reglas de hooks de React) y Prettier.
   - Alias `@/` hacia `src/`.
2. **Proxy de desarrollo:** `vite.config.ts` manda `/api` a `http://localhost:3000` (o a `API_PROXY_TARGET` si está en el `.env`), sin cortar las conexiones largas (las va a usar SSE).
3. **Ruteo con TanStack Router** (file-based, con su plugin de Vite y el árbol de rutas generado):
   - Creá **todas** las rutas de la tabla del contexto del proyecto, cada una con su título y un texto "Próximamente". Usá los parámetros tipados (`$slug`, `$photoId`, `$id`, `$rifaId`).
   - Tres layouts:
     - **Público** (`/e/...`, `/f/...`): mobile first, header con el placeholder del logo UNO.
     - **Admin** (`/admin/...`, salvo `/admin/login`): `Sidebar` de shadcn en escritorio y `Sheet` en móvil, con los links a eventos, contactos y rifas.
     - **Sorteo** (`/sorteo/$rifaId`): pantalla completa, sin header ni sidebar.
   - Página 404 ("Esta página no existe") y un error boundary con un mensaje claro y un botón para reintentar.
   - La raíz `/` redirige a `/admin/eventos` por ahora (queda pendiente decidir qué va ahí, ver el contexto).
4. **TanStack Query:** un `QueryClient` con estas reglas:
   - No reintenta errores 4xx.
   - Reintenta hasta 3 veces los errores de red y los 5xx, con espera creciente.
   - Las devtools se cargan solo en desarrollo.
5. **Cliente HTTP** (`src/api/client.ts`), según las reglas del protocolo del equipo:
   - `apiGet`, `apiPost`, `apiPatch`, `apiPut` y `apiDelete`, que reciben la ruta relativa, el body opcional y **el esquema zod de `data`**, y devuelven `data` ya validado y tipado.
   - Siempre con `credentials: 'include'` y `Accept: application/json`.
   - Respuesta con `success: false` → lanza `ApiClientError` con `statusCode`, `title`, `message` y `data`.
   - Sin respuesta (red caída o timeout) → `ApiClientError` con `statusCode: 0`, `title: "Sin conexión"` y un mensaje que invite a reintentar.
   - Respuesta que no cumple el esquema → `ApiClientError` con `title: "Respuesta inesperada"`, y el detalle va a la consola solo en desarrollo.
   - Un helper `applyValidationErrors(error, setError)` que vuelca `data: [{ path, message }]` de un 400 en los campos de React Hook Form y devuelve `true` si pudo mapear alguno.
   - Un helper `toastApiError(error)` que muestra `title` y `message` con Sonner.
6. **shadcn/ui con la marca UNO:**
   - Inicializá shadcn y mapeá **todas** las variables de la tabla del contexto del proyecto (fondo, primary, secondary, muted, accent, destructive, border, input, ring, radius y sidebar).
   - Las variantes de `Button` usan `rounded-full`. `primary` es amarillo con texto azul-uno.
   - Tipografía: `Univers, "Helvetica Neue", Helvetica, Arial, sans-serif` (no se carga ningún archivo de fuente).
   - Agregá los componentes previstos en el contexto: `button`, `input`, `form`, `card`, `badge`, `dialog`, `alert-dialog`, `sheet`, `table`, `tabs`, `toggle-group`, `skeleton`, `progress`, `sonner`, `dropdown-menu` y `sidebar`.
   - El logo **nunca se redibuja**: usá un componente `LogoPlaceholder` (un rectángulo con el texto "UNO") hasta que tengamos el archivo oficial.
7. **Configuración de ambiente en tiempo de ejecución:**
   - La app lee `/config.json` al arrancar, con la forma `{ "env": "local" | "pruebas" | "prod" }`. En desarrollo lo sirve `public/config.json` con `env: "local"`. En la fase 2 lo va a servir nginx según el stack.
   - Si `env` es `pruebas`, se ve una franja fija arriba, **"Ambiente de pruebas"**, en todas las pantallas (incluida la de sorteo). Si es `local`, una franja chica "Local". En `prod`, nada.
   - Si `/config.json` no carga, la app sigue funcionando como `prod`.
8. **Pantalla `/estado`** (la pantalla de esta fase en el ciclo del protocolo):
   - Espera el `CONTRATO health` del backend y copia sus esquemas a `src/api/contracts/core.ts`.
   - Consulta `GET /api/health` y `GET /api/health/live` y muestra: "API en línea" o "API sin respuesta", el estado de la base ("ok" o "caída"), el uptime en formato legible y el ambiente de `/config.json`. Tiene un botón "Actualizar".
   - Estados de carga (Skeleton) y error (`ApiClientError` con su `title` y `message`).
   - Es pública y no aparece en ningún menú.
9. **MSW:** `src/mocks/` con los handlers del health tomados de los ejemplos del contrato (incluido el 503 de base caída). Se activan solo con `VITE_USE_MOCKS=true` y nunca entran al build de producción.
10. **Pruebas:**
    - **vitest + Testing Library + jsdom**, con MSW en modo node:
      - Cliente HTTP: éxito con `data` validado, `ApiError` del servidor, error de red, respuesta que no cumple el esquema.
      - `applyValidationErrors` mapea los `path` a los campos.
      - `/estado`: muestra "API en línea" con el health en 200 y "caída" con el 503.
      - La franja "Ambiente de pruebas" aparece solo con `env: "pruebas"`.
    - **Playwright**, solo Chromium, con un proyecto de móvil (390px) y uno de escritorio (1280px):
      - Smoke e2e: `/estado` muestra "API en línea" contra el backend real. Playwright levanta Vite solo; el backend tiene que estar corriendo (dejalo explicado en el README).
      - Una ruta inexistente muestra la página 404.
11. **Archivos del repo:** `.env.example` (`API_PROXY_TARGET`, `VITE_USE_MOCKS`), `.gitignore` (`node_modules`, `dist`, `.env*` salvo `.env.example`, reportes de Playwright) y un `README.md` con los requisitos, cómo levantarlo junto al backend, cómo usar los mocks y los scripts disponibles.

# Restricciones
- **No implementes** pantallas de negocio: registro, álbum, login y el resto quedan con "Próximamente".
- Prohibido usar `any`. `typecheck`, `lint`, `test` y `build` pasan sin errores.
- Ningún `fetch` fuera de `src/api/client.ts`.
- Colores solo a través de las variables del tema: nada de hex sueltos en los componentes.
- Sin texto blanco sobre amarillo ni sobre `#0087CC` (no cumplen contraste).
- Mobile first: cada layout se ve bien en 390px, 720px y 1100px. Controles táctiles de al menos 44px.
- No toques nada dentro de `album-backend`.
- Las dependencias se instalan en su última versión estable. No agregues librerías fuera de las mencionadas (React, Vite, TanStack Router, TanStack Query, React Hook Form, `@hookform/resolvers`, zod, Tailwind, shadcn/ui y sus dependencias, Sonner, MSW, vitest, Testing Library, Playwright) sin justificarlo en el resumen.

# Entregable final (OBLIGATORIO)
Al terminar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo).
2. Archivos creados o modificados (lista completa).
3. Reglas y decisiones técnicas que implementaste.
4. Dependencias agregadas o efectos secundarios.
5. Qué falta o quedó pendiente (si aplica).

Además, incluí la salida de `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` y `pnpm test:e2e`.

Este resumen lo voy a pasar a otra instancia para continuar.
