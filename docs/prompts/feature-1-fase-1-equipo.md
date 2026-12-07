Armá un equipo de agentes (agent teams) para implementar la fase 1 (esqueleto) del backend y del frontend. Vos sos el líder.

# Documentos
Leé estos documentos antes de lanzar al equipo. Si este mensaje y una especificación se contradicen, manda la especificación.
- `docs/project-context.md`: contexto del proyecto.
- `docs/prompts/equipo-fullstack.md`: **el protocolo del equipo** (roles, contrato, ciclo por pantalla, mensajes y definición de terminado). Seguilo al pie de la letra.
- `docs/prompts/feature-1-fase-1-esqueleto.md`: especificación del backend.
- `docs/prompts/feature-1-fase-1-esqueleto-frontend.md`: especificación del frontend.

Repos:
- Backend: `C:/Users/galvarado/Documents/Proyectos/Proyectos-backend/album-backend` (tiene solo `docs/`).
- Frontend: `C:/Users/galvarado/Documents/Proyectos/Proyectos-frontend/album-frontend` (vacío).

# Equipo
Lanzá dos compañeros. A cada uno pasale **en su prompt de arranque** (no heredan esta conversación): la ruta absoluta de su repo, su especificación completa, el protocolo `equipo-fullstack.md` y el nombre del otro compañero para mandarle mensajes.

| Compañero | Repo | Especificación |
|---|---|---|
| **backend** | `album-backend` (no toca `docs/`, salvo `docs/api/contratos.md`) | `feature-1-fase-1-esqueleto.md` |
| **frontend** | `album-frontend` | `feature-1-fase-1-esqueleto-frontend.md` |

# Lista de tareas compartida
Creala antes de lanzar a los compañeros, con estas dependencias:

1. `backend: base del proyecto`: tareas 1 a 8 y 10 a 12 de su especificación.
2. `frontend: base del proyecto`: tareas 1 a 7, 9 y 11 de su especificación. Arranca en paralelo con la 1: no depende del backend.
3. `backend: health`: tareas 9 y 13 (contrato en `docs/api/contratos.md` → mensaje `CONTRATO health`) y las pruebas de la tarea 11. Depende de la 1.
4. `frontend: pantalla /estado`: tarea 8 y las pruebas de la tarea 10. Arranca con el `CONTRATO health`, trabaja con MSW y la integra contra la API real cuando llega el `LISTO health`.
5. `líder: verificación final`. Depende de todas.

**Orden sugerido para backend:** que publique el `CONTRATO health` apenas tenga el formato de respuesta definido, antes de terminar el resto de la base, así frontend no espera.

# Coordinación
- El ciclo de la pantalla `/estado` sigue el protocolo: `CONTRATO` → `OK` / `CAMBIO` → implementación en paralelo (frontend con MSW) → `LISTO` → integración → `INTEGRADO` / `BUG`.
- Si los compañeros no se ponen de acuerdo en dos vueltas, decidís vos según las especificaciones.
- Si un compañero queda trabado esperando al otro, revisá la lista de tareas y redistribuí el orden.
- Vos no escribís código de producto. Si algo de un repo está mal, se lo pedís a su dueño.

# Verificación final (vos)
1. Levantá PostgreSQL con el `docker-compose.yml` del backend y corré `pnpm db:migrate`.
2. En el backend: `pnpm typecheck`, `pnpm lint` y `pnpm test`.
3. Con el backend corriendo (`pnpm dev`), en el frontend: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` y `pnpm test:e2e`.
4. Si algo falla, mandale el error al dueño y esperá la corrección. Repetí hasta que todo pase.
5. Revisá las restricciones de las dos especificaciones:
   - Ninguna tabla, endpoint ni pantalla de negocio.
   - Nada de `any`.
   - Backend: ningún `process.env` fuera de `env.ts`, ningún módulo importa de otro que no sea `core`.
   - Frontend: ningún `fetch` fuera de `src/api/client.ts`, ningún color hex suelto en los componentes.
   - Nada modificado en `docs/` salvo `docs/api/contratos.md`.
   - Ningún `.env` con secretos reales en ninguno de los dos repos.
6. Confirmá que hubo un `INTEGRADO health`.

# Entregable final (OBLIGATORIO)
Un solo resumen en markdown que cubra los dos repos:
1. Qué desarrollaste (resumen ejecutivo).
2. Archivos creados o modificados (lista completa, separada por repo).
3. Reglas y decisiones técnicas que implementaste, incluidos los cambios de contrato que se negociaron.
4. Dependencias agregadas o efectos secundarios.
5. Qué falta o quedó pendiente (si aplica).

Incluí la salida final de los comandos de la verificación y el contenido de `docs/api/contratos.md`.

Este resumen lo voy a pasar a otra instancia para continuar.
