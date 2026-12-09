# Objetivo
Gestión de contactos del Admin en el backend: listar con resumen, búsqueda, filtro y paginación; alta y edición; desactivar y reactivar; eliminar; e **importación masiva en segundo plano con el avance por SSE**.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Core > Contacto", funcionalidad 1 "Lista de contactos", "Convenciones") y `docs/prompts/equipo-fullstack.md` (el protocolo con frontend).
- Es la **fase 5 de 5** de la feature "Base del proyecto y Core". Las fases 1 a 4 están hechas. La fase 4 dejó la tabla `contacts` (`status`, `deactivation_reason`, `deactivated_at`, `origin`), `device_sessions`, el esquema zod de la identidad en `src/modules/core/validators.ts` y `requireAdmin` (fase 3). Seguí los mismos patrones (`ApiResponse`/`ApiError`, `validate`, repository/service/routes en `src/modules/core`).
- Todas las rutas de esta fase son del Admin: van con `requireAdmin`.
- **Rifas todavía no existe.** Lo que depende de los premios queda preparado: el tipo de desactivación `premio` (lo va a escribir el sorteo) y el `409` al eliminar un contacto con premio (lo va a disparar la FK de la tabla de ganadores).
- La importación puede ser de decenas de miles de filas: el navegador lee el archivo (Excel o CSV), manda las filas como JSON, el backend las procesa por lotes en segundo plano y el Admin ve el avance por **SSE**. Es el primer uso de SSE del proyecto: el helper tiene que quedar reutilizable para el tiempo real de la feature 2.

# Tareas
1. **Migración** (`pnpm db:generate`, `drizzle/0003_*.sql`):
   - Enum `contact_deactivation_kind` (`manual` | `premio`) y columna `deactivation_kind` (nullable) en `contacts`. Es lo que separa "desactivados por ganar" en el resumen y lo que pide confirmación al reactivar.
   - `CREATE EXTENSION IF NOT EXISTS unaccent` (para buscar "Jose" y encontrar "José"). Si drizzle-kit no la genera, agregala a mano en la migración.
   - Regla: `status = 'activo'` ⇔ `deactivation_kind`, `deactivation_reason` y `deactivated_at` en `null`. Un `CHECK` en la base si drizzle lo permite sin fricción; si no, se cumple en el servicio y se prueba.
2. **Contacto en las respuestas** (un solo serializador): `{ id, name, identidad, status, deactivationKind, deactivationReason, deactivatedAt, origin, createdAt }` (fechas en ISO).
3. **`GET /api/contactos`**, query validada con zod:
   - `buscar` (opcional, `trim`, máx. 100): busca en el nombre sin distinguir mayúsculas ni tildes (`unaccent(lower(...)) LIKE`), y si trae dígitos, también en la identidad sin guiones (`0801199` encuentra `0801-1997-04643`). Escapá `%` y `_`.
   - `estado`: `todos` (default) | `activos` | `desactivados`.
   - `pagina` (default 1, mín. 1) y `porPagina` (default 50, entre 1 y 100).
   - Orden: nombre (sin tildes, ascendente) y después `id`, estable entre páginas.
   - `200` con `data: { contactos: Contacto[], paginacion: { pagina, porPagina, total, totalPaginas }, resumen: { total, activos, desactivados, desactivadosPorPremio } }`. El **resumen es de toda la lista** (no depende de `buscar` ni de `estado`); `paginacion.total` sí es del filtro.
4. **`POST /api/contactos`**, body `{ name, identidad }` (los mismos esquemas de la fase 4, sin duplicarlos): crea con `origin = 'manual'`, `201` `Contacto agregado`. Si la identidad ya existe: `409`, title `Identidad repetida`, message `Ya hay un contacto con esa identidad: {nombre}.`, `data: { path: ['identidad'] }` para que el frontend lo ponga en el campo. Sin carrera: `ON CONFLICT (identidad) DO NOTHING` o capturar la violación única (nunca un 500).
5. **`PATCH /api/contactos/:id`** (`id` uuid validado), body `{ name?, identidad? }` (al menos uno): `200` `Contacto actualizado`. `404` `Contacto no encontrado` / `Puede que lo hayan eliminado. Actualizá la lista.`. Identidad de otro contacto: el mismo `409` del punto 4.
6. **`POST /api/contactos/:id/desactivar`**: `status = 'desactivado'`, `deactivation_kind = 'manual'`, `deactivation_reason = 'Desactivado manualmente'`, `deactivated_at = now()`. `200` `Contacto desactivado`. Si ya estaba desactivado: `409` `Ya está desactivado` (no se pisa el motivo de un premio).
7. **`POST /api/contactos/:id/reactivar`**, body opcional `{ confirmar?: boolean }`: limpia los tres campos de desactivación. Si `deactivation_kind = 'premio'` y no viene `confirmar: true`: `409`, title `Confirmación necesaria`, message `{nombre} ganó un premio. Si lo reactivás, vuelve a entrar en los sorteos.`, `data: { requiereConfirmacion: true, motivo }`. Si ya estaba activo: `409` `Ya está activo`. `200` `Contacto reactivado`.
8. **`DELETE /api/contactos/:id`**: borra el contacto (sus `device_sessions` caen por cascade). `200` `Contacto eliminado`, `data: null`. Si la base rechaza el borrado por una FK (`23503`, el caso de los ganadores de Rifas): `409`, title `No se puede eliminar`, message `Este contacto tiene un premio asignado. Desactivalo en su lugar.`. Hacé la traducción de `23503` de forma genérica en el servicio de contactos (no depende de ninguna tabla de Rifas).
9. **Helper SSE reutilizable** (`src/shared/http/sse.ts`): abre el stream con `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive` y **`X-Accel-Buffering: no`**; `flushHeaders()`; `send(event, data)` que escribe `event:` + `data:` (JSON en una línea) + `id:` incremental; comentario `: ping` cada 15 s; limpia el intervalo y los listeners cuando el cliente se desconecta (`req.on('close')`); `close()`. Los errores **antes** de abrir el stream (401, 404) siguen siendo `ApiError` JSON normales.
10. **Importación** (`src/modules/core/contact-import.ts` o similar):
    - **`POST /api/contactos/importaciones`**, body `{ nombreArchivo: string, filas: [{ fila: number, name: string, identidad: string }] }`. `fila` es el número de fila en la planilla (encabezado = 1). Los valores llegan crudos: el backend valida cada fila, no el frontend. Entre 1 y **50.000** filas (`400` si no). **Esta ruta acepta hasta 10 MB de JSON**; el parser global sigue en 1 MB y no tiene que cortarla antes (montala con su propio `express.json({ limit: '10mb' })` y hacé que el global la saltee). Responde **`202`** `Importación iniciada`, `data: { importacion: { id, total } }`, y el procesamiento sigue en segundo plano.
    - **Una importación a la vez:** si hay una en curso, `409` `Importación en curso` / `Esperá a que termine la importación anterior.`, con `data: { importacion: { id } }` (así el frontend se reengancha a esa).
    - **Procesamiento** por lotes de 500 (inyectable en las pruebas para forzar varios lotes): cada fila se valida con los esquemas de la fase 4; la primera aparición de una identidad gana y las siguientes son `repetida` (indicá la fila original); las válidas se insertan con `origin = 'importacion'` en una transacción por lote con `INSERT … ON CONFLICT (identidad) DO NOTHING RETURNING identidad`, y las que no vuelven son `yaExistia` (**el contacto existente no se toca**: ni nombre ni estado). Cediendo el event loop entre lotes.
    - **Estado en memoria** (el backend corre en una sola instancia): `{ id, nombreArchivo, estado: 'procesando' | 'terminada' | 'fallida', total, procesadas, creadas, yaExistian, invalidas, repetidas, avisos }`. Se conserva **15 minutos** después de terminar. Si el backend se reinicia a mitad de camino se pierde el estado, pero lo creado queda y reimportar el mismo archivo es seguro (lo existente se saltea). Dejalo escrito en el contrato.
    - **Avisos** (`warnings` del resultado): una entrada por fila **inválida o repetida**, `{ fila, identidad, motivo }` con motivo en español (`Identidad inválida`, `Nombre vacío o muy corto`, `Repetida en la fila 12`). Las que ya existían **no** se listan, solo se cuentan (`yaExistian`): reimportar la lista completa no puede devolver miles de avisos. Máximo 1.000 avisos; si hay más, `avisosOmitidos` con la cantidad.
    - **`GET /api/contactos/importaciones/:id/eventos`** (SSE): al conectarse manda enseguida el estado actual y después:
      - `progreso` después de cada lote: `data` = cuerpo de `ApiResponse` `200` `Importando contactos`, message `Procesadas {procesadas} de {total} filas.`, `data: { importacion: { id, estado, total, procesadas, creadas, yaExistian, invalidas, repetidas } }`.
      - `fin`: `ApiResponse` `200` `Importación terminada`, message `Se agregaron {creadas} contactos. {yaExistian} ya existían y {invalidas + repetidas} filas se saltearon.` (armalo bien en singular/plural y sin las partes en cero), `data: { importacion: {...} }`, `warnings: avisos`. Después de `fin` el servidor cierra el stream.
      - `fallo`: cuerpo de `ApiError` `500` `La importación se interrumpió`, con lo creado hasta ese momento en `data`. Lo creado queda. No uses el nombre `error` (choca con el evento de conexión de `EventSource`).
      - Si la importación ya terminó, manda `fin` y cierra. Id desconocido o vencido: `404` `Importación no encontrada` (JSON, antes de abrir el stream).
    - **`GET /api/contactos/importaciones/:id`**: el mismo estado como `ApiResponse` normal (`200`, o `404`). El frontend lo usa si el stream se corta, y para que un `401` pase por Axios y muestre el modal.
11. **Contrato** en `docs/api/contratos.md`, sección "Fase 5: contactos del Admin": cada endpoint con sus esquemas zod, ejemplos JSON completos de éxito y de cada error, el formato de los eventos SSE (con un ejemplo crudo del stream: `event:`/`id:`/`data:` y el `: ping`), el ciclo de vida de la importación y qué pasa si se reinicia el servidor. Publicalo **antes de implementar** y mandá `CONTRATO contactos` a frontend.
12. **Pruebas** (vitest + supertest, contra la base de pruebas, identidades distintas por prueba):
    - Todas las rutas sin sesión: `401`.
    - Listado: paginación (último parcial, `totalPaginas`), orden estable, filtro por estado, búsqueda por nombre con y sin tildes y por identidad parcial sin guiones, `%` en `buscar` no rompe nada, resumen de toda la lista (con un contacto `premio` insertado a mano cuenta en `desactivadosPorPremio`).
    - Alta: `201` con `origin = 'manual'`; identidad repetida (en otro formato) `409` con `path`; datos inválidos `400`.
    - Edición: nombre, identidad, identidad de otro `409`, id inexistente `404`, body vacío `400`.
    - Desactivar/reactivar: motivo y fecha; desactivar dos veces `409`; reactivar un `premio` sin confirmar `409` con `requiereConfirmacion` y con `confirmar: true` `200`; los campos quedan en `null`.
    - Eliminar: `200` y sus sesiones de dispositivo borradas (el token deja de servir en `GET /api/participantes/me`); con una tabla temporal de prueba que referencia `contacts` con `ON DELETE RESTRICT`: `409`.
    - Importación: `202`; con lote de 2 y 5 filas llegan varios `progreso` y un `fin` con los conteos exactos; fila inválida, repetida en el archivo y ya existente (el existente conserva su nombre y su estado); más de 1.000 inválidas → 1.000 avisos y `avisosOmitidos`; segunda importación en curso `409` con el `id`; conectarse al terminar recibe `fin` directo; id desconocido `404`; 0 y 50.001 filas `400`; un body de ~5 MB pasa (el límite global de 1 MB no la corta) y en otra ruta sigue cortando.
    - Helper SSE: headers (`X-Accel-Buffering: no`) y que al desconectarse el cliente se limpia el intervalo.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError` (también el `data` de cada evento SSE). Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Ningún módulo importa de otro que no sea `core`.
- No crees tablas de Rifas ni de eventos. No cambies el registro del participante (fase 4) salvo para reutilizar sus esquemas.
- Sin dependencias nuevas (SSE a mano con Express; nada de librerías de colas).
- No toques `compose.deploy.yaml` ni los workflows. No toques `docs/` salvo `docs/api/contratos.md` y el README.
- `pnpm typecheck`, `pnpm lint` y `pnpm test` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
