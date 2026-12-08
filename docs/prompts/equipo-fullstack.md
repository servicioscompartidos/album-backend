# Protocolo del equipo backend + frontend

Este documento es fijo y vale para **todas las fases**. Cada prompt de fase dice qué pantallas y qué endpoints entran; este documento dice **cómo trabaja el equipo**. Si una fase dice otra cosa, manda la fase.

## Cómo arrancar la sesión
1. `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` tiene que estar activo (ya está en `~/.claude/settings.json`; reiniciá Claude Code si lo acabás de agregar).
2. Abrí Claude Code en el backend, sumando la carpeta del frontend:
   ```
   cd C:\Users\galvarado\Documents\Proyectos\Proyectos-backend\album-backend
   claude --add-dir C:\Users\galvarado\Documents\Proyectos\Proyectos-frontend\album-frontend
   ```
   Si el compañero frontend no puede escribir en su carpeta, cerrá la sesión y abrila desde `C:\Users\galvarado\Documents\Proyectos`, que contiene los dos repos.
3. Pegá el prompt de la fase. La sesión que lo recibe es el **líder**.

## Roles

| Quién | Es dueño de | Hace |
|---|---|---|
| **Líder** (la sesión principal) | `album-backend/docs/**`, salvo `docs/api/` | Lee la especificación, arma la lista de tareas compartida, lanza a los dos compañeros, destraba desacuerdos, corre la verificación final y escribe el resumen. **No escribe código de producto.** |
| **backend** | Todo `album-backend` salvo `docs/`, más `album-backend/docs/api/contratos.md` | Diseña y publica el contrato de cada endpoint, lo implementa con sus pruebas y avisa cuando está listo. |
| **frontend** | Todo `album-frontend` | Revisa cada contrato, construye la pantalla contra el contrato (con mocks) mientras el backend implementa, y después la integra contra la API real. |

**Nadie edita archivos de otro.** Si alguien necesita un cambio en un archivo ajeno, se lo pide al dueño por mensaje.

## El contrato
- Vive en `album-backend/docs/api/contratos.md`, **una sección por pantalla**, en el orden de las fases. Solo lo edita backend.
- Cada endpoint de la sección dice:
  - Método y ruta, quién puede llamarlo (público, participante, Admin) y cómo se autentica (cookie, token de dispositivo).
  - Params, query y body: el **esquema zod copiado textual** del `validators.ts` del backend.
  - Respuesta de éxito: status y la forma de `data` (con un ejemplo JSON completo del `ApiResponse`).
  - Errores posibles: status, `title` y cuándo ocurren. Para el 400 de validación, qué `path` pueden venir en `data`.
  - Si emite eventos de tiempo real: nombre del evento y su payload.
- Todas las respuestas siguen la convención `ApiResponse` / `ApiError` del contexto del proyecto. El contrato no la repite: solo describe `data`.
- En el frontend, los esquemas zod del contrato se copian a `src/schemas/<modulo>/`, con un comentario que diga de qué sección del contrato salen. Se usan para tipar las respuestas y como resolver de React Hook Form. Si el contrato cambia, frontend actualiza la copia.

## El ciclo de cada pantalla
El líder crea en la lista de tareas compartida, por cada pantalla de la fase, dos tareas: `backend: <pantalla>` y `frontend: <pantalla>`. Después cada pantalla pasa por estos pasos, con estos mensajes:

1. **backend → frontend: `CONTRATO <pantalla>`.** backend escribe la sección del contrato **antes de implementar** y avisa, con el link a la sección.
2. **frontend → backend: `OK <pantalla>`** o **`CAMBIO <pantalla>: <qué y por qué>`.** frontend revisa el contrato contra la pantalla del mockup (`docs/design/`): que estén todos los datos que la pantalla muestra, los estados vacíos, la paginación y los errores que tiene que mostrar. Si pide un cambio, backend actualiza el contrato y vuelve al paso 1. Máximo dos vueltas; si no se ponen de acuerdo, decide el líder.
3. **Los dos en paralelo:**
   - backend implementa el endpoint con sus pruebas (vitest + supertest contra la base de pruebas).
   - frontend construye la pantalla contra el contrato, con **MSW** en desarrollo: los handlers de `src/mocks/` devuelven los ejemplos del contrato, incluidos los errores. Los mocks se prenden solo con `VITE_USE_MOCKS=true`.
4. **backend → frontend: `LISTO <pantalla>`.** Cuando las pruebas pasan. Incluye cómo probarlo a mano (un `curl` por endpoint) y los datos de prueba que necesita (por ejemplo, el usuario admin de desarrollo).
5. **frontend integra** contra la API real (backend en `localhost:3000`, frontend en `localhost:5173` con el proxy de Vite, sin mocks) y responde:
   - **`INTEGRADO <pantalla>`** si el flujo completo funciona, o
   - **`BUG <método> <ruta>: esperado <x>, recibido <y>`**, con el request y la respuesta reales. backend corrige y vuelve a mandar `LISTO`. Si el bug es del frontend, lo corrige frontend sin avisar.
6. Con `INTEGRADO`, cada uno marca su tarea como completa.

**Cambiar un contrato ya aceptado:** solo con `CAMBIO DE CONTRATO <pantalla>: <qué>` y el `OK` del otro. backend actualiza `contratos.md` y frontend actualiza la copia de los esquemas y los mocks. Nunca se cambia la forma de una respuesta sin este paso.

Mientras una pantalla espera respuesta, cada uno avanza con la siguiente: no hace falta bloquearse.

## Reglas del frontend para consumir la API
La arquitectura completa está en `docs/frontend-arquitectura.md`. Lo esencial:
- Una sola instancia de Axios (`src/features/axios/`) para todo: `baseURL: '/api'`, `withCredentials: true` y el token de dispositivo del participante en `X-Device-Token`. Ningún componente llama a Axios directo: siempre `routes` → `pages` → `queries`/`mutation` → `services` → Axios.
- Los services devuelven el `data` del `ApiResponse`. Los errores se muestran con los toasts globales de TanStack Query (`title` y `message`), salvo `meta: { showToast: false }`.
- Los formularios mapean un 400 de validación a los campos con `setError(path, { message })` (un solo helper, `applyValidationErrors`).
- Un 401 en una ruta del Admin abre el modal "Sesión expirada"; en una ruta del evento, borra el registro del teléfono y manda al registro de la raíz (`/`).
- Las query keys viven en los `queryOptions` de `src/queries/<modulo>/`.

## Definición de terminado de una pantalla
- El contrato está en `contratos.md` y la copia del frontend coincide.
- backend: endpoints implementados, pruebas de éxito y de cada error del contrato, `pnpm typecheck`, `pnpm lint` y `pnpm test` pasan.
- frontend: la pantalla sigue el mockup en 390px, 720px y 1100px, con estados de carga (Skeleton), vacío y error. Tiene pruebas de componentes (vitest + Testing Library) y una **prueba e2e de humo con Playwright** del camino feliz contra la API real. `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` pasan.
- Se intercambió el mensaje `INTEGRADO`.

## Verificación final del líder
1. Con los dos servidores levantados y la base de Docker arriba, corré en cada repo `pnpm typecheck`, `pnpm lint`, `pnpm test` y, en el frontend, `pnpm build` y `pnpm test:e2e`.
2. Si algo falla, mandale el error al dueño y esperá la corrección. Repetí hasta que todo pase.
3. Revisá las restricciones de la fase y las del contexto del proyecto (módulos, sin `any`, sin `process.env` fuera de `env.ts`, sin secretos en el repo).
4. Revisá que cada pantalla de la fase tenga su `INTEGRADO`.
