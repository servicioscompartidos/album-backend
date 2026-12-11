# Objetivo
Que el nginx del frontend funcione detrás del proxy con certificado de TI (`https://momentos-que-nos-unen.uno-ca.com`). Tiene que confiar en `X-Forwarded-For` y `X-Forwarded-Proto` **solo cuando vienen del proxy de TI**, pasarle al backend la IP real de cada teléfono y `https`, y mandar HSTS solo cuando la conexión es HTTPS. Si alguien entra directo por `http://<host>:10076`, todo sigue funcionando como hoy y nadie puede falsear su IP.

# Contexto
- Leé `docs/despliegue.md`, `docs/frontend-arquitectura.md` y `docs/prompts/equipo-fullstack.md` (repo backend).
- Es la **fase 5 de 5** de la feature 3 "Fotos". La cadena en producción: **teléfono → proxy de TI (HTTPS) → nginx del frontend (`:10076` en el host, `8080` en el contenedor) → backend**.
- **Lo que ya está** en `nginx/default.conf.template`:
  - `/api/` hace de proxy al backend con `X-Forwarded-For $proxy_add_x_forwarded_for` y `X-Forwarded-Proto $scheme`, que hoy siempre es `http`;
  - SSE sin buffering, con un `proxy_read_timeout` de 1 h, y `client_max_body_size 25m`.
  - El Dockerfile usa la imagen `nginxinc/nginx-unprivileged` y su envsubst, con `NGINX_ENVSUBST_FILTER="^(APP_ENV|BACKEND_UPSTREAM)$"`.
- **Reparto con backend:** el backend sigue con `TRUST_PROXY: 1`, es decir, solo confía en este nginx. Por eso el nginx le tiene que mandar **un solo** `X-Forwarded-For`, con la IP real ya resuelta y reemplazando el que venía, y el protocolo real (`docs/prompts/feature-3-fase-5-https.md`).
- **No sabemos todavía la IP del proxy de TI.** Por eso va en una variable del stack, y los logs tienen que mostrar desde qué IP llega cada conexión para poder averiguarla.

# Tareas
1. **Variable `TRUSTED_PROXY_CIDR`** en el stack del frontend (`compose.deploy.yaml`, con default `127.0.0.1/32`, que en la práctica significa "ningún proxy de confianza"). Agregala al `NGINX_ENVSUBST_FILTER` del Dockerfile y documentala en el README. Es un solo CIDR, por ejemplo `10.20.30.40/32` o `10.20.30.0/24`.
2. **IP real** con el módulo `realip` de nginx: `set_real_ip_from ${TRUSTED_PROXY_CIDR}; real_ip_header X-Forwarded-For; real_ip_recursive on;`. Al backend, `proxy_set_header X-Forwarded-For $remote_addr;`, que reemplaza en vez de agregar.
   - Si la conexión no viene del proxy de confianza, el `X-Forwarded-For` que mande el cliente se ignora y `$remote_addr` es la IP de la conexión.
3. **Protocolo real:**
   - Con un `geo $realip_remote_addr` (la IP de la conexión, antes de `realip`), marcá si viene del proxy de confianza.
   - Con un `map`, armá `$album_forwarded_proto`: es el `X-Forwarded-Proto` recibido, solo si viene del proxy y vale `http` o `https`. En cualquier otro caso es `$scheme`.
   - Pasalo al backend como `X-Forwarded-Proto`.
4. **HSTS** (`Strict-Transport-Security: max-age=31536000`, sin `includeSubDomains`), solo cuando `$album_forwarded_proto` es `https`. Usá un `map` que dé cadena vacía en otro caso: `add_header` no manda un header vacío. Va en el snippet de headers de seguridad, así sale en el HTML y en los archivos estáticos. El backend no lo necesita.
5. **Log de acceso** con un `log_format` propio que incluya:
   - `$realip_remote_addr`, la IP de la conexión (el proxy de TI);
   - `$remote_addr`, la IP real del teléfono;
   - `$album_forwarded_proto`, el `X-Request-Id`, el estado y el tiempo.
   
   Así se puede leer la IP del proxy de TI en los logs de Portainer.
6. **Revisar la app para HTTPS:**
   - nada armado con `http://` fijo;
   - las URLs de la API relativas (`/api`);
   - el registro y los QR que muestra la app sin depender del origen.
   
   La presentación ya usa `navigator.wakeLock`, que con HTTPS empieza a funcionar. No hace falta cambiarla.
7. **Pruebas del nginx**, sin tocar los servidores de desarrollo: construí la imagen y levantala en un puerto libre con `BACKEND_UPSTREAM=http://host.docker.internal:3000`, que es el backend de desarrollo que ya corre.
   - **Sin proxy de confianza** (default): con `-H 'X-Forwarded-Proto: https'`, el `Set-Cookie` del login **no** lleva `Secure` y no hay HSTS.
   - **Con `TRUSTED_PROXY_CIDR`** en el rango de la red de Docker desde la que llega `curl` (por ejemplo `172.16.0.0/12`, o el que muestre el log): el `Set-Cookie` lleva `Secure`, hay HSTS y el log muestra la IP de `X-Forwarded-For` como `$remote_addr`.
   - **El SSE pasa sin buffering:** llega un `: ping` antes de 20 s.
   - **Limpieza:** borrá el contenedor y la imagen de prueba al terminar.
   - Las credenciales del admin salen del `.env` del backend sin mostrarlas, como en los e2e.
   - Si una prueba depende del cambio del backend, coordiná con backend por mensaje.

# Restricciones
- No cambies pantallas ni componentes, salvo que la revisión del punto 6 encuentre algo armado con `http://`.
- Sin dependencias nuevas.
- No toques los workflows. En `compose.deploy.yaml` solo agregás `TRUSTED_PROXY_CIDR`.
- **No hagas commits ni push.**
- **No corras `pnpm test:e2e`:** los e2e están pausados hasta el cierre del proyecto (decisión del usuario, 2026-12-11). No los borres.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` en verde. La imagen tiene que construir, y `nginx -t` tiene que pasar con y sin `TRUSTED_PROXY_CIDR`.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
