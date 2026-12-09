# Contexto del proyecto: album-backend

## Descripción
Backend de una plataforma para **eventos internos** de la empresa, con dos módulos independientes que comparten una **lista de contactos**:

- **Fotos** (se construye primero): los invitados se registran **una sola vez** en la raíz del sitio (`/`) con **nombre e identidad**, y desde ahí ven el listado de álbumes. Se entra a un evento con su URL o su QR; en cada evento reciben un boleto y suben fotos, ven la galería, descargan fotos y ven la presentación. **El álbum es en tiempo real.**
- **Rifas** (se construye después): un inventario de premios y sorteos entre los contactos del sistema, que son **las mismas personas que se registran en los álbumes** (identificadas por su identidad). Quien gana sale de la lista y no vuelve a participar.

La **lista de contactos** es la pieza que comparten: los contactos que se registran en los eventos de Fotos son los mismos que después participan en las rifas.

Este repo es solo el **backend (API REST)**. El frontend es un proyecto aparte que consume esta API.

| Repo | Carpeta local | Qué tiene |
|---|---|---|
| `album-backend` | `C:/Users/galvarado/Documents/Proyectos/Proyectos-backend/album-backend` | API, base de datos, migraciones y `docs/` (contexto, prompts, diseño y contratos de la API). |
| `album-frontend` | `C:/Users/galvarado/Documents/Proyectos/Proyectos-frontend/album-frontend` | SPA React. |

La documentación vive solo en `album-backend/docs/`, incluido el registro de contratos de la API (`docs/api/contratos.md`) que comparten los dos repos.

**Roadmap:** las features, sus fases y el estado de cada una están en `docs/roadmap.md`.

## Arquitectura por módulos
| Módulo | Qué contiene | Cuándo |
|---|---|---|
| **Core** | Lista de contactos, usuario Admin, autenticación, generación de QR, canal de tiempo real. | Primero |
| **Fotos** | Eventos, registro con boleto, sesión de dispositivo, fotos, subida, moderación, descarga y ZIP, presentación, álbum en tiempo real. | Primero |
| **Rifas** | Rifas, inventario de premios, lista de participantes de cada rifa, sorteos y ganadores. | Después |

**Reglas:**
- Fotos y Rifas dependen solo de Core. **Fotos y Rifas no dependen entre sí:** una rifa no necesita un evento, y un evento no necesita una rifa.
- Lo único que comparten son los **contactos**. Se leen siempre a través del servicio de Core, nunca desde las tablas de otro módulo.
- Estructura sugerida: `src/modules/core`, `src/modules/photos` y `src/modules/raffles`, cada uno con sus rutas, servicios, repositorios y migraciones.

## Stack
### Backend (este repo)
| Capa | Tecnología |
|---|---|
| Lenguaje | **TypeScript** (modo `strict`) |
| Gestor de paquetes | **pnpm**, fijado con `"packageManager"` en `package.json` (lo usan corepack, Docker y GitHub Actions). Mismo criterio en el frontend. |
| Runtime / framework | Node.js + Express |
| Base de datos | PostgreSQL |
| Acceso a datos | **Drizzle ORM** y migraciones con `drizzle-kit`. Las operaciones críticas (sorteo, registro con boleto, subida idempotente) van en transacciones, con bloqueos de fila o restricciones únicas. |
| Validación | `zod` en cada endpoint (body, params y query). Los mismos esquemas sirven para los tipos. |
| Pruebas | `vitest` y `supertest`, contra una base PostgreSQL de prueba. |
| Almacenamiento de imágenes | Disco local del servidor (carpeta configurable por variable de entorno) |
| Autenticación | Admin: login con usuario y contraseña. Participantes de eventos: registro sin contraseña y token de sesión del dispositivo. |
| Tiempo real | Canal en Core (SSE o WebSocket, ver "Decisiones pendientes"). Lo usa el álbum (fotos nuevas, ocultas y borradas) y, si hace falta, la pantalla de sorteo. |

Por defecto, salvo que una feature diga otra cosa: `multer` para la subida (a disco), `qrcode` para los QR, `archiver` para el ZIP (en streaming), `argon2` para el hash de contraseñas, sesión del Admin en una cookie `httpOnly` de **12 horas** (`Secure` solo cuando el sitio tenga HTTPS: hoy producción es HTTP y el navegador no guardaría la cookie). **La sesión vive solo en la cookie, firmada con `SESSION_SECRET`** (sin tabla de sesiones): vale hasta que vence; "Cerrar sesión" la borra del navegador, pero una cookie ya emitida no se puede revocar desde el servidor (para invalidarlas todas, se cambia `SESSION_SECRET`) y logs con `pino`.

### Frontend (proyecto aparte, como referencia)
- **Vite + React + TypeScript** (`strict`), SPA. En desarrollo, Vite hace de proxy de `/api` hacia el backend (`http://localhost:3000`), así el navegador ve un solo origen y la cookie de sesión funciona igual que en los ambientes desplegados.
- **TanStack Router**, para el ruteo, con rutas tipadas y parámetros de búsqueda validados.
- **Arquitectura del frontend:** `docs/frontend-arquitectura.md` (estructura del kit de proyectos admin de la empresa: Axios, Zustand, modal 401, capas `services` → `queries`/`mutation` → `pages`, adaptada a la sesión por cookie). Manda sobre la estructura de la fase 1.
- **TanStack Query**, para el fetching, el infinite scroll de las fotos (`useInfiniteQuery`), las subidas en segundo plano y la caché que actualiza el tiempo real.
- Rutas previstas del frontend (orientan el diseño de la API):

| Ruta | Pantalla | Acceso |
|---|---|---|
| `/` | Registro del invitado (nombre e identidad); con el teléfono registrado, el listado de álbumes | Público / Participante |
| `/e/$slug` | Entrada del evento (asigna el boleto y lleva al álbum) | Participante |
| `/e/$slug/boleto` | Boleto | Participante |
| `/e/$slug/album` | Álbum en tiempo real | Participante |
| `/e/$slug/subir` | Subir fotos | Participante |
| `/e/$slug/presentacion` | Presentación | Participante |
| `/f/$photoId` | Foto (destino del QR de la foto) | Participante del evento de la foto |
| `/admin/login` | Login del Admin | Público |
| `/admin/eventos`, `/admin/eventos/$id/fotos` | Eventos y moderación de fotos | Admin |
| `/admin/contactos` | Contactos | Admin |
| `/admin/rifas`, `/admin/rifas/$id/bloques` | Rifas, inventario y bloques | Admin |
| `/sorteo/$rifaId` | Pantalla de sorteo | Admin |
- React Hook Form, para los formularios (con `zod` vía `@hookform/resolvers`, usando los mismos esquemas que valida la API).
- Tailwind CSS.
- **shadcn/ui** como librería de componentes. Los componentes se copian al proyecto y se adaptan a la marca UNO a través de las variables del tema:

| Variable de shadcn | Token UNO | Valor |
|---|---|---|
| `--background` / `--card` / `--popover` | `blanco` | #FFFFFF |
| `--foreground` (y `*-foreground` de las superficies) | `noche` | #101820 |
| `--primary` / `--primary-foreground` | `amarillo` / `azul-uno` | #FFD100 / #002E6D |
| `--secondary` / `--secondary-foreground` | `azul-medio` / `blanco` | #005895 / #FFFFFF |
| `--muted` / `--muted-foreground` | `hielo` / `texto-secundario` | #E2EAF2 / #4A5867 |
| `--accent` / `--accent-foreground` | `hielo` / `azul-uno` | #E2EAF2 / #002E6D |
| `--destructive` | `error` | #B42318 |
| `--border` | `gris-uno` | #BDC5CA |
| `--input` | `borde-control` | #7A8793 |
| `--ring` | `azul-acento` | #0087CC |
| `--radius` | `radius-md` | 10px (los botones se ajustan a píldora con `rounded-full` en sus variantes) |
| `--sidebar` (panel admin) | `noche` / `azul-uno` | #101820 / #002E6D |

  - **Componentes previstos:** `Button`, `Input`, `Form` (React Hook Form), `Card`, `Badge`, `Dialog`, `AlertDialog` (confirmaciones: eliminar, reactivar a un ganador), `Sheet` (menús y "mover premio" en móvil), `Table` + **Data Table** (TanStack Table, para contactos y moderación), `Tabs` / `ToggleGroup` (filtros), `Skeleton` (carga del álbum), `Progress` (subidas), `Sonner` (avisos como "3 fotos compartidas"), `DropdownMenu` y `Sidebar` (panel admin).
  - **No se usa** un `Button` amarillo con texto blanco ni `azul-acento` como fondo con texto blanco: no cumplen el contraste mínimo (ver el sistema de diseño).
  - La tómbola, la revelación de ganadores y la grilla masonry son componentes propios, no de shadcn.
- Diseño: sistema de diseño basado en el Brandbook UNO (https://claude.ai/artifact/A9Ug7h9PUZXrR9ZNKkQxkK). Mockups: `docs/design/mockup.html` (álbum) y `docs/design/sorteo-bloques.html` (rifas: bloques, contactos y pantalla de sorteo).
- **Todo es responsive, mobile first.** Los participantes entran desde el celular (QR), así que el diseño base es para 390px y se amplía para tablet (≥720px) y escritorio (≥1100px):
  - **Álbum:** 2 columnas de fotos en móvil, 3 en tablet y 4 en escritorio. En móvil, el botón "Subir fotos" queda fijo abajo, junto con el progreso de las subidas en curso. "Subir fotos" ofrece "Tomar foto" y "Elegir de la galería".
  - **Admin (fotos, bloques y contactos):** las tablas pasan a tarjetas en móvil. Como arrastrar y soltar no funciona en pantallas táctiles, los premios también se mueven **tocándolos** y eligiendo el bloque de destino en una lista.
  - **Pantalla de sorteo:** en un proyector o una pantalla de 900px o más conserva el layout de 1920×1080, escalado. Por debajo de 900px pasa a un layout apilado (el bloque actual con la tómbola y el botón fijo abajo, los bloques en un carrusel horizontal y los ganadores debajo), y la revelación 1 a 1 se acomoda a una columna.
  - Controles táctiles de al menos 44px.

## Ambientes y despliegue
Se sigue **tal cual** la guía de despliegue de la empresa (*Despliegue automático: GitHub Actions → self-hosted runner → Portainer*): un solo ambiente en el servidor, producción. Las pruebas se hacen en local.

| Ambiente | Rama | Cuándo se despliega | Para qué |
|---|---|---|---|
| Local | `dev` (o cualquiera) | `pnpm dev` + PostgreSQL en Docker | Desarrollo y pruebas de la rama `dev`. **El CI no corre sobre `dev`.** |
| **Producción** | `main` | Automático, al hacer merge a `main` (job `deploy`, GitHub Environment `production`) | El evento real. |

- **Esquema** (según la guía de despliegue reutilizable de la empresa): GitHub Actions corre las pruebas y el build de Docker en cada PR. Al hacer merge, un job corre en un **runner self-hosted** dentro de la red interna, dispara el **webhook de Portainer** del stack y espera a que el contenedor nuevo responda en su health. Portainer clona el repo y buildea en el servidor: no hay registry de imágenes.
- **Un stack de Portainer por repo:** `album-backend-prod` y `album-frontend-prod`, con `compose.deploy.yaml` desde `refs/heads/main`. El compose está parametrizado con `APP_ENV` (en el servidor, `prod`; `pruebas` queda solo para el ensayo local del compose).
- **El frontend es un contenedor nginx** que sirve el build de Vite y hace de proxy de `/api` hacia el backend, por una red de Docker compartida (`album-prod-net`). Resultado: **un solo origen**, sin problemas de CORS ni de cookies entre sitios. nginx no bufferea `/api` (lo necesita el tiempo real por SSE) y acepta bodies del tamaño de las subidas.
- **Health:**
  - `GET /api/health/live`: liveness puro, **no toca la base**, devuelve `uptimeSeconds`. Lo usan el `HEALTHCHECK` de Docker y el job de deploy.
  - `GET /api/health`: diagnóstico con la base (no se usa para el healthcheck).
  - En el frontend, `/version.json` con `builtAt` (segundos desde epoch). El deploy del frontend se confirma cuando `builtAt` es posterior al disparo del webhook.
- **Migraciones:** un servicio `migrator` corre `pnpm db:migrate` una vez por deploy, antes de que arranque el backend. Los seeds que pisan datos van detrás de `SEED=false` por defecto: en producción, nunca se activan (solo en local).
- **Fotos:** la carpeta de uploads es un **volumen con nombre** del stack. El respaldo de la base y de ese volumen es responsabilidad de operación (ver el runbook `docs/despliegue.md`).
- **Variables del servidor** (cargadas en cada stack de Portainer): `APP_ENV=prod`, `PUBLIC_BASE_URL` (los QR apuntan a la URL del frontend, puerto **10076**), `SESSION_SECRET`, las credenciales de PostgreSQL y del admin inicial, y los puertos publicados. El valor `pruebas` de `APP_ENV` sigue existiendo en el código (franja "Ambiente de pruebas") para el ensayo local del compose, pero no hay ambiente de pruebas en el servidor.

## Forma de trabajo: equipo backend + frontend
Cada fase la implementa un **equipo de agentes** (agent teams de Claude Code): el líder y dos compañeros, **backend** (dueño de `album-backend`, salvo `docs/`) y **frontend** (dueño de `album-frontend`). Trabajan **pantalla por pantalla**: el backend publica el contrato de los endpoints de la pantalla, el frontend lo acepta o pide cambios, los dos implementan en paralelo y el frontend lo integra contra la API real. El protocolo completo está en `docs/prompts/equipo-fullstack.md`.

## Principio rector
> **El participante hace una sola cosa, una sola vez, en menos de 20 segundos.** El sistema o el admin resuelven todo lo demás.

Sin contraseña para los participantes, sin app que descargar y sin pasos extra. Si se cae la señal no se pierde nada.

## Roles
- **Admin (con login):** es el **único rol de gestión** (no hay Operador). Hace todo: gestiona contactos y eventos (crea los álbumes), modera las fotos (las oculta, las vuelve a mostrar y las elimina), descarga el ZIP y la presentación, y en Rifas crea las rifas, carga el inventario de premios, arma la lista de participantes y los bloques, y **ejecuta los sorteos** desde la pantalla de sorteo.
- **Participante (registrado, sin contraseña):** se registra una vez en `/` con nombre e identidad. En cada evento al que entra recibe un boleto. Sube fotos, ve la galería, descarga fotos de a una y ve la presentación. **No puede borrar fotos.** Al registrarse queda en la lista de contactos y puede ser incluido en rifas.
- **Visitante (sin registrarse):** no ve nada de los eventos ni el listado de álbumes. Cualquier página de un evento lo lleva al registro de la raíz (`/`).

## Dominio
### Core
- **Contacto:** una persona (empleado, invitado o proveedor). Tiene nombre e **identidad, única en todo el sistema**. La identidad es el número de identidad de Honduras, de 13 dígitos con el formato **`0801-1997-04643`** (4-4-5). Se acepta con o sin guiones y se guarda normalizada con guiones; la unicidad se compara sobre esa forma. No se pide correo. Además tiene la fecha de alta y su origen (registro en un evento, alta manual o importación). Es la lista que se reutiliza entre módulos.
  - **Estado:** `activo` o `desactivado`, con el **motivo** y la fecha: "ganó [premio] en [rifa / bloque]" o "desactivado manualmente". Solo los contactos activos entran en los sorteos. El Admin puede desactivar y reactivar a mano.
  - Si alguien se registra en un evento con una identidad que ya existe, se reutiliza el mismo contacto: no se duplica. Así, quien se registra en un álbum es el mismo contacto que después entra en los sorteos.
  - Si el nombre llega distinto, se conserva el existente (ver "Decisiones pendientes").
- **Usuario Admin:** usuario y contraseña (hash). No es un contacto. El primero se crea con las variables `ADMIN_INITIAL_USERNAME` y `ADMIN_INITIAL_PASSWORD`.

### Fotos
- **Evento:** nombre, descripción, fecha, identificador público para la URL (slug) y fecha de creación. Tiene una URL pública y un QR. Cada evento tiene su álbum de fotos.
- **Registro en un evento:** une un contacto con un evento y le asigna un **número de boleto** que genera el sistema, consecutivo dentro del evento (#001, #002…). Se crea solo la primera vez que un participante registrado entra al evento (sin llenar nada). Un contacto tiene a lo sumo un registro por evento: si vuelve a entrar, recibe el mismo boleto.
- **Sesión de dispositivo:** un token que se genera al registrarse en `/` y se guarda en el navegador. Es **del contacto, no de un evento**: con el mismo token entra a todos los eventos. Si el participante vuelve a escanear un QR, entra directo. Si el token se pierde, se vuelve a registrar en `/` con la misma identidad y recupera su contacto y sus boletos. **Sin registro en ese teléfono no se puede ver nada:** el listado de álbumes, y en los eventos el álbum, el boleto, la subida, la presentación y la foto de un QR, redirigen al registro (`/?redirect=...`) y, al registrarse, vuelven a la página que se quería abrir.
- **Foto:** pertenece a un evento y al registro de quien la subió. Tiene su propia URL pública y su propio QR. Guarda el archivo en disco y en la BD su ruta, el nombre del archivo, una **descripción opcional**, la fecha de creación y `hidden_at` (si está oculta).

### Rifas (módulo independiente)
- **Rifa:** nombre, descripción opcional, fecha y estado (`borrador`, `abierta` o `cerrada`). No depende de ningún evento.
- **Premio (inventario):** pertenece a una rifa. Tiene nombre, foto opcional, cantidad y **orden** dentro del inventario. Cada unidad de un premio es un **lugar** que se sortea por separado: "Audífonos ×8" son 8 lugares.
- **Bloque:** pertenece a una rifa. Es un grupo ordenado de lugares (por ejemplo 10 de 50) que **se sortea completo de una sola vez**. Tiene su posición en la secuencia de la rifa y un estado (`pendiente` o `sorteado`). Un bloque sorteado queda bloqueado: no se le pueden mover premios ni cambiar de lugar.
- **Participante de la rifa:** un contacto incluido en la lista de esa rifa, con su **número de participante** (consecutivo dentro de la rifa, #001, #002…, es el que se ve en las bolas de la tómbola). Es elegible mientras el contacto esté **activo**.
- **Ganador:** el lugar (premio), el bloque, el contacto y la fecha y hora del sorteo.

## Funcionalidades
### Core
1. **Lista de contactos (Admin):**
   - Ver la lista con un resumen (total, activos, desactivados y desactivados por ganar), buscar por nombre, identidad o número, y filtrar por Todos, Activos o Desactivados.
   - Agregar, editar, importar y eliminar contactos. La identidad es única y se valida su formato (`0000-0000-00000`). No se puede eliminar un contacto que tiene un premio asignado, para no perder el historial.
   - **Desactivar y reactivar** a mano. Cada contacto desactivado muestra su motivo. Para reactivar a alguien que ya ganó, se pide confirmación.
   - Los registros de los eventos agregan contactos solos.
2. **QR:** el backend genera los QR del evento y de cada foto, y se pueden descargar para imprimir. **Un QR funciona mientras exista lo que apunta**, sin horario. Si ya no existe, la URL responde con un "ya no está disponible" claro.
3. **Tiempo real:** un canal que empuja cambios a los clientes conectados.
4. **Acceso del Admin:** login con usuario y contraseña. Todo lo de `/admin` y la pantalla de sorteo piden la sesión del Admin. No hay otros roles de gestión.

### Fotos
5. **Inicio = formulario de registro en la raíz (`/`):** es la ruta principal del sitio, y también adonde redirige cualquier página de un evento si el teléfono no está registrado. Pide solo **Nombre** e **Identidad** (con máscara `0000-0000-00000`), y en el mismo formulario muestra el aviso de privacidad: *"Las fotos que compartas serán visibles para los asistentes de los eventos."* Crea o reutiliza el contacto, genera el token del dispositivo y lleva al `redirect` (la página del evento que se quería abrir) o al listado de álbumes. Si el teléfono ya está registrado, `/` no muestra el formulario: muestra el listado.
   - **Entrada a un evento (`/e/$slug`, la URL y el QR del evento):** con el teléfono registrado, crea (o reutiliza) el registro en ese evento con su boleto. La primera vez muestra el boleto en grande y lleva al álbum; las siguientes va directo al álbum.
6. **Listado de álbumes (`/`, con el teléfono registrado):** muestra todos los eventos con su álbum, del más reciente al más viejo. Lo ve cualquier participante registrado; al tocar uno, entra al evento.
7. **Vista de álbum (tiempo real):** fotos con **infinite scroll**, de la más reciente a la más vieja, sin otros filtros. La API las entrega paginadas, con cursor. Las fotos ocultas solo las ve el Admin.
   - **Tiempo real:** todos los que tienen el álbum abierto reciben al instante las fotos nuevas, las que se ocultan y las que se borran, sin recargar la página. Se ve un indicador **"En vivo"**.
   - **Foto nueva:** si la persona está arriba del todo, la foto aparece al principio de la grilla con una animación corta. Si bajó a ver fotos más viejas, la grilla **no se mueve**: aparece una píldora "↑ 3 fotos nuevas" y, al tocarla, sube y las muestra.
   - **Foto oculta o borrada:** desaparece de la grilla (y de la presentación) de todos al instante. Si alguien la tenía abierta en su detalle, ve "Esta foto ya no está disponible".
   - **Reconexión:** si se corta la conexión, el indicador cambia a "Reconectando…". Al volver, el cliente pide al servidor lo que cambió desde el último evento que recibió (con `Last-Event-ID` en SSE) y no se pierde ninguna foto.
   - El cursor de la paginación (scroll hacia abajo) y los eventos en tiempo real (fotos arriba) no se pisan: una foto nueva nunca se duplica ni cambia lo que ya se cargó hacia abajo.
8. **Subida de fotos (en segundo plano):**
   - Se pueden elegir varias fotos a la vez, hasta el máximo que define `.env` (`MAX_PHOTOS_PER_UPLOAD`, valor inicial: 4).
   - **Cada foto se sube en su propio request**, con progreso individual. Si falla por la red, el frontend reintenta solo. El participante puede seguir navegando mientras tanto.
   - El endpoint tiene que aguantar reintentos sin duplicar fotos.
   - La descripción es opcional y no bloquea la subida.
   - Al terminar se muestra el aviso "3 fotos compartidas".
9. **Moderación (Admin):** oculta, vuelve a mostrar y elimina fotos.
10. **Descarga:** participantes y visitantes descargan de a una foto. El Admin descarga todas las fotos visibles del álbum en un ZIP.
11. **Presentación:** la API entrega las fotos visibles, ordenadas, para el slideshow.

### Rifas
12. **Crear la rifa (Admin):** nombre, fecha e **inventario de premios** (nombre, foto, cantidad), reordenable.
13. **Armar la lista de participantes (Admin):** elegir contactos de la lista general (todos, una selección o los registrados en un evento). Cada contacto entra una sola vez por rifa y recibe su número de participante.
14. **Administrar bloques (Admin):**
    - **Dividir automáticamente:** se indica el tamaño del bloque (por defecto 10) y el sistema reparte en bloques todos los lugares **que todavía no se sortearon**, siguiendo el orden del inventario. Los bloques ya sorteados no se tocan.
    - Mover lugares entre bloques arrastrándolos, crear bloques vacíos, eliminar bloques pendientes (sus premios vuelven a "Sin asignar") y reordenar la secuencia de bloques.
    - **Quitar un premio de un bloque** (✕ en el premio): vuelve a "Sin asignar".
    - **Eliminar un premio del inventario** (✕ en "Sin asignar"): baja en 1 la cantidad total de ese premio, previa confirmación.
    - No se puede cambiar nada de un bloque sorteado.
    - Resumen: total de premios, bloques, bloques sorteados, premios sin asignar y participantes elegibles. Avisa si un bloque tiene más premios que participantes elegibles.
15. **Sortear un bloque (Admin):**
    - El Admin elige el bloque (por defecto el siguiente pendiente) y presiona **SORTEAR BLOQUE**.
    - El **backend**, en **una sola transacción**, elige al azar (con `crypto.randomInt`, nunca en el frontend) **N participantes elegibles distintos** (N = lugares del bloque), le asigna a cada uno un lugar del bloque, **desactiva su contacto** (motivo: el premio, la rifa y el bloque, así salen de todos los sorteos siguientes) y marca el bloque como `sorteado`. El resultado completo se guarda **antes** de que empiece la animación.
    - Si hay menos participantes elegibles que lugares en el bloque, el sorteo no se ejecuta y avisa.
    - Un bloque se sortea una sola vez. Dos clicks seguidos o dos pantallas abiertas no pueden sortear el mismo bloque dos veces (bloqueo de fila o una condición de estado en el `UPDATE`).
16. **Pantalla de sorteo (para proyectar):** pantalla completa (1920×1080, se adapta a 1280×720) con la marca UNO:
    - A la izquierda, la lista de bloques con su estado. Al centro, el bloque actual con el resumen de premios, la **tómbola** y el botón **SORTEAR BLOQUE**. A la derecha, la lista de ganadores del bloque.
    - **Animación de tómbola:** el bombo gira unos 4 segundos y después salen **las N bolas una tras otra** (número del participante). Cada bola que sale agrega su ganador a la lista de la derecha. El bloque completo tarda unos 12 segundos.
    - Durante la tómbola, la lista lateral muestra el número de cada bola y su premio, pero **no el nombre**, para no adelantar el resultado.
    - **Revelación 1 a 1:** al terminar la tómbola se abre la pantalla de ganadores y se revelan **de a uno**:
      - En grande, la bola con el número, el nombre y el premio, con una animación de entrada y confeti.
      - Al costado, la lista del bloque se va completando: los revelados con su nombre, el actual resaltado y los que faltan con "?".
      - Se ve un contador "3 de 10".
      - `Espacio` o `→` revelan el siguiente y `←` vuelve al anterior. Después del último, `Espacio` cierra la pantalla.
    - La revelación es solo de presentación: todos los ganadores del bloque ya están guardados desde que se presionó SORTEAR.
    - Se maneja con teclado o con un control de presentaciones: `Espacio` sortea o avanza en la revelación, y `↑`/`↓` cambian de bloque.
17. **Resultados:** los ganadores de la rifa por bloque, con su premio y la hora del sorteo, más el inventario sin sortear.

## Criterios de aceptación de UX ("prueba de fuego")
1. Alguien de 60 años, con un teléfono viejo y poca señal, se registra y sube fotos sin pedir ayuda.
2. Si se cae internet 2 minutos no se pierde nada: las fotos se reintentan solas y el registro queda guardado en el teléfono.
3. Una foto subida aparece en los teléfonos que tienen el álbum abierto en menos de 2 segundos, sin recargar.
4. (Rifas) Un mismo contacto nunca gana dos veces en la misma rifa, un bloque nunca se sortea dos veces y nunca se asignan más premios que los del inventario.
5. (Rifas) El Admin sortea un bloque de 10 premios con una sola tecla, y la animación completa dura menos de 15 segundos.

## Decisiones pendientes (a definir en cada feature)
- **Nombre distinto para una identidad existente:** ¿se conserva el nombre guardado o se actualiza con el último?
- **Subidas idempotentes:** que el frontend mande un ID por archivo (UUID) para que un reintento no duplique la foto.
- **Tecnología del tiempo real:** SSE o WebSocket. Los clientes solo reciben eventos y las acciones van por REST, así que SSE alcanzaría (además trae reconexión y `Last-Event-ID` de serie). Hay que confirmar que el servidor o el proxy (Nginx/IIS) no corten las conexiones largas.
- **Límites de subida:** tamaño máximo por archivo y formatos permitidos.
- **Acceso y HTTPS en los ambientes:** ¿los celulares de los asistentes entran solo desde la red interna (wifi de la empresa) o también desde datos móviles? ¿Qué dominio y quién termina el TLS? Sin HTTPS, el navegador no habilita APIs que el frontend va a querer usar (por ejemplo `crypto.randomUUID` para las subidas idempotentes), y la cámara y el registro guardado en el teléfono funcionan peor. Hay que definirlo antes de la feature de subida de fotos.
- **Rifas:**
  - **Asignación del premio dentro del bloque:** ¿el primer número que sale gana el primer premio del bloque (en el orden del bloque), o los premios se reparten al azar entre los N ganadores? El mockup usa el orden del bloque.
  - ¿Hace falta registrar "no se presentó" y volver a sortear ese lugar?
  - ¿La pantalla proyectada se controla desde la misma computadora, o el Admin la maneja desde su celular (control remoto por tiempo real)?

## Convenciones
- API REST con respuestas JSON. **Todas las respuestas usan las clases `ApiResponse` y `ApiError`** de `src/shared/http/api-response.ts` (el código fuente es fijo, ver la especificación de la feature 1, fase 1):
  - **Éxito:** `{ statusCode, title, message, success: true, data, warnings? }`. `data` es `null` si no hay nada que devolver. `warnings` aparece solo cuando hay avisos que no impiden la operación (por ejemplo, las filas salteadas al importar contactos).
  - **Error:** `{ statusCode, title, message, success: false, data }`, que es lo que devuelve `ApiError.getResponse()`. En los errores de validación, `data` trae la lista de campos con problemas: `[{ path, message }]`.
  - `title` es un título corto para mostrar en la UI ("Datos inválidos", "No encontrado") y `message` explica qué pasó y qué hacer, **en español**.
  - El `statusCode` del cuerpo coincide siempre con el status HTTP.
  - El `requestId` no va en el cuerpo: viaja en el header `x-request-id`.
  - En el frontend, TanStack Query lee `data` en los éxitos y muestra `title` y `message` en los errores (con Sonner o junto al campo, según el caso).
- Código organizado por módulos (`core`, `photos`, `raffles`). Un módulo no importa nada de otro módulo que no sea Core.
- La configuración se lee de variables de entorno (`.env`): puerto, conexión a la BD, carpeta de uploads, secreto de sesión, credenciales iniciales del admin, URL base pública y `MAX_PHOTOS_PER_UPLOAD`. El `.env` no se commitea.
- Cada feature se documenta en `docs/features/[nombre-feature].md`.

## Features implementadas
_Ninguna completa todavía. La feature 1 tiene las fases 1 a 4 en producción: ver `docs/roadmap.md`._
