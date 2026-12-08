# Objetivo
La raíz del sitio (`/`) pasa a ser el formulario de registro del invitado (nombre e identidad). Con el teléfono registrado, `/` muestra el listado de álbumes (vacío hasta que existan los eventos). Las páginas de los eventos sin registro redirigen a `/` y vuelven al registrarse.

# Contexto
- Leé `docs/project-context.md` (funcionalidades 5 y 6, "Sesión de dispositivo"), `docs/frontend-arquitectura.md` (stores, rutas y protección, errores por status) y `docs/prompts/equipo-fullstack.md` (el protocolo con backend).
- Es la **fase 4 de 5** de la feature "Base del proyecto y Core". La fase 3 dejó la arquitectura nueva (Axios con `withCredentials`, Zustand, capas `services` → `queries`/`mutation` → `pages`) y el login del Admin.
- **Hoy `/` redirige a `/admin/eventos`: eso se quita.** El Admin entra directo por `/admin/login` (sin link desde `/`).
- Diseño: la pantalla "Registro" de `docs/design/mockup.html` (marca UNO, mobile first, 390px). Tomá de ahí el texto, el aviso de privacidad y la jerarquía; el botón dice **"Entrar"**.
- El contrato lo publica backend en `docs/api/contratos.md` ("Fase 4: registro del invitado") con `CONTRATO registro`. Mientras llega, armá la pantalla y el store.

# Tareas
1. **Capas** según el contrato: `schemas/participants/` (esquema del formulario con la misma regla de la identidad: 13 dígitos con o sin guiones), `types/participants/`, `services/participants/participants.service.ts` (`register`, `me`), `queries/participants/` (`participantMeOptions()`, `retry: false`, `meta: { showToast: false }`) y `mutation/participants/register.mutation.ts`.
2. **`participant.store`** (Zustand con `persist` en `localStorage`, clave `album-participante`): `token`, `participante` (`id`, `name`, `identidad`), `setRegistration`, `clear`. Es del teléfono, no de un evento (el boleto por evento llega en la feature 2). El interceptor de Axios manda `X-Device-Token` cuando hay token.
3. **`/` sin registro: formulario** (`pages/registro-page.tsx`, layout público con el logo UNO):
   - Campos **Nombre** (`autocomplete="name"`) e **Identidad** con máscara `0000-0000-00000` mientras se escribe (`inputmode="numeric"`, `maxLength` 15, acepta pegar con o sin guiones), aviso de privacidad *"Las fotos que compartas serán visibles para los asistentes de los eventos."* y botón primario **"Entrar"** → "Entrando…" deshabilitado mientras espera.
   - Validación local: "Escribí tu nombre." y "Escribí una identidad válida (0000-0000-00000).". Errores de la API **dentro del formulario**: `400` a los campos con `applyValidationErrors`, `429` y sin conexión como alerta con `title` y `message`.
   - Al registrarse: guarda en el store y navega al `redirect` de la URL (solo rutas internas que empiezan con `/e/` o `/f/`; otro valor se ignora) o se queda en `/` mostrando el listado.
4. **`/` con registro: listado de álbumes** (`pages/inicio-page.tsx`): saludo con el nombre ("Hola, Ana"), título "Álbumes" y, por ahora, el estado vacío "Todavía no hay álbumes. Cuando haya un evento, aparece acá." (sin llamada a la API: los eventos llegan en la feature 2). Un link discreto "¿No sos vos? Cambiar de persona" borra el store y vuelve al formulario.
5. **Validación del registro guardado:** al entrar a `/` con token, `ensureQueryData(participantMeOptions())`; si responde `401`, se borra el store y se muestra el formulario. Sin conexión con token guardado: se confía en el store (no se borra el registro por estar offline).
6. **Guard de las rutas del evento:** `beforeLoad` en `/e/$slug`, `/e/$slug/*` y `/f/$photoId`: sin token en el store → `redirect({ to: '/', search: { redirect: location.href } })`. Con token pasan (siguen siendo "Próximamente"). `/` valida su search param `redirect` con zod (opcional).
7. **401 del participante:** en el interceptor, un `401` de un endpoint del participante (`/participantes/*`, y en adelante los de Fotos) borra el `participant.store` (sin el modal del Admin). El modal 401 sigue solo para los endpoints de gestión.
8. **MSW:** handlers de `participants` con los ejemplos del contrato (registro 201/200/400/429, me 200/401), con el registro guardado en memoria por identidad.
9. **Pruebas:**
   - Unitarias: la máscara (escribir `0801199704643` muestra `0801-1997-04643`, pegar con guiones queda igual, no deja más de 13 dígitos); validación local; `400` del servidor en el campo; éxito navega al `redirect` válido y se queda en `/` sin él; `redirect` externo ignorado; con token, `/` muestra el listado; `me` con `401` borra el store y muestra el formulario; "Cambiar de persona" borra el store; el guard manda `/e/demo/album` a `/?redirect=…`.
   - e2e contra la API real (con una identidad aleatoria válida por corrida): `/` muestra el formulario; una identidad inválida muestra el error; registrarse muestra el listado con el nombre; recargar lo mantiene; abrir `/e/demo/album` en un contexto sin registro lleva a `/`, y al registrarse vuelve a `/e/demo/album`. Los e2e del login del Admin y de `/estado` siguen en verde.

# Restricciones
- Las de la arquitectura: ningún componente llama a Axios directo; nada de `fetch` fuera de `features/axios` (salvo `/config.json`); nada de `any`; ningún color hex suelto; nada de texto blanco sobre amarillo ni sobre `azul-acento`; no redibujes el logo UNO.
- El token del participante solo en el `participant.store` (nunca en la URL ni en los logs).
- No implementes eventos, boletos, álbum ni subida (feature 2), ni la gestión de contactos del Admin (fase 5).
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
