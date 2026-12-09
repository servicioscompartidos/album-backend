# Arquitectura del frontend (`album-frontend`)

Referencia de cómo se organiza el frontend. Toma la estructura del **kit de configuración de proyectos admin de la empresa** (Axios, TanStack Query, TanStack Router, Zustand, modal 401, capas `services` → `queries`/`mutation` → `pages`) y la adapta a las decisiones de este proyecto. **Manda sobre la estructura del frontend de la fase 1**: el frontend se migra a esta arquitectura al empezar la fase 3 de la feature 1.

## Diferencias con el kit de la empresa (decididas)

| Kit | En album | Por qué |
|---|---|---|
| Token JWT en `localStorage` (Zustand `persist`) + header `Bearer` | **Cookie `httpOnly` de sesión del Admin, 12 h.** Axios con `withCredentials`. El frontend nunca ve el token. | Un token en `localStorage` lo puede leer cualquier script de la página. |
| `axiosBasic` con `VITE_API_USERNAME`/`VITE_API_PASSWORD` para los endpoints públicos | **Sin Basic Auth.** Un solo Axios. Los endpoints del participante se autentican con su token de dispositivo. | Las variables `VITE_*` quedan dentro del bundle: cualquiera las ve en el navegador. |
| `VITE_API_BASE_URL` absoluta | `baseURL: '/api'` (mismo origen: proxy de Vite en desarrollo, nginx en producción). | Sin CORS y con la cookie funcionando igual en todos lados. |
| `ApiResponse { title, message, data?, status? }` | El formato real del backend: `{ statusCode, title, message, success, data, warnings? }`. | Son las clases `ApiResponse`/`ApiError` del backend. |
| 400 y 404 → `notFound()` en el interceptor | **404 → `notFound()` solo en los `loader`.** Un 400 de validación lo maneja el formulario (`setError` por campo). | Un 400 de un formulario no es una página inexistente. |
| `redirect()` lanzado desde el interceptor de Axios | Las redirecciones se hacen en `beforeLoad`/`loader` de las rutas. | Un `redirect` lanzado fuera de una ruta no lo atrapa el router. |
| Puerto 8080, Tailwind 3 (`tailwindcss init`), `plugin-react-swc` | Se queda lo de la fase 1: Vite en 5173 con proxy, **Tailwind 4** (`@tailwindcss/vite`), shadcn con el tema UNO, MSW y Playwright. | Ya está andando y desplegado. |

## Dependencias

Sobre lo que ya tiene el proyecto, se agregan:

```bash
pnpm add axios zustand
pnpm add -D @tanstack/react-router-devtools
```

No se instala `react-router-dom`: solo TanStack Router.

## Estructura de carpetas

```text
src/
├── features/
│   ├── axios/              # instancia de Axios, interceptores, tipos de respuesta
│   ├── tanstack-query/     # QueryClient, toasts globales, devtools
│   └── tanstack-router/    # router, componentes de pending / not found / error, devtools
├── routes/                 # rutas file-based (TanStack Router): solo beforeLoad, loader y qué página mostrar
├── pages/                  # una página por ruta, con su UI
├── components/
│   ├── layout/             # AdminLayout, EventLayout, EnvBanner
│   ├── modal-401/          # modal "Sesión expirada" del Admin
│   └── ui/                 # shadcn (tema UNO)
├── services/<modulo>/      # llamadas HTTP: <recurso>.service.ts
├── queries/<modulo>/       # queryOptions: <recurso>.queries.ts (las query keys viven acá)
├── mutation/<modulo>/      # hooks de useMutation: <accion>.mutation.ts
├── schemas/<modulo>/       # esquemas zod copiados del contrato (docs/api/contratos.md)
├── types/<modulo>/         # tipos inferidos de los esquemas
├── store/                  # Zustand: sesión del Admin, modal 401, registro del participante
├── config/                 # /config.json (ambiente) y banner
├── hooks/
├── lib/                    # utils (cn)
├── mocks/                  # MSW (VITE_USE_MOCKS=true)
├── main.tsx                # único entry: QueryClientProvider + RouterProvider (sin App.tsx)
└── index.css
e2e/                        # Playwright
```

Módulos: `auth`, `core` (contactos, salud), `photos` (eventos, registro, álbum), `raffles`.

## Flujo de datos

```text
routes/  (beforeLoad: sesión / registro · loader: ensureQueryData)
  → pages/  (useSuspenseQuery / useMutation)
    → queries/ · mutation/
      → services/
        → features/axios (api)
```

Ningún componente llama a Axios directo: siempre pasa por un `service`.

## Axios: `src/features/axios/`

`types/axios.type.ts`: el formato del backend.

```ts
export interface ApiResponse<T = null> {
  statusCode: number;
  title: string;
  message: string;
  success: boolean;
  data: T;
  warnings?: unknown[];
}

/** data de un 400 de validación */
export type ValidationIssue = { path: string; message: string };
```

`lib/axios.lib.ts`: una sola instancia.

```ts
import Axios, { isAxiosError } from 'axios';
import { API_TIMEOUT } from '../constants/axios.constants'; // 10 s; las subidas de fotos pasan su propio timeout
import { useModalUnauthorizedStore } from '@/store/modal-unauthorized.store';
import { useParticipantStore } from '@/store/participant.store';

export const api = Axios.create({
  baseURL: '/api',
  timeout: API_TIMEOUT,
  withCredentials: true, // cookie de sesión del Admin
  headers: { 'Content-Type': 'application/json' },
});

// Token de dispositivo del participante (si el teléfono está registrado).
api.interceptors.request.use((config) => {
  const token = useParticipantStore.getState().currentToken();
  if (token) config.headers['X-Device-Token'] = token;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (isAxiosError(error) && error.response?.status === 401) {
      const url = error.config?.url ?? '';
      // Sesión del Admin vencida (no aplica al propio login ni a /auth/me, que se usa para preguntar).
      if (url.startsWith('/admin') || url.startsWith('/raffles')) {
        useModalUnauthorizedStore.getState().openModalUnauthorized();
      }
    }
    return Promise.reject(error);
  },
);
```

Los services devuelven `data.data` (el `data` de `ApiResponse`) y dejan pasar el error: el manejo es global (toasts) o del formulario (`setError`).

## TanStack Query: `src/features/tanstack-query/`

- `QueryClient` con `staleTime` de 5 min, `QueryCache` y `MutationCache` con toasts globales:
  - Mutación exitosa: `toast.success(title, { description: message })` si la respuesta es un `ApiResponse`.
  - Error con respuesta: `toast.error(title, { description: message })`.
  - Error sin respuesta: `toast.error('Sin conexión', { description: 'No se recibió respuesta del servidor' })`.
  - **Silenciar** un toast: `meta: { showToast: false }` (por ejemplo en `/auth/me` y en los formularios que muestran el error junto al campo).
- Devtools de Query y de Router solo en desarrollo (`import.meta.env.PROD` → `null`), cargadas con `lazy`.

Plantillas:

```ts
// queries/core/contacts.queries.ts
export function getContactsOptions(params: ContactsParams) {
  return queryOptions({
    queryKey: ['contacts', params],
    queryFn: () => getContacts(params),
  });
}

// mutation/core/create-contact.mutation.ts
export function useCreateContactMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createContact,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['contacts'] }),
  });
}
```

## TanStack Router: `src/features/tanstack-router/`

- Router file-based (`@tanstack/router-plugin`, `autoCodeSplitting`) con `context: { queryClient }`, `defaultPreload: 'intent'`, `scrollRestoration: true`.
- `PendingComponent` ("Cargando…"), `NotFoundComponent` ("Página no encontrada", link al inicio) y `ErrorComponent` ("Algo salió mal"), con `div` (sin animaciones de framer-motion).
- `main.tsx` es el único entry: no hay `App.tsx`.

## Stores (Zustand): `src/store/`

| Store | Persistido | Contenido |
|---|---|---|
| `auth.store` | No | El Admin logueado (`{ id, username }`), cargado desde `GET /api/auth/me`. La fuente de verdad es la cookie: este store solo evita volver a preguntar en cada navegación. |
| `modal-unauthorized.store` | No | `isOpen`, `openModalUnauthorized`, `closeModalUnauthorized`. |
| `participant.store` | Sí (`localStorage`, clave `album-participante`) | Del teléfono (no de un evento): token de dispositivo, nombre e identidad, y el boleto de cada evento por `slug`. Es lo que permite volver a entrar a cualquier evento sin escribir nada. |

**Modal 401** (`components/modal-401/`): "Sesión expirada — Tu sesión terminó. Iniciá sesión nuevamente." Al aceptar limpia `auth.store`, cierra el modal y navega a `/admin/login?redirect=<ruta actual>`.

## Rutas y protección

| Grupo | Ruta | `beforeLoad` |
|---|---|---|
| Login | `/admin/login` | Si ya hay sesión (`ensureQueryData(meOptions())` responde), redirige a `/admin/eventos` (o al `redirect` de la URL). |
| Admin | `/admin/*`, `/sorteo/$rifaId` (layout `_admin`) | Sin sesión → `redirect({ to: '/admin/login', search: { redirect: location.href } })`. |
| Inicio | `/` | Sin registro: el formulario (nombre e identidad); al registrarse va al `redirect` o se queda en `/` con el listado. Con registro: el listado de álbumes. |
| Evento | `/evento/$slug` | Sin registro → `/`. Con registro: crea o reutiliza el registro en el evento (boleto) y lleva al álbum. |
| Evento | `/evento/$slug/album`, `/boleto`, `/subir`, `/presentacion`, `/f/$photoId` | **Sin registro en el teléfono → `redirect({ to: '/', search: { redirect: location.href } })`.** Al registrarse vuelve a la página que se quería abrir. |

Errores por status:

| Status | Qué pasa |
|---|---|
| 400 (validación) | El formulario pone cada `{ path, message }` en su campo con `setError`. Lo que no es de un campo va a un toast. |
| 401 en rutas del Admin | Modal "Sesión expirada". |
| 401 en rutas del evento | El token del teléfono ya no vale: se borra del `participant.store` y se redirige al registro (`/`). |
| 403 | Toast con `title` y `message`. |
| 404 en un `loader` | `notFound()` → `NotFoundComponent`. |
| 5xx / sin respuesta | Toast global. |

## Formularios

React Hook Form + `zodResolver` con los esquemas de `schemas/<modulo>/` (copiados del contrato). Botón con estado de carga (`isPending` de la mutación). Patrón de la página de login:

```tsx
const form = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { username: '', password: '' } });
const login = useLoginMutation();

const onSubmit = (values: LoginValues) =>
  login.mutateAsync(values).catch((error) => applyValidationErrors(error, form.setError));
```

`applyValidationErrors` vive en `features/axios/` y es el único lugar que traduce un 400 a errores de campo.

## Pruebas

Se mantienen las de la fase 1: vitest + Testing Library con MSW (`src/mocks/`) y Playwright en `e2e/` contra la API real. Cada `service` nuevo tiene su handler de MSW con el mismo contrato.

## Checklist de la migración (fase 3)

- [ ] Agregar `axios`, `zustand` y las devtools del router.
- [ ] Crear `features/axios`, `features/tanstack-query`, `features/tanstack-router` y mover ahí lo de `src/api/client.ts`, `query-client.ts` y `router.ts`.
- [ ] Pasar `src/api/core/*` y `src/api/contracts/*` a `services/`, `queries/`, `schemas/` y `types/`.
- [ ] `main.tsx` como único entry (sin `app.tsx`).
- [ ] Stores de Zustand y modal 401.
- [ ] Las pruebas y los e2e de la fase 1 siguen en verde.
