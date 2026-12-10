# Objetivo
El álbum en tiempo real en `/evento/$slug/album` (grilla con infinite scroll, "En vivo", píldora de fotos nuevas y reconexión sin perder nada) y el detalle de cada foto en `/f/$photoId` (deslizar entre fotos, autor, descarga y QR).

# Contexto
- Leé `docs/project-context.md` ("Dominio > Fotos", "Funcionalidades > Fotos > 7 y 10", los "Criterios de aceptación de UX" 1, 2 y 3), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` y las "Reglas que no se discuten" del `CLAUDE.md`.
- **Diseño:** las pantallas "3. Álbum" (`<section id="album">`) y "5. Foto" (`<section id="foto">`) de `docs/design/mockup.html`, con su demo de tiempo real (los botones "Simular" muestran cómo se comporta la grilla). Adaptalo al layout del evento que ya existe (cabecera con el chip del boleto y la franja de subidas).
- Es la **fase 2 de 5** de la feature 3 "Fotos". En `dev` ya está la fase 1: la subida en `/evento/$slug/subir` (cola en `store/upload-queue.store.ts`, `features/uploads`), las capas de `photos` y el álbum como "Próximamente" con el botón "Subir fotos". `/f/$photoId` es un "Próximamente" en `src/routes/_public/f/$photoId.tsx`.
- **Decisiones (2026-12-10):** en el detalle se **desliza** a la foto anterior y siguiente (flechas en escritorio), la URL cambia a la `/f/<id>` de cada una y volver lleva a la grilla en el mismo lugar. El autor se ve en el detalle (`Subida por Ana Pérez`), no en la grilla. Quien subió la foto puede editar su descripción desde el detalle. Ocultar y borrar desde el panel es la fase 3 (pero el canal ya avisa).
- **El SSE lleva el header `X-Device-Token`**, que `EventSource` no puede mandar: el stream se lee con **`fetch`** (cuerpo en streaming) y un parser SSE propio, con reconexión y `Last-Event-ID` hechos a mano. Hasta la fase 5 producción es HTTP.
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 3, fase 2: álbum en tiempo real") con `CONTRATO album`. Mientras llega, armá todo con mocks a partir de `docs/prompts/feature-3-fase-2-album.md`: `GET /api/album/:slug/fotos` (`fotos`, `siguienteCursor`, `total`, `ultimoCambio`), `GET /api/album/:slug/eventos` (SSE: `foto-nueva`, `foto-actualizada`, `foto-visible` con `{ foto, total }`; `foto-oculta`, `foto-eliminada` con `{ id, total }`; `reset`), `GET /api/fotos/:id` (`foto`, `evento`, `anteriorId`, `siguienteId`, `esMia`), `?descargar=1` y `GET /api/fotos/:id/qr`.

# Tareas
1. **Cliente SSE por `fetch`** en `features/sse` (junto al de `EventSource`, que sigue para la importación del Admin):
   - Manda los headers de la instancia de la app (el `X-Device-Token`) y `Last-Event-ID` al reconectar; parsea `event:`, `id:`, `data:`, `retry:` y los comentarios (`: ping`); valida cada `data` con su esquema zod (si no cumple, se ignora).
   - **Reconexión sola:** ante un corte (error de red, fin del stream, sin datos ni ping por más de 45 s) espera `retry` (o 3 s, creciente hasta 30 s) y vuelve a abrir con el último id recibido; reintento inmediato con el evento `online`. Un `401` borra el registro y manda al registro; un `403`/`404` deja de reconectar y lo informa.
   - Estado observable: `conectando` | `en-vivo` | `reconectando`. Sin dependencias nuevas; probado a fondo con un stream falso.
2. **Una sola conexión por evento**, compartida por el álbum y el detalle (por ejemplo un store o un hook con contador de suscriptores): se abre al entrar al álbum o al detalle y se cierra al salir de las páginas de ese evento. Arranca desde el `ultimoCambio` de la primera página.
3. **Álbum** (`/evento/$slug/album`, con `useInfiniteQuery` y el cursor):
   - Encabezado del mockup: eyebrow `Álbum del evento`, nombre, descripción, `<fecha> · <total> fotos` (en vivo). Acciones: **Subir fotos** (primario; flotante en el celular, ya existe), **Presentación** (secundario; abre un "Próximamente" hasta la fase 4) y **Compartir** (`navigator.share` con el enlace del evento `origin + /evento/<slug>`; si no existe, copia el enlace con el toast `Enlace copiado`).
   - Fila con `Más recientes primero` y el indicador **`En vivo`** (punto verde) / `Reconectando…` / `Conectando…`.
   - **Grilla masonry** con las miniaturas (`urls.miniatura`, `loading="lazy"`, `decoding="async"`, el alto reservado con `ancho`/`alto` para que no salte) y la descripción encima si la tiene. Dos columnas en el celular, tres desde 720 px, cuatro desde 1100 px. **Las fotos ya puestas no se mueven al cargar más páginas** (ubicá cada foto en la columna más corta, en orden; no uses `column-count` de CSS, que redistribuye todo).
   - **Infinite scroll** con `IntersectionObserver` y `Cargando más fotos…` (spinner); al final, `No hay más fotos.`. Esqueletos al cargar la primera página. Vacío: `Todavía no hay fotos. ¡Subí la primera!` con el botón de subir. Error: mensaje con `Reintentar`.
   - **Tiempo real** (sin recargar, en menos de 2 s, criterio 3):
     - `foto-nueva`: si la persona está arriba de todo, la foto entra al principio con una animación corta (respetá `prefers-reduced-motion`). Si bajó, **la grilla no se mueve**: aparece la píldora `↑ N fotos nuevas`; al tocarla sube y las muestra. Una foto que ya está (la propia, por ejemplo) no se duplica.
     - `foto-oculta` / `foto-eliminada`: desaparece de la grilla y de la píldora.
     - `foto-actualizada` / `foto-visible`: se actualiza en su lugar / entra en su lugar por fecha si está dentro de lo cargado.
     - `total` actualiza el contador. `reset`: se vuelve a cargar el álbum desde cero.
     - Todo sobre la caché de TanStack Query (`setQueryData`), sin pisar las páginas de abajo ni el cursor.
   - Al volver desde el detalle, la grilla queda **en el mismo lugar** (la caché y la restauración del scroll del router).
4. **Detalle** (`/f/$photoId`, mantiene el guard de registro; con `GET /api/fotos/:id`):
   - Fondo oscuro (`noche`), la foto grande (`urls.imagen`, encajada sin recortar), eyebrow con el evento, la descripción, `Subida por <autor>` y `<fecha> · <hora>`. **Descargar** (primario, enlace a `?descargar=1`) y **QR** (muestra el QR de la foto con `Cada foto tiene su propio QR. Escanéalo para abrirla y descargarla en otro teléfono.`). `← Álbum` vuelve a la grilla (si se llegó por un QR, navega a `/evento/<slug>/album`).
   - **Deslizar:** en el celular, arrastrar a los lados pasa a `anteriorId` / `siguienteId` (gestos con Pointer Events, sin dependencias; sin pelear con el scroll vertical ni con el zoom); en escritorio, flechas visibles y las teclas `←`/`→`. La URL cambia con `replace` (atrás vuelve al álbum, no recorre cada foto). Precargá la imagen de las vecinas.
   - Si `esMia`: `Editar descripción` (modal o en línea; `PATCH`, hasta 300).
   - `404` (o un `foto-oculta`/`foto-eliminada` de esa foto mientras está abierta): `Esta foto ya no está disponible` con el botón `Ir al álbum`. `403`: la pantalla de "No estás en la lista" que ya existe.
   - La cabecera es la del evento (con el chip del boleto); movés la ruta fuera de `_public` si hace falta, como se hizo con el evento.
5. **Mocks (MSW)** con los ejemplos del contrato: álbum con varias páginas, vacío, un stream que emite cada tipo de evento y un `reset`, detalle con vecinas y sin ellas, `esMia`, oculta `404`.
6. **Pruebas:**
   - Unitarias: el parser SSE (eventos partidos entre chunks, varios por chunk, comentarios, `retry`, `id`), la reconexión (espera, `Last-Event-ID`, `online`, `401`, `403`), la ubicación en columnas (estable al agregar), la aplicación de cada evento a la caché (arriba, scrolleado con píldora, sin duplicar, oculta, reset).
   - De componente: el álbum (estados, en vivo, píldora, oculta), el detalle (vecinas, deslizar con teclado, descargar, QR, editar descripción, no disponible).
   - e2e contra la API real (`e2e/album.spec.ts`): por la API del Admin, crear un evento con **dos personas** en la lista.
     - Dos contextos de navegador (dos teléfonos): A abre el álbum; B sube una foto; **A la ve aparecer sin recargar en menos de 2 s**.
     - A baja en la grilla; B sube otra; A ve la píldora `↑ 1 foto nueva` y, al tocarla, la foto.
     - A pierde la red (`setOffline`), B sube una foto, A vuelve: la foto aparece **una sola vez**.
     - El Admin borra una foto (`DELETE` por API): desaparece en A.
     - **Prueba de 50 fotos:** subí 50 imágenes chicas por API y recorré el álbum hasta el final: 50 fotos únicas, sin duplicados, en orden.
     - Detalle: abrir una foto, pasar a la siguiente con `→`, `Subida por …`, descargar (el `download` del navegador) y volver a la grilla en el mismo lugar.
     - Limpieza en `finally` (fotos, participantes y evento). Cuidá los límites del backend (60 subidas por minuto por teléfono, 20 registros por minuto por IP, 5 logins fallidos).

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. Logo oficial. Nada de `any`.
- Mobile first: 390 px, el pulgar, áreas de 44 px; pensá en un teléfono viejo con muchas fotos (miniaturas con `lazy`, nada de cargar las imágenes grandes en la grilla).
- Nada que exija HTTPS. Sin dependencias nuevas.
- No muestres si la persona está presente ni si está excluida.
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
