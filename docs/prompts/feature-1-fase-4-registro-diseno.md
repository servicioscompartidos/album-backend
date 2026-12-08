# Objetivo
Aplicar el diseño nuevo de la pantalla de registro (`/` sin registro): foto de una estación UNO a pantalla completa, nubes animadas con WebGL solo en el cielo, tarjeta de vidrio esmerilado con el logo UNO, campos con etiqueta flotante y animación de entrada. Solo frontend: el contrato y el backend no cambian.

# Contexto
- Leé `docs/frontend-arquitectura.md`, `docs/project-context.md` ("Diseño", "Criterios de aceptación de UX") y **el diseño de referencia en `docs/design/registro/`**:
  - `registro-uno.md`: qué hace cada parte (máscara, filtro del nombre, shader, máscara del cielo, animaciones, recorte al 25 %).
  - `registro-uno.html`: la página de ejemplo (HTML + Tailwind por CDN + Lucide). Abrila en el navegador para ver el resultado buscado.
  - Imágenes ya optimizadas: `hero-estacion.jpg` (1920 × 804, 274 KB), `hero-estacion-1280.jpg` (131 KB, para celulares) y `logo-uno-icono.jpg` (el isotipo UNO, 256 px).
- La pantalla actual es `src/pages/registro-page.tsx` (fase 4). Su lógica (máscara, `registroBodySchema`, mutación, `applyValidationErrors`, alertas, `redirect`) **se mantiene**: cambia la presentación.

# Tareas
1. **Imágenes:** copiá las tres imágenes a `public/images/registro/` y cargalas por URL. Para el fondo usá la de 1280 en pantallas de hasta 768 px de ancho y la de 1920 en las demás (y para la textura del WebGL, la misma que se está mostrando).
2. **`components/registro/sky-background.tsx`** (el fondo):
   - La foto con `background-size: cover` y `background-position: 25% center` como respaldo, y encima el canvas WebGL con el shader del ejemplo (humo, ondulación con el puntero, máscara del cielo con los polígonos de `buildMask`, alineación `vec2(0.25, 0.5)`).
   - Puntero en un `useRef` (no en estado). Funciona con ratón y con toque.
   - **Sin animación** (queda solo la foto) si `prefers-reduced-motion: reduce`, si no hay WebGL o si el shader no compila.
   - Rendimiento para teléfonos viejos: DPR máximo 1.5 (1 en pantallas táctiles), el bucle se pausa cuando la pestaña no está visible (`visibilitychange`) y al desmontar se cancela el `requestAnimationFrame`, se quitan los listeners y se libera el contexto (`WEBGL_lose_context`).
   - El oscurecido en degradado del ejemplo encima de la foto.
   - Sin colores hex sueltos en el JSX/CSS de componentes: los del shader son `vec3` dentro del GLSL (eso está bien).
3. **Tarjeta de registro** (`registro-page.tsx`), sobre el fondo, centrada, `max-w-sm`, vidrio esmerilado (`bg-white/10`, `backdrop-blur-lg`, borde `white/20`, `rounded-2xl`, sombra), como el ejemplo:
   - **Logo:** `logo-uno-icono.jpg` dentro del recuadro blanco redondeado con anillo, `alt="UNO"`. Es la imagen oficial: no la redibujes ni la recolorees. (Reemplaza al `LogoPlaceholder` solo en esta pantalla.)
   - **Título** "Registro" y **subtítulo** "Ingresá tu identidad y tu nombre para entrar a los álbumes."
   - **Campos en el orden del diseño**, con etiqueta flotante e ícono de Lucide (`lucide-react`, ya instalado): **Número de identidad** (`IdCard`) y **Nombre completo** (`User`). Línea inferior que se pinta al enfocar.
     - Identidad: la máscara actual (`maskIdentidad`), `inputmode="numeric"`, `autocomplete="off"`, máximo 15.
     - Nombre: mientras se escribe, solo letras (con tildes, `ñ` y `ü`) y espacios, como el ejemplo. `autocomplete="name"`.
     - **Tamaño del texto de los inputs: 16 px** (`text-base`), no 14 como el ejemplo: con menos, iOS hace zoom al enfocar.
   - **Botón** "Registrarse" con `ArrowRight` que se mueve al pasar el puntero; "Registrando…" y deshabilitado mientras espera. Fondo `--uno-azul-medio` con texto blanco (no uses `azul-acento` con texto blanco).
   - **Errores bajo cada campo** en un rojo claro legible sobre el vidrio. Si hace falta, agregá el token en `src/index.css` (por ejemplo `--uno-error-claro`), no un hex en el componente.
   - **Alertas de la API** (429, sin conexión, otros) dentro de la tarjeta, adaptadas al vidrio.
   - En lugar del "¿Ya tienes una cuenta?" del ejemplo (acá no hay cuentas), el **aviso de privacidad** en texto chico: *"Las fotos que compartas serán visibles para los asistentes de los eventos."*
4. **Regla nueva del nombre (solo en el formulario):** al menos **nombre y apellido** (dos palabras). Mensaje: `Escribí tu nombre y apellido.`. Agregalo como un refinamiento del esquema del formulario; el esquema del contrato (`registroBodySchema` de la API) no cambia y el backend sigue aceptando 2-100 caracteres.
5. **Animación de entrada** con las mismas curvas y tiempos del ejemplo (`bgIn`, `cardIn`, `logoIn`, `itemIn` con `--i`), en `src/index.css` (o como utilidades de Tailwind 4). Desactivada con `prefers-reduced-motion`. Los campos se pueden usar apenas aparecen (la animación no bloquea el foco ni el envío).
6. **Pantalla completa:** la página ocupa `100svh` menos la franja de ambiente (`--env-banner-h`), sin scroll en celulares de 390 × 844. Si el teclado del celular tapa la tarjeta, se tiene que poder hacer scroll (no uses `overflow-hidden` en el `body`).
7. **El listado (`/` con registro, `inicio-page.tsx`)** usa el mismo fondo (sin animación de entrada repetida si se viene del registro) y una tarjeta de vidrio con el saludo, "Álbumes", el estado vacío y "¿No sos vos? Cambiar de persona", para que el paso de una pantalla a la otra sea continuo.
8. **Pruebas:**
   - Unitarias: actualizá las de `registro-page` e `inicio-page` a las etiquetas nuevas; agregá: el nombre filtra números y símbolos; una sola palabra da `Escribí tu nombre y apellido.`; con `prefers-reduced-motion` (mock de `matchMedia`) o sin WebGL (jsdom no tiene) se renderiza la foto sin canvas y sin errores.
   - e2e (`e2e/registro.spec.ts`): selectores con las etiquetas nuevas y nombres de dos palabras. Agregá una captura de pantalla de la pantalla de registro en móvil y escritorio (`test-results`, no se compara) para revisar el diseño.
   - Los demás e2e (login del Admin, `/estado`, 404) siguen en verde.

# Restricciones
- Las de la arquitectura: ningún componente llama a Axios directo, nada de `any`, ningún color hex suelto en componentes, nada de texto blanco sobre amarillo ni sobre `azul-acento`.
- Sin dependencias nuevas (nada de Tailwind ni Lucide por CDN; sin librerías de WebGL).
- No cambies la lógica del registro ni el contrato. No toques el backend, `nginx/`, `compose.deploy.yaml`, el `Dockerfile` ni los workflows.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` y `pnpm test:e2e` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
