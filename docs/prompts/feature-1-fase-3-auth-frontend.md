# Objetivo
Pasar el frontend a la arquitectura de `docs/frontend-arquitectura.md` y, sobre ella, construir el login del Admin: la pantalla `/admin/login`, la protección de las rutas de gestión, "Cerrar sesión" y el modal de "Sesión expirada".

# Contexto
- Leé `docs/project-context.md`, **`docs/frontend-arquitectura.md`** (manda sobre la estructura actual del frontend) y `docs/prompts/equipo-fullstack.md` (el protocolo con backend).
- Es la **fase 3 de 5** de la feature "Base del proyecto y Core". La fase 1 armó el frontend con otra estructura (`src/api/client.ts` con `fetch`, `src/api/core/*`, `src/router.ts`, `src/app.tsx`) y la pantalla `/estado`; la fase 2, el despliegue (nginx, `/config.json`, banner de ambiente).
- **Hay un solo rol de gestión: Admin.** No hay Operador ni menús por rol.
- La sesión del Admin es una **cookie `httpOnly` de 12 h** que pone el backend: el frontend **nunca ve el token**. Sabe si hay sesión preguntando `GET /api/auth/me`.
- El contrato de los endpoints lo publica backend en `docs/api/contratos.md` ("Fase 3: autenticación") con el mensaje `CONTRATO login`. Hasta que llegue, trabajá en la migración (parte A).

# Tareas

## Parte A: migración a la arquitectura (sin cambiar lo que se ve)
1. Agregá `axios`, `zustand` y `@tanstack/react-router-devtools`.
2. Creá `src/features/axios/` (instancia `api` con `baseURL: '/api'`, `withCredentials: true`, timeout 10 s, tipos `ApiResponse` y `ValidationIssue`, helper `applyValidationErrors`), `src/features/tanstack-query/` (QueryClient con toasts globales y `meta.showToast`, devtools) y `src/features/tanstack-router/` (router con `context: { queryClient }`, Pending/NotFound/Error, devtools). Lo de `src/api/client.ts`, `error-helpers.ts`, `query-client.ts` y `src/router.ts` se mueve ahí; `src/api/` desaparece.
3. `/estado` pasa a las capas: `schemas/core/health.schema.ts` (copia del contrato), `types/core/`, `services/core/health.service.ts`, `queries/core/health.queries.ts` y `pages/estado-page.tsx`. Misma UI y mismos estados que hoy.
4. `main.tsx` como único entry (se borra `app.tsx`). Se conservan el banner de ambiente, `/config.json`, el tema UNO, MSW (`VITE_USE_MOCKS=true`) y las rutas actuales.
5. Las pruebas de la fase 1 (unitarias y e2e) se adaptan a la nueva estructura y **siguen en verde** antes de empezar la parte B.

## Parte B: login del Admin
6. **Esquemas y capas** (`schemas/auth`, `types/auth`, `services/auth/auth.service.ts` con `login`, `logout` y `me`, `queries/auth/auth.queries.ts` con `meOptions()` —`retry: false`, `meta: { showToast: false }`—, `mutation/auth/login.mutation.ts` y `logout.mutation.ts`). Todo según el contrato.
7. **Stores** (`src/store/`): `auth.store` (el admin logueado, sin persistir), `modal-unauthorized.store`, y el modal `components/modal-401/` ("Sesión expirada" / "Tu sesión terminó. Iniciá sesión nuevamente." / botón "Aceptar" → limpia la caché de Query y el store, y va a `/admin/login?redirect=<ruta actual>`). El interceptor de Axios abre el modal ante un `401` de cualquier endpoint de gestión, **salvo** `/auth/login` y `/auth/me`.
8. **Pantalla `/admin/login`** (fuera del layout del panel, mobile first, marca UNO como la pantalla actual: fondo `brand`, logo):
   - Tarjeta con "Ingresar", campos **Usuario** y **Contraseña** (con botón para mostrar u ocultar la contraseña, `autocomplete="username"` y `"current-password"`), botón primario "Iniciar sesión" que pasa a "Ingresando…" y se deshabilita mientras espera.
   - Validación local: los dos campos obligatorios ("Escribí tu usuario", "Escribí tu contraseña").
   - Errores de la API **dentro de la tarjeta**, no como toast (`meta: { showToast: false }`): `401` → alerta con `title` y `message`; `429` → alerta con `title` y `message`; `400` → a los campos con `applyValidationErrors`. Sin conexión → alerta "Sin conexión".
   - Éxito: guarda el admin en el store, invalida `meOptions` y navega al `redirect` de la URL (solo si es una ruta interna que empieza con `/admin` o `/sorteo`) o a `/admin/eventos`.
   - Si ya hay sesión al entrar, redirige igual (en `beforeLoad`, con `ensureQueryData(meOptions())`).
9. **Rutas protegidas:** `beforeLoad` en `/admin/_panel` y `/_sorteo` con `ensureQueryData(meOptions())`; ante un `401`, `redirect({ to: '/admin/login', search: { redirect: location.href } })`. `/admin/login` valida su search param `redirect` con zod (opcional).
10. **Panel:** en el pie del sidebar (y en el `Sheet` en móvil), el nombre del admin y "Cerrar sesión" (con ícono). Al cerrar: `POST /api/auth/logout`, `queryClient.clear()`, limpiar el store y navegar a `/admin/login`.
11. **MSW:** handlers de `auth` con los ejemplos del contrato (login ok / 401 / 429, me ok / 401, logout). En modo mocks, el login válido es el del ejemplo del contrato.
12. **Pruebas:**
    - Unitarias (Testing Library + MSW): validación local; `401` y `429` muestran la alerta con `title` y `message`; éxito navega a `redirect` y a `/admin/eventos` sin él; un `redirect` externo (`https://…`) se ignora; el guard manda a `/admin/login?redirect=…` sin sesión; "Cerrar sesión" llama a logout y va al login; el modal 401 aparece ante un `401` de un endpoint de gestión y no ante el de `/auth/me`.
    - e2e (Playwright, contra la API real con el admin de desarrollo del `.env` del backend): entrar a `/admin/eventos` sin sesión lleva al login; login con clave mala muestra el error; login correcto vuelve a `/admin/eventos`; recargar mantiene la sesión; "Cerrar sesión" vuelve al login y `/admin/eventos` vuelve a pedirlo. Las credenciales se leen de variables de entorno del e2e (`E2E_ADMIN_USERNAME`, `E2E_ADMIN_PASSWORD`), nunca escritas en el código.

# Restricciones
- Ningún componente llama a Axios directo: `routes` → `pages` → `queries`/`mutation` → `services` → `features/axios`. Nada de `fetch` fuera de `features/axios` (salvo `/config.json`, como hoy).
- Nada de tokens en `localStorage`/`sessionStorage`: la sesión es la cookie. Sin Basic Auth ni variables `VITE_*` con claves.
- Nada de `any`. Ningún color hex suelto en los componentes (variables del tema UNO). Nada de texto blanco sobre amarillo (`#FFD100`) ni sobre `azul-acento` (`#0087CC`). No redibujes el logo UNO (se sigue usando `LogoPlaceholder`).
- No implementes el registro del participante ni el guard de las rutas `/e/$slug/*`: son de la feature 2 (el `participant.store` tampoco va en esta fase).
- No toques `nginx/`, `compose.deploy.yaml`, el `Dockerfile` ni los workflows.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` y `pnpm test:e2e` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
