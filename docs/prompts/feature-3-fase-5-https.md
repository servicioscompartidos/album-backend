# Objetivo
Dejar el backend listo para publicarse en `https://momentos-que-nos-unen.uno-ca.com`, detrás del proxy con certificado de TI. Hay que hacer tres cosas: probar que la cookie del Admin sale `Secure` y que los límites cuentan **la IP real de cada teléfono**, hacer configurable el límite de registros (en el evento muchos teléfonos salen por la misma IP pública) y apagar el servidor de forma ordenada, cerrando los streams SSE y los ZIP en curso.

# Contexto
- Leé `docs/project-context.md` ("Arquitectura" y "Decisiones pendientes > Acceso y HTTPS"), `docs/despliegue.md` y `docs/prompts/equipo-fullstack.md`.
- Es la **fase 5 de 5** de la feature 3 "Fotos". La cadena en producción va a ser: **teléfono → proxy de TI (HTTPS) → nginx del frontend (`:10076`) → backend (`:3000`)**.
- **Lo que ya está:**
  - `TRUST_PROXY: '1'` fijo en `compose.deploy.yaml` (`app.set('trust proxy', …)`);
  - la cookie usa `secure: req.secure` (`src/modules/core/session.ts`);
  - el SSE manda `: ping` cada 15 s y `X-Accel-Buffering: no`;
  - `src/server.ts` ya tiene un apagado con `server.close()`, pero los streams SSE abiertos no terminan nunca, así que espera hasta el `forceExit` de 10 s.
- **Reparto con frontend:** el nginx del frontend (fase 5 del frontend, `docs/prompts/feature-3-fase-5-https-frontend.md`) va a aceptar `X-Forwarded-For` y `X-Forwarded-Proto` **solo del proxy de TI**. Al backend le pasa la IP real del teléfono en `X-Forwarded-For` (un solo valor, reemplazado, no agregado) y `https` en `X-Forwarded-Proto`. Por eso **`TRUST_PROXY` sigue en `1`**, porque el backend solo confía en el nginx.
- **Decisiones (2026-12-11):** el dominio es `https://momentos-que-nos-unen.uno-ca.com`. El límite de registros es configurable porque en el evento muchos teléfonos pueden salir por la misma IP pública (el wifi de la empresa con NAT).

# Tareas
1. **Límite de registros configurable:** `REGISTRO_MAX_POR_MINUTO` en `src/config/env.ts`.
   - Entero de 1 a 10000, con default `20` (el valor actual).
   - Lo usa el limitador de `POST /api/participantes/registro`.
   - En `compose.deploy.yaml`, en la configuración compartida, pasalo como `${REGISTRO_MAX_POR_MINUTO:-20}`.
   - Agregalo a `.env.deploy.example` y a `.env.example` con un comentario.
   - El límite de logins fallidos del Admin (5 por minuto) no cambia.
2. **Pruebas de proxy** (supertest, con `trust proxy` en `1` como en producción):
   - Con `X-Forwarded-Proto: https`, el `Set-Cookie` del login y del registro lleva `Secure`. Con `http` o sin el header, no lo lleva.
   - El limitador de registros cuenta por la IP de `X-Forwarded-For`: dos IP distintas tienen cada una su cupo, y la misma IP se corta al pasar `REGISTRO_MAX_POR_MINUTO` (en la prueba, con un valor chico inyectado).
   - Lo mismo para el límite de logins fallidos.
3. **Apagado ordenado:**
   - Un registro en `src/shared/http/` de las respuestas largas abiertas: los SSE de `openSse`, incluido el del progreso de la importación, y los ZIP en curso.
   - En `shutdown`:
     1. Dejá de aceptar conexiones.
     2. Cerrá cada SSE: el cliente reconecta solo con `Last-Event-ID` al contenedor nuevo.
     3. Abortá cada ZIP: destruí el `archiver` y la respuesta, y liberá los archivos abiertos.
     4. Esperá a que `server.close()` termine y cerrá el pool de la base.
   - Todo tiene que caber holgado en el `stop_grace_period: 15s` del backend (el `forceExit` sigue como red de seguridad).
   - Un log `info` con cuántos streams se cerraron.
4. **Pruebas del apagado:** el registro cierra los SSE abiertos (el cliente de la prueba recibe el fin del stream) y aborta un ZIP en curso. Probalo sobre la función de apagado exportada, sin matar el proceso de vitest.
5. **README:** una sección "Detrás de un proxy con HTTPS" que explique la cadena, `TRUST_PROXY` y `REGISTRO_MAX_POR_MINUTO`.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`.
- **Sin migraciones y sin dependencias nuevas.** No cambies contratos ni respuestas, salvo el atributo `Secure` de la cookie, que ya depende de `req.secure`.
- En `compose.deploy.yaml` solo podés agregar `REGISTRO_MAX_POR_MINUTO`. No toques los workflows ni `docs/` (los documenta el líder), salvo el README.
- **No hagas commits ni push.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
