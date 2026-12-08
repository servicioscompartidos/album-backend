# Formulario de registro · UNO

Página de registro de ejemplo hecha en HTML. Tiene un formulario con efecto de vidrio esmerilado sobre una fotografía de una estación UNO. Sobre el cielo de la foto se mueven nubes animadas con WebGL, y al cargar la página los elementos aparecen con una animación de entrada.

**Archivo:** `registro-uno.html`. Todo está en un solo archivo, con las imágenes incluidas en base64.

---

## Características

| Elemento | Descripción |
|---|---|
| **Logo** | Va arriba del formulario, en un recuadro blanco con esquinas redondeadas. |
| **Número de identidad** | Se formatea solo como `0000-0000-00000` y exige los 13 dígitos. |
| **Nombre completo** | Acepta solo letras, espacios, tildes y ñ. Pide al menos nombre y apellido. |
| **Validación** | Muestra un mensaje de error bajo cada campo y un mensaje de éxito al enviar. |
| **Fondo** | La foto `hero_estacion_de_servicio.jpg` (1920 × 804 px), ajustada para cubrir toda la pantalla. |
| **Nubes animadas** | Humo animado con un shader WebGL. Aparece **solo en el cielo** y se mueve según la posición del ratón. |
| **Animación de aparición** | Fondo, formulario, logo y campos aparecen en secuencia. |
| **Accesibilidad** | La animación no se reproduce si el sistema tiene activada la opción de reducir movimiento (`prefers-reduced-motion`). |
| **Respaldo** | Si el navegador no soporta WebGL, se muestra la foto sin animación. |

---

## Tecnologías

- **HTML + JavaScript**, sin compilación.
- **Tailwind CSS**, desde la CDN `cdn.tailwindcss.com`.
- **Lucide**, desde la CDN `unpkg.com/lucide`, para los íconos `id-card`, `user`, `arrow-right` y `circle-check`.
- **WebGL 1**, para el shader del fondo.

> Necesita conexión a internet para cargar Tailwind y Lucide.

---

## Uso

1. Abre `registro-uno.html` en el navegador con doble clic.
2. Llena los campos y pulsa **Registrarse**.
3. Si los datos son válidos, se muestran en la consola del navegador (F12):

```js
{ identidad: "0801199012345", nombre: "Juan Pérez" }
```

> El formulario **no envía datos a ningún servidor**. Para conectarlo a un backend, mira [Conectar con un backend](#conectar-con-un-backend).

---

## Estructura del archivo

```
registro-uno.html
├── <style>        Animaciones de aparición (.anim-bg, .anim-card, .anim-logo, .anim-item)
├── <main>
│   ├── #bg-fallback   Foto estática (respaldo sin WebGL)
│   ├── #sky           Canvas WebGL con las nubes animadas
│   ├── overlay        Degradado oscuro para que el formulario se lea bien
│   └── formulario     Logo, número de identidad, nombre, botón
└── <script>
    ├── Formulario     Formato del número de identidad, filtro del nombre, validación
    └── WebGL          Shader, máscara del cielo, seguimiento del ratón, bucle de dibujo
```

---

## Personalización

### Intensidad de las nubes
En el shader (`fs`), cambia el valor `0.22`:

```glsl
col += tint * smoke * (0.22 + lum * 0.35) * m;
```

Súbelo para que las nubes se vean más y bájalo para que se vean menos.

### Velocidad del viento
Cambia `t * 0.035`, el desplazamiento horizontal de la capa de humo:

```glsl
vec2 q = uv * vec2(3.0, 5.0) + vec2(t * 0.035, 0.0);
```

### Zona del cielo (máscara)
Está en `buildMask`, dentro de `zonas`. Las coordenadas son en píxeles de la foto original (1920 × 804):

```js
const zonas = [
  [[0,0],[840,0],[600,95], ...],      // cielo izquierdo
  [[1760,0],[1920,0],[1920,110], ...] // cielo superior derecho
];
```

Si el humo pasa sobre el techo o los árboles, mueve los puntos hacia arriba. Si cambias la foto, vuelve a dibujar los polígonos y ajusta `sx = w / 1920, sy = h / 804`.

### Recorte de la foto
La foto es más ancha que la mayoría de las pantallas. Se alinea al 25 % horizontal para que quepa el cielo de la izquierda. Si cambias esto, cambia el mismo valor en los dos lugares:

- CSS: `background-position: 25% center;`
- Shader: `vec2 align = vec2(0.25, 0.5);`

### Animación de aparición
Están en el `<style>`:

| Clase | Elemento | Duración | Retraso |
|---|---|---|---|
| `.anim-bg` | Fondo | 1,6 s | 0 s |
| `.anim-card` | Tarjeta del formulario | 0,9 s | 0,35 s |
| `.anim-logo` | Logo | 0,8 s | 0,7 s |
| `.anim-item` | Título, campos, botón y enlace | 0,6 s | 0,85 s + `--i` × 0,12 s |

El orden de cada elemento se define con `style="--i:N"`.

### Cambiar imágenes
Las imágenes están incluidas como base64 en `BG_SRC` (fondo) y en el `src` del `<img>` del logo. No se pueden cargar desde un archivo de la misma carpeta con rutas como `src="foto.jpg"`: cuando la página se abre con `file://`, Chrome no deja que WebGL use esa imagen. Si publicas la página en un servidor web, ahí sí puedes usar rutas normales.

---

## Conectar con un backend

Sustituye el `console.log` del evento `submit` por una petición:

```js
const res = await fetch('/api/registro', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    identidad: dni.value.replace(/-/g, ''),
    nombre: nombre.value.trim()
  })
});
```

El controlador del evento tiene que ser `async`. Valida también los datos en el servidor.

---

## Pasarlo a React (shadcn + Tailwind + TypeScript)

Se basa en el componente original `login-form.tsx`. Para integrarlo en un proyecto React:

1. Si el proyecto aún no está configurado, inicialízalo con shadcn: `npx shadcn@latest init`. Esto configura Tailwind, TypeScript y el alias `@/`.
2. Instala los íconos: `npm install lucide-react`.
3. Crea `components/ui/register-form.tsx` con dos componentes:
   - `SkyBackground`: el canvas WebGL. Guarda la posición del ratón en un `useRef` en lugar de `useState`, para no recrear el contexto WebGL en cada movimiento.
   - `RegisterForm`: el formulario, con `id-card`/`user` → `IdCard`/`User` de `lucide-react`.
4. Coloca las imágenes en `public/` y cárgalas por URL. Desde un servidor de desarrollo funcionan sin base64.
5. Copia las animaciones `@keyframes` en `globals.css`, o pásalas a `tailwind.config` (`theme.extend.keyframes`).
6. Añade `"use client"` al inicio del componente si usas Next.js App Router.

> Es importante usar `components/ui`: es la carpeta donde shadcn instala y busca sus componentes, y así los imports `@/components/ui/...` funcionan igual en todo el proyecto.

---

## Compatibilidad

- Chrome, Edge, Firefox y Safari recientes.
- En móviles, el recorte muestra la parte izquierda de la foto, donde está el cielo.
