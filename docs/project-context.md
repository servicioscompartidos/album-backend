# Contexto del proyecto: album-backend

## Descripción
Backend de una plataforma para **eventos internos** de la empresa. El centro es el **evento** y su **lista de participantes** (la lista de asistencia), y sobre eso funcionan dos módulos:

- **Eventos y participantes** (en Core): el Admin crea el evento y carga la lista de invitados (importación o alta manual). **La lista decide quién entra al evento.** Durante el evento **pasa lista** y marca a los presentes: solo los presentes entran en las rifas. El QR no marca presente ni suma gente a la lista.
- **Fotos:** los invitados se registran **una sola vez** en la raíz del sitio (`/`) con **nombre e identidad**, y desde ahí ven el listado de sus álbumes. Se entra a un evento con su URL o su QR, solo si su identidad está en la lista del evento; ahí ven su boleto y suben fotos, ven la galería, descargan fotos y ven la presentación. **El álbum es en tiempo real.**
- **Rifas:** cada rifa es **de un evento**: un inventario de premios y sorteos entre los **presentes** de ese evento. Quien gana no vuelve a ganar en ese evento (en otro evento sí puede).

La **persona** (nombre e identidad, única en todo el sistema) se guarda una sola vez y se reutiliza entre eventos: quien se registra en un álbum es la misma persona que figura en la lista del evento y que entra en sus rifas.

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
| **Core** | Personas (contactos), usuario Admin, autenticación, sesión de dispositivo, **eventos** (slug y QR) y **participantes del evento** (invitados, presentes, excluidos del sorteo, boleto), generación de QR, canal de tiempo real (SSE). | Primero |
| **Fotos** | Fotos de un evento, subida, moderación, descarga y ZIP, presentación, álbum en tiempo real. | Después de eventos y participantes |
| **Rifas** | Rifas de un evento, inventario de premios, bloques, sorteos y ganadores. | Después |

**Reglas:**
- Fotos y Rifas dependen solo de Core. **Fotos y Rifas no dependen entre sí.** Los eventos y sus participantes viven en Core porque los usan los dos.
- Lo que comparten (personas, eventos y participantes del evento) se lee siempre a través del servicio de Core, nunca desde las tablas de otro módulo.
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
| Tiempo real | Canal en Core por **SSE** (helper en `src/shared/http/sse.ts`, lo estrenó la importación de la feature 1, fase 5). Lo usa la importación y lo van a usar el álbum (fotos nuevas, ocultas y borradas) y, si hace falta, la pantalla de sorteo. Decidido: SSE también para el álbum (sin WebSocket). |

Por defecto, salvo que una feature diga otra cosa: `multer` para la subida, `sharp` para volver a codificar las fotos y generar las miniaturas, `qrcode` para los QR, `archiver` para el ZIP (en streaming), `argon2` para el hash de contraseñas, sesión del Admin en una cookie `httpOnly` de **12 horas** (`Secure` solo cuando el sitio tenga HTTPS: hoy producción es HTTP y el navegador no guardaría la cookie). **La sesión vive solo en la cookie, firmada con `SESSION_SECRET`** (sin tabla de sesiones): vale hasta que vence; "Cerrar sesión" la borra del navegador, pero una cookie ya emitida no se puede revocar desde el servidor (para invalidarlas todas, se cambia `SESSION_SECRET`) y logs con `pino`.

### Frontend (proyecto aparte, como referencia)
- **Vite + React + TypeScript** (`strict`), SPA. En desarrollo, Vite hace de proxy de `/api` hacia el backend (`http://localhost:3000`), así el navegador ve un solo origen y la cookie de sesión funciona igual que en los ambientes desplegados.
- **TanStack Router**, para el ruteo, con rutas tipadas y parámetros de búsqueda validados.
- **Arquitectura del frontend:** `docs/frontend-arquitectura.md` (estructura del kit de proyectos admin de la empresa: Axios, Zustand, modal 401, capas `services` → `queries`/`mutation` → `pages`, adaptada a la sesión por cookie). Manda sobre la estructura de la fase 1.
- **TanStack Query**, para el fetching, el infinite scroll de las fotos (`useInfiniteQuery`), las subidas en segundo plano y la caché que actualiza el tiempo real.
- Rutas previstas del frontend (orientan el diseño de la API):

| Ruta | Pantalla | Acceso |
|---|---|---|
| `/` | Registro del invitado (nombre e identidad); con el teléfono registrado, el listado de álbumes | Público / Participante |
| `/evento/$slug` | Entrada del evento (valida la lista y lleva al álbum) | Participante en la lista del evento |
| `/evento/$slug/boleto` | Boleto | Participante en la lista del evento |
| `/evento/$slug/album` | Álbum en tiempo real | Participante en la lista del evento |
| `/evento/$slug/subir` | Subir fotos | Participante en la lista del evento |
| `/evento/$slug/presentacion` | Presentación | Participante en la lista del evento |
| `/f/$photoId` | Foto (destino del QR de la foto) | Participante del evento de la foto |
| `/admin/login` | Login del Admin | Público |
| `/admin/eventos`, `/admin/eventos/$id/fotos` | Eventos y moderación de fotos | Admin |
| `/admin/participantes` | Participantes de un evento (se elige el evento): invitados, presentes, pasar lista, excluidos y, con Rifas, ganadores | Admin |
| `/admin/rifas`, `/admin/rifas/$id/bloques` | Rifas de un evento, inventario y bloques | Admin |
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
| `--sidebar` (panel admin) | `azul-uno`, con `amarillo` para el ítem activo (texto `azul-uno` sobre amarillo) | #002E6D / #FFD100 |

  - **Componentes previstos:** `Button`, `Input`, `Form` (React Hook Form), `Card`, `Badge`, `Dialog`, `AlertDialog` (confirmaciones: eliminar, quitar de la lista), `Sheet` (menús y "mover premio" en móvil), `Table` (participantes y moderación; la paginación y los filtros son del servidor), `Tabs` / `ToggleGroup` (filtros), `Skeleton` (carga del álbum), `Progress` (subidas), `Sonner` (avisos como "3 fotos compartidas"), `DropdownMenu` y `Sidebar` (panel admin).
  - **No se usa** un `Button` amarillo con texto blanco ni `azul-acento` como fondo con texto blanco: no cumplen el contraste mínimo (ver el sistema de diseño).
  - La tómbola, la revelación de ganadores y la grilla masonry son componentes propios, no de shadcn.
- Diseño: sistema de diseño basado en el Brandbook UNO (https://claude.ai/artifact/A9Ug7h9PUZXrR9ZNKkQxkK). Mockups: `docs/design/mockup.html` (álbum) y `docs/design/sorteo-bloques.html` (rifas: bloques, contactos y pantalla de sorteo; su vista "Contactos" es la base visual de Participantes).
- **Todo es responsive, mobile first.** Los participantes entran desde el celular (QR), así que el diseño base es para 390px y se amplía para tablet (≥720px) y escritorio (≥1100px):
  - **Álbum:** 2 columnas de fotos en móvil, 3 en tablet y 4 en escritorio. En móvil, el botón "Subir fotos" queda fijo abajo, junto con el progreso de las subidas en curso. "Subir fotos" ofrece "Tomar foto" y "Elegir de la galería".
  - **Admin (fotos, bloques y participantes):** pasar lista se hace desde el celular, con la búsqueda y un botón "Presente" grande por persona. las tablas pasan a tarjetas en móvil. Como arrastrar y soltar no funciona en pantallas táctiles, los premios también se mueven **tocándolos** y eligiendo el bloque de destino en una lista.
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
- **Admin (con login):** es el **único rol de gestión** (no hay Operador). Hace todo: crea los eventos (y sus álbumes), carga la lista de participantes de cada evento y **pasa lista**, modera las fotos (las oculta, las vuelve a mostrar y las elimina), descarga el ZIP y la presentación, y en Rifas crea las rifas de un evento, carga el inventario de premios y los bloques, y **ejecuta los sorteos** desde la pantalla de sorteo.
- **Participante (registrado, sin contraseña):** se registra una vez en `/` con nombre e identidad. Entra a un evento (URL o QR) **solo si su identidad está en la lista** que carga el Admin, y ahí ve su boleto. Sube fotos, ve la galería, descarga fotos de a una y ve la presentación. **No puede borrar fotos.** Entra en las rifas de ese evento cuando el Admin lo marca **presente** al pasar lista.
- **Visitante (sin registrarse):** no ve nada de los eventos ni el listado de álbumes. Cualquier página de un evento lo lleva al registro de la raíz (`/`).

## Dominio
### Core
- **Persona (contacto):** una persona (empleado, invitado o proveedor). Tiene nombre e **identidad, única en todo el sistema**. La identidad es el número de identidad de Honduras, de 13 dígitos con el formato **`0801-1997-04643`** (4-4-5). Se acepta con o sin guiones y se guarda normalizada con guiones; la unicidad se compara sobre esa forma. No se pide correo. Además tiene la fecha de alta y su origen (registro, alta manual o importación). **Se guarda una sola vez y se reutiliza en todos los eventos**, pero no tiene pantalla propia: el Admin la ve a través de la lista de cada evento.
  - Si alguien se registra o se importa con una identidad que ya existe, se reutiliza la misma persona: no se duplica.
  - Si el nombre llega distinto, se conserva el existente (ver "Decisiones pendientes").
  - **No tiene estado global.** Lo que antes era "activo/desactivado" del contacto pasa a ser **por evento** (ver "Participante del evento"). Las columnas `status`, `deactivation_*` de `contacts` (feature 1, fase 5) se retiran en la feature 2, fase 2.
- **Usuario Admin:** usuario y contraseña (hash). No es una persona de los eventos. El primero se crea con las variables `ADMIN_INITIAL_USERNAME` y `ADMIN_INITIAL_PASSWORD`.
- **Evento:** nombre, descripción, fecha, identificador público para la URL (slug) y fecha de creación. Tiene una URL pública y un QR. Cada evento tiene su lista de participantes, su álbum de fotos y sus rifas.
- **Participante del evento (lista de asistencia):** une una persona con un evento. Una persona está a lo sumo una vez en la lista de cada evento.
  - **Boleto:** número consecutivo dentro del evento (#001, #002…), asignado cuando el Admin suma a la persona a la lista (por importación o alta manual). Es el mismo número que se ve en las bolas de la tómbola.
  - **Asistencia:** `invitado` (cargado por el Admin, todavía no llegó) o `presente` (con la fecha y hora en que el Admin lo marcó al pasar lista). El Admin puede desmarcar a un presente. **Solo sirve para el sorteo:** entrar al evento depende de estar en la lista, no de estar presente. El QR no marca presente (los valores `qr` de `present_by` y `added_via` quedan en la base sin uso).
  - **Excluido del sorteo:** el Admin puede excluir a alguien de las rifas **de ese evento**, con un motivo, y volver a incluirlo. No afecta otros eventos.
  - **Ganador:** si ganó en alguna rifa del evento (lo escribe el sorteo, feature de Rifas). No vuelve a ganar en ese evento; en otros eventos sí puede.
  - **Elegible para las rifas del evento:** presente, no excluido y sin premio en ese evento.
- **Sesión de dispositivo:** un token que se genera al registrarse en `/` y se guarda en el navegador. Es **del contacto, no de un evento**: con el mismo token entra a todos los eventos. Si el participante vuelve a escanear un QR, entra directo (si está en la lista de ese evento). Si el token se pierde, se vuelve a registrar en `/` con la misma identidad y recupera su contacto y sus boletos. **Sin registro en ese teléfono no se puede ver nada:** el listado de álbumes, y en los eventos el álbum, el boleto, la subida, la presentación y la foto de un QR, redirigen al registro (`/?redirect=...`) y, al registrarse, vuelven a la página que se quería abrir.

### Fotos
- **Foto:** pertenece a un evento y al participante del evento que la subió. Tiene su propia URL pública y su propio QR. Guarda en disco la imagen (ya achicada) y su **miniatura**, y en la BD sus rutas, el ancho y el alto, el **ID de subida** que manda el teléfono (para que un reintento no la duplique), una **descripción opcional** (la puede editar quien la subió), la fecha de creación y `hidden_at` (si está oculta). **Quien la subió se muestra en el detalle de la foto** ("Subida por Ana Pérez"), no en la grilla. Solo fotos: no hay videos.

### Rifas
- **Rifa:** pertenece a **un evento**. Nombre, descripción opcional, fecha y estado (`borrador`, `abierta` o `cerrada`). Un evento puede tener varias rifas.
- **Premio (inventario):** pertenece a una rifa. Tiene nombre, foto opcional, cantidad y **orden** dentro del inventario. Cada unidad de un premio es un **lugar** que se sortea por separado: "Audífonos ×8" son 8 lugares.
- **Bloque:** pertenece a una rifa. Es un grupo ordenado de lugares (por ejemplo 10 de 50) que **se sortea completo de una sola vez**. Tiene su posición en la secuencia de la rifa y un estado (`pendiente` o `sorteado`). Un bloque sorteado queda bloqueado: no se le pueden mover premios ni cambiar de lugar.
- **Participantes de la rifa:** no hay una lista aparte: son los **participantes elegibles del evento** (presentes, no excluidos y sin premio en el evento) en el momento de sortear. La bola de la tómbola muestra su **número de boleto**.
- **Ganador:** el lugar (premio), el bloque, el participante del evento y la fecha y hora del sorteo. Un participante gana a lo sumo un premio por evento (restricción única en la base).

## Funcionalidades
### Core
1. **Participantes del evento (Admin, `/admin/participantes`):** la lista de asistencia de un evento. Se entra eligiendo el evento.
   - **Antes del evento, cargar a los invitados:** importar Excel o CSV (en segundo plano, con barra de avance por SSE) o agregar a mano (nombre e identidad, formato `0000-0000-00000`). Si la persona ya existe en el sistema, se suma a la lista del evento; solo se saltea si ya estaba en esa lista.
   - **Durante el evento, pasar lista:** buscar por nombre, identidad o boleto y marcar **Presente** (y desmarcar). Solo el Admin marca presentes: entrar con el QR no cuenta como asistencia.
   - Ver la lista con un resumen (invitados, presentes, excluidos y, con Rifas, ganadores) y filtrar por Todos, Invitados, Presentes, Excluidos y Ganadores.
   - **Excluir del sorteo** a alguien de ese evento, con un motivo, y volver a incluirlo.
   - Editar el nombre o la identidad de una persona, y **quitarla de la lista** del evento (no se puede si ganó un premio en ese evento, para no perder el historial).
   - **Ganadores (con Rifas):** en la lista, cada ganador muestra su premio, la rifa y el bloque; y hay una vista de ganadores del evento.
2. **QR:** el backend genera los QR del evento y de cada foto, y se pueden descargar para imprimir. **Un QR funciona mientras exista lo que apunta**, sin horario. Si ya no existe, la URL responde con un "ya no está disponible" claro.
3. **Tiempo real:** un canal que empuja cambios a los clientes conectados.
4. **Acceso del Admin:** login con usuario y contraseña. Todo lo de `/admin` y la pantalla de sorteo piden la sesión del Admin. No hay otros roles de gestión.

### Fotos
5. **Inicio = formulario de registro en la raíz (`/`):** es la ruta principal del sitio, y también adonde redirige cualquier página de un evento si el teléfono no está registrado. Pide solo **Nombre** e **Identidad** (con máscara `0000-0000-00000`), y en el mismo formulario muestra el aviso de privacidad: *"Las fotos que compartas serán visibles para los asistentes de los eventos."* Crea o reutiliza el contacto, genera el token del dispositivo y lleva al `redirect` (la página del evento que se quería abrir) o al listado de álbumes. Si el teléfono ya está registrado, `/` no muestra el formulario: muestra el listado.
   - **Entrada a un evento (`/evento/$slug`, la URL y el QR del evento):** sin registro en el teléfono, primero el formulario de `/` y después vuelve al evento. Con el teléfono registrado, valida que la identidad esté en la **lista del evento**: si está, entra al álbum; si no, muestra "No estás en la lista de este evento" (con "¿No sos vos? Cambiar de persona"). Quien no está en la lista igual queda registrado: si el Admin lo agrega después, al volver a escanear entra sin llenar nada. Entrar no marca presente ni suma a la lista. En todas las páginas del evento se ve un chip con el boleto (`Boleto #012`) que abre `/evento/$slug/boleto`.
6. **Listado de álbumes (`/`, con el teléfono registrado):** muestra **solo los eventos en cuya lista está la persona**, del más reciente al más viejo; al tocar uno, entra al evento. Sin eventos: "Todavía no estás en ningún evento".
7. **Vista de álbum (tiempo real):** fotos con **infinite scroll**, de la más reciente a la más vieja, sin otros filtros. La API las entrega paginadas, con cursor. Las fotos ocultas solo las ve el Admin.
   - **Tiempo real:** todos los que tienen el álbum abierto reciben al instante las fotos nuevas, las que se ocultan y las que se borran, sin recargar la página. Se ve un indicador **"En vivo"**.
   - **Foto nueva:** si la persona está arriba del todo, la foto aparece al principio de la grilla con una animación corta. Si bajó a ver fotos más viejas, la grilla **no se mueve**: aparece una píldora "↑ 3 fotos nuevas" y, al tocarla, sube y las muestra.
   - **Foto oculta o borrada:** desaparece de la grilla (y de la presentación) de todos al instante. Si alguien la tenía abierta en su detalle, ve "Esta foto ya no está disponible".
   - **Reconexión:** si se corta la conexión, el indicador cambia a "Reconectando…". Al volver, el cliente pide al servidor lo que cambió desde el último evento que recibió (con `Last-Event-ID` en SSE) y no se pierde ninguna foto.
   - El cursor de la paginación (scroll hacia abajo) y los eventos en tiempo real (fotos arriba) no se pisan: una foto nueva nunca se duplica ni cambia lo que ya se cargó hacia abajo.
8. **Subida de fotos (en segundo plano):**
   - Puede subir fotos **cualquier persona de la lista del evento** (presente o no), en cualquier momento mientras el evento exista.
   - Se pueden elegir varias fotos a la vez, hasta el máximo que define `.env` (`MAX_PHOTOS_PER_UPLOAD`, valor inicial: 4).
   - **El navegador achica cada foto antes de subirla** (lado mayor de 2560 px, JPEG): sube rápido con datos móviles. El servidor la vuelve a codificar sin metadatos (sin la ubicación GPS) y genera la **miniatura** para la grilla. La descarga es esa imagen, no el original del teléfono.
   - **Solo fotos:** JPEG, PNG y WebP (las HEIC del iPhone llegan convertidas por el teléfono o por el navegador). Los videos y otros archivos se rechazan con un aviso claro.
   - **Cada foto se sube en su propio request**, con progreso individual. Si falla por la red, el frontend reintenta solo. El participante puede seguir navegando mientras tanto.
   - El endpoint tiene que aguantar reintentos sin duplicar fotos.
   - La descripción es opcional y no bloquea la subida.
   - Al terminar se muestra el aviso "3 fotos compartidas".
9. **Moderación (Admin):** oculta, vuelve a mostrar y elimina fotos.
10. **Descarga:** participantes y visitantes descargan de a una foto. El Admin descarga todas las fotos visibles del álbum en un ZIP.
11. **Presentación:** la API entrega las fotos visibles, ordenadas, para el slideshow. La abren **el Admin** (desde el panel, con su sesión: la computadora que proyecta no necesita estar registrada) **y los participantes de la lista** (desde el álbum).

### Rifas
12. **Crear la rifa (Admin):** dentro de un evento: nombre, fecha e **inventario de premios** (nombre, foto, cantidad), reordenable.
13. **Participantes de la rifa:** no se arma una lista: entran los elegibles del evento (presentes, no excluidos y sin premio en el evento). La pantalla muestra cuántos son en cada momento.
14. **Administrar bloques (Admin):**
    - **Dividir automáticamente:** se indica el tamaño del bloque (por defecto 10) y el sistema reparte en bloques todos los lugares **que todavía no se sortearon**, siguiendo el orden del inventario. Los bloques ya sorteados no se tocan.
    - Mover lugares entre bloques arrastrándolos, crear bloques vacíos, eliminar bloques pendientes (sus premios vuelven a "Sin asignar") y reordenar la secuencia de bloques.
    - **Quitar un premio de un bloque** (✕ en el premio): vuelve a "Sin asignar".
    - **Eliminar un premio del inventario** (✕ en "Sin asignar"): baja en 1 la cantidad total de ese premio, previa confirmación.
    - No se puede cambiar nada de un bloque sorteado.
    - Resumen: total de premios, bloques, bloques sorteados, premios sin asignar y participantes elegibles. Avisa si un bloque tiene más premios que participantes elegibles.
15. **Sortear un bloque (Admin):**
    - El Admin elige el bloque (por defecto el siguiente pendiente) y presiona **SORTEAR BLOQUE**.
    - El **backend**, en **una sola transacción**, elige al azar (con `crypto.randomInt`, nunca en el frontend) **N participantes elegibles distintos** (N = lugares del bloque), le asigna a cada uno un lugar del bloque (queda como **ganador en ese evento**, así sale de los sorteos siguientes del evento) y marca el bloque como `sorteado`. El resultado completo se guarda **antes** de que empiece la animación.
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
4. (Rifas) Una misma persona nunca gana dos veces en el mismo evento, solo ganan presentes, un bloque nunca se sortea dos veces y nunca se asignan más premios que los del inventario.
5. (Rifas) El Admin sortea un bloque de 10 premios con una sola tecla, y la animación completa dura menos de 15 segundos.

## Decisiones pendientes (a definir en cada feature)
_Decididas para la feature 3 (2026-12-10):_
- **Acceso y HTTPS:** los asistentes entran **también con datos móviles**. El sitio se publica en internet con dominio y HTTPS: **TI pone el dominio y el proxy con certificado**, que reenvía al puerto del frontend. La app se adapta en la feature 3, fase 5 (`X-Forwarded-Proto`, cookies `Secure`, `PUBLIC_BASE_URL`, SSE a través de los proxies).
- **Tiempo real:** **SSE** (los clientes solo reciben; las acciones van por REST; reconexión con `Last-Event-ID`). nginx y el proxy de TI no tienen que cortar ni bufferizar las conexiones largas.
- **Subidas idempotentes:** el frontend manda un ID por archivo (UUID); un reintento con el mismo ID devuelve la foto ya guardada.
- **Límites de subida:** solo fotos (JPEG, PNG, WebP), 15 MB por archivo como tope del servidor (el navegador ya las achica), hasta `MAX_PHOTOS_PER_UPLOAD` por vez.

_Siguen pendientes:_
- **Nombre distinto para una identidad existente:** ¿se conserva el nombre guardado o se actualiza con el último?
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
_Ninguna documentada todavía. La feature 1 tiene las fases 1 a 4 en producción y la 5 en `dev`: ver `docs/roadmap.md`._
