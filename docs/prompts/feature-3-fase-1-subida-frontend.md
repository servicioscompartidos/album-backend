# Objetivo
La subida de fotos en `/evento/$slug/subir`: elegir o sacar fotos, achicarlas en el navegador y subirlas en segundo plano, una por request, con progreso, reintentos solos y sin duplicados, aunque la persona salga de la pantalla.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Fotos > Foto", "Funcionalidades > Fotos > 8", los "Criterios de aceptación de UX" 1 y 2 y "Decisiones pendientes", con las decididas para la feature 3), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` y las "Reglas que no se discuten" del `CLAUDE.md`.
- **Diseño:** la pantalla "4. Subir" de `docs/design/mockup.html` (`<section id="up">`): bloque del evento, los selectores "Tomar foto" y "Elegir de la galería" (y la zona de arrastrar en escritorio), el contador `3 de 4 fotos` con puntos, una fila por foto (vista previa, descripción opcional, estado) y abajo "Listo, volver al álbum" con `Las fotos siguen subiendo aunque salgas de esta pantalla.`. Adaptalo a la cabecera del evento que ya existe (con el chip del boleto).
- Es la **fase 1 de 5** de la feature 3 "Fotos". En `dev` ya están: el layout del evento (`src/routes/evento/$slug/`, `components/evento/event-layout.tsx`) que valida la lista, el chip del boleto, el álbum como "Próximamente" y `subir` como "Próximamente". El álbum con las fotos es la fase 2: en esta fase las fotos subidas todavía no se ven en una grilla.
- **Decisiones (2026-12-10):** se entra también con datos móviles y poca señal; **hasta la fase 5 producción es HTTP** (sin contexto seguro: `crypto.randomUUID` puede no existir y no hay service worker). El navegador achica cada foto (lado mayor de **2560 px**, JPEG calidad ~0,85); el servidor la vuelve a codificar y hace la miniatura. Solo fotos (JPEG, PNG, WebP; las HEIC del iPhone llegan convertidas por el teléfono). Hasta `maxFotosPorSubida` por vez (4). El autor puede editar la descripción.
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 3, fase 1: subida de fotos") con `CONTRATO subida`. Mientras llega, armá todo con mocks a partir de `docs/prompts/feature-3-fase-1-subida.md`: `GET /api/album/config`, `POST /api/album/:slug/fotos` (multipart: `foto`, `uploadId`, `descripcion`; `201`, `200` si es un reintento, `400`, `403`, `404`, `409`, `413`, `415`, `429`), `PATCH /api/album/:slug/fotos/:fotoId` (`{ descripcion }`) y `DELETE /api/fotos/:fotoId` (Admin, para limpiar los e2e).
- El nginx de producción ya admite cuerpos de 25 MB (`nginx/default.conf.template`): no hace falta tocarlo.

# Tareas
1. **Capas** según el contrato, en `photos`: `schemas/photos/`, `types/photos/`, `services/photos/photos.service.ts` (`getConfig`, `upload` con `onUploadProgress` y `AbortSignal`, `updateDescription`), `queries/photos/` (`albumConfigOptions`) y lo que haga falta en `mutation/photos/`. Todo por la instancia de Axios (con el `X-Device-Token`).
2. **Achicar en el navegador** (`src/lib/` o `features/`, una función pura y probada):
   - Decodificar con `createImageBitmap` (respeta la orientación EXIF) y dibujar en `OffscreenCanvas` (o `canvas` si no existe), lado mayor de 2560 px sin agrandar, a JPEG calidad 0,85. Si el archivo ya es un JPEG con el lado mayor ≤ 2560 y pesa ≤ 1,5 MB, se sube tal cual.
   - Lo que no es imagen (un video, un PDF) se rechaza al elegirlo: `Solo se pueden subir fotos.`. Una imagen que el navegador no puede leer (una HEIC en Android): `No pudimos leer esta foto. Probá con otra.`.
   - Que no congele la pantalla en un teléfono viejo: de a una foto por vez y liberando los bitmaps y las URLs de vista previa (`close()`, `URL.revokeObjectURL`).
3. **ID de subida:** un UUID por archivo, generado **una sola vez** al agregarlo a la cola y reutilizado en cada reintento. `crypto.randomUUID` si existe; si no (HTTP), un UUID v4 armado con `crypto.getRandomValues`.
4. **Cola de subidas en segundo plano** (store de Zustand, `store/upload-queue.store.ts`, más un "runner" que no depende de ningún componente):
   - Cada ítem: `uploadId`, slug del evento, archivo, vista previa, descripción, estado (`preparando` | `en-cola` | `subiendo` con porcentaje | `reintentando` | `compartida` | `error` con mensaje) y la foto devuelta.
   - **De a una subida por vez** (con poca señal, en paralelo es peor). Sigue aunque la persona navegue a otra página del evento o al listado.
   - **Reintentos solos** ante errores de red, `5xx`, `408` y `429` (respetando `Retry-After`): espera creciente (1 s, 2 s, 4 s… hasta 30 s), sin límite de intentos mientras la página esté abierta, y reintento inmediato con el evento `online` del navegador. Estado visible: `Sin señal · se reintentará sola`.
   - **Errores definitivos** (`400`, `403`, `404`, `409`, `413`, `415`): el ítem queda en `error` con el `message` de la API y un botón `Reintentar` (vuelve a la cola con el **mismo** `uploadId`, salvo el `409`, que genera uno nuevo) o `Quitar`. Un `401` borra el registro y manda al registro (como el layout del evento).
   - **Antes de cerrar la pestaña** con subidas pendientes: el aviso nativo de `beforeunload`.
5. **Pantalla `/evento/$slug/subir`** (dentro del layout del evento):
   - Bloque del evento (nombre y descripción). "Tomar foto" (`<input type="file" accept="image/*" capture="environment">`), "Elegir de la galería" (`accept="image/*" multiple`) y, desde 720 px, la zona para arrastrar y soltar. Botones grandes, 44 px mínimo.
   - Contador `N de <maxFotosPorSubida> fotos` con los puntos. Si se eligen más de las que entran: se agregan las primeras y un toast `Podés subir hasta 4 fotos por vez.`. Cuando todas terminan, el lote se puede limpiar para subir otras.
   - Una fila por foto: vista previa, campo `Descripción (opcional)` (hasta 300, contador al acercarse) y el estado: `Preparando…`, `En cola`, `Subiendo 62%` con barra, `Sin señal · se reintentará sola`, `Compartida` (en `ok`) o el error. ✕ para quitarla mientras no se subió (cancela con `AbortSignal` si estaba subiendo).
   - **La descripción no bloquea la subida:** la foto sale apenas está lista. Si la persona escribe antes de que salga el request, va en el request; si escribe después, al terminar de escribir (al salir del campo o con debounce) se guarda con el `PATCH`. Un error del `PATCH` se muestra en la fila sin perder lo escrito.
   - Toast al completar: `1 foto compartida · puedes seguir navegando` / `3 fotos compartidas`.
   - Abajo, fijo en el celular: `Listo, volver al álbum` y la ayuda `Las fotos siguen subiendo aunque salgas de esta pantalla.`.
6. **Indicador fuera de la pantalla:** mientras haya subidas pendientes y la persona esté en otra página del evento, la cabecera del evento muestra una píldora `Subiendo 2 fotos…` (o `Sin señal · 2 fotos esperando`) que lleva a `/subir`.
7. **Álbum (sigue "Próximamente"):** agregá el botón **"Subir fotos"** (primario; en el celular, flotante abajo como en el mockup) que lleva a `/evento/$slug/subir`.
8. **Mocks (MSW)** con los ejemplos del contrato: `config`, subida `201` con progreso, reintento `200`, `413`, `415`, `403`, un `503` que se recupera al segundo intento, `PATCH` `200` y `403`.
9. **Pruebas:**
   - Unitarias: el UUID sin `crypto.randomUUID`; la cola (de a una, reintento con el mismo `uploadId`, espera creciente, `Retry-After`, `online`, errores definitivos, `409` con ID nuevo, quitar y cancelar); el cálculo de tamaño al achicar.
   - De componente: elegir fotos (más del máximo, un video), los estados de cada fila, la descripción antes y después de subir, el toast final, la píldora en otra página del evento, el botón "Subir fotos" del álbum.
   - e2e contra la API real (`e2e/subida.spec.ts`, viewport 390 px): por la API del Admin, crear un evento y agregar a una persona; registrarse desde `/evento/<slug>`; ir a "Subir fotos"; subir **dos** imágenes de prueba (generalas en la prueba o guardalas chicas en `e2e/fixtures/`), una con descripción; ver `Compartida` en las dos y el toast; comprobar con la respuesta del `POST` (`page.waitForResponse`) que `GET /api/fotos/<id>/miniatura` devuelve `image/jpeg`. Un segundo caso: cortar la red (`context.setOffline(true)`) a mitad de la subida, ver `Sin señal`, volver a conectar y ver que termina **sin duplicar** (una sola foto con ese `uploadId`). Limpieza en `finally` con `e2e/helpers/cleanup.ts`: borrar las fotos (`DELETE /api/fotos/:id`), los participantes y el evento.

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. Logo oficial. Nada de `any`.
- Mobile first: 390 px y el pulgar; áreas táctiles de 44 px. Probalo pensando en un teléfono viejo con poca señal (criterios de UX 1 y 2).
- Nada que exija contexto seguro (HTTPS): ni `crypto.randomUUID` sin alternativa ni service workers.
- Sin dependencias nuevas (el achicado se hace con las APIs del navegador).
- No muestres en la pantalla del participante si está presente ni si está excluido.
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
