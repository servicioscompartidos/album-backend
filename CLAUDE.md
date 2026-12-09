# album

Plataforma para eventos internos de UNO: álbum de fotos en tiempo real y rifas. Dos repos:
- **Backend** (este): `C:/Users/galvarado/Documents/Proyectos/Proyectos-backend/album-backend`. Tiene todos los `docs/`.
- **Frontend:** `C:/Users/galvarado/Documents/Proyectos/Proyectos-frontend/album-frontend`.

## Para retomar
1. **`docs/roadmap.md`**: qué está hecho, qué sigue y los pendientes sueltos.
2. `docs/project-context.md`: alcance, dominio, reglas y decisiones pendientes. Manda sobre todo lo demás.
3. Lo que haga falta para la tarea:
   - `docs/prompts/`: las specs de cada fase (backend y frontend), el protocolo del equipo (`equipo-fullstack.md`) y cómo escribir specs (`docs/code-planner.md`).
   - `docs/api/contratos.md`: los contratos de la API.
   - `docs/frontend-arquitectura.md`: la arquitectura del frontend.
   - `docs/despliegue.md`: el despliegue.
   - `docs/design/`: los mockups y el diseño del registro.
4. `git log` en los dos repos.

## Cómo se trabaja
- **Planificar:** una feature tiene como máximo 5 fases. Se pregunta de a una decisión por vez y solo lo que no está en los docs. Después se escriben las specs en `docs/prompts/feature-N-fase-M-*.md` (backend y `-frontend`).
- **Implementar:** dos agentes en segundo plano, `backend` y `frontend`, que se coordinan por contrato siguiendo `docs/prompts/equipo-fullstack.md` (CONTRATO → OK/CAMBIO → LISTO → INTEGRADO/BUG). Claude es el líder: no escribe código de producto.
- **Cerrar la fase:**
  1. Verificación final en los dos repos: `typecheck`, `lint`, `test`, `build`, y `test:e2e` contra la API real salvo que el usuario diga lo contrario.
  2. Revisar las restricciones de la spec.
  3. Commit en `dev`.
  4. Actualizar `docs/roadmap.md`.
- **Producción:** se mergea `dev` en `main` **solo cuando el usuario lo pide**. El push a `main` dispara el CI/CD y el deploy (`docs/despliegue.md`). Después se sigue el run con `gh` (`"/c/Program Files/GitHub CLI/gh.exe"`). `dev` se prueba solo en local.
- Commits y push solo cuando el usuario lo pide.

## En esta máquina
- **Node 22 por el PATH** en cada comando: `export PATH="/c/Users/galvarado/AppData/Local/nvm/v22.22.0:$PATH";` (ahí está pnpm). Nunca `nvm use`: el Node global (18) lo usan otros proyectos. Scripts: `pnpm typecheck`, `pnpm lint`, `pnpm test` (sin `-s`).
- **PostgreSQL de album:** contenedor `album-backend-postgres`, puerto **5433** (`docker compose up -d` en este repo), con las bases `album_dev` y `album_test`. El 5432 y los contenedores de otros proyectos no se tocan.
- **Puertos:** backend en 3000 (`pnpm dev`) y frontend en 5173. Al terminar, se apaga el árbol del proceso (los watchers reinician al hijo).
- **e2e del login:** `E2E_ADMIN_USERNAME` y `E2E_ADMIN_PASSWORD` salen de `ADMIN_INITIAL_*` del `.env` del backend. No se escriben en el código ni se muestran. Límites del backend: 5 logins fallidos y 20 registros por minuto por IP.

## Reglas que no se discuten
- Todas las respuestas de la API con `ApiResponse` / `ApiError`. Nada de `any`. Nada de `process.env` fuera de `src/config/env.ts`. Un módulo solo importa de `core`.
- **Marca UNO:**
  - No se redibuja el logo: se usa la imagen oficial (`docs/design/registro/logo-uno-icono.jpg`).
  - Nada de texto blanco sobre amarillo (`#FFD100`) ni sobre azul acento (`#0087CC`).
  - Los colores salen de los tokens del tema, no de un hex en los componentes.
- Mobile first: el participante entra desde el celular.
- No se leen ni se extraen credenciales de git. Los secretos van en Portainer y en GitHub, nunca en el repo.
