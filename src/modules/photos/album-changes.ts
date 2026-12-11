import { sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { logger } from '../../shared/logger.js';
import {
    countPhotoSummary,
    countVisiblePhotos,
    deleteChangesBefore,
    findGlobalLastChangeId,
    findLastChangeId,
    findOldestChangeId,
    findPhotosByIds,
    insertChange,
    listChangesAfter,
    type Tx
} from './repository.js';
import type { AlbumChangeRow } from './schema.js';
import { toFotos, toFotosAdmin } from './serializer.js';
import type {
    AdminEventoFoto,
    AdminEventoId,
    AlbumChangeType,
    AlbumEventoFoto,
    AlbumEventoId,
    AlbumReset
} from './validators.js';

/**
 * Registro de cambios del álbum y su canal en vivo.
 * - `publishAlbumChange` es **la** función que publica: guarda el cambio en la misma transacción que la escritura y,
 *   después del commit, avisa a los suscriptores conectados del evento (pub/sub en memoria: hay una sola instancia).
 * - Cada cambio guarda la foto exacta del evento en ese momento (`visible_count`, `hidden_count`): de ahí salen el
 *   `total` y el `resumen` de los mensajes, también en los reenvíos.
 * - `loadReplay` arma lo que un cliente se perdió al reconectar (o un `reset`).
 */

export type AlbumChange = AlbumChangeRow;

/** Un evento SSE ya armado: su `id` es el del registro de cambios. */
export type AlbumMessage = {
    id: number;
    event: AlbumChangeType | 'reset';
    data: AlbumEventoFoto | AlbumEventoId | AdminEventoFoto | AdminEventoId | AlbumReset;
};

/** Para quién se arma el canal: el participante (solo fotos visibles, con `total`) o el Admin (todas, con `FotoAdmin` y `resumen`). */
export type Audience = 'participante' | 'admin';
const AUDIENCES: readonly Audience[] = ['participante', 'admin'];

/** Retención del registro y tope de cambios que se reenvían: más que eso, el cliente recarga (`reset`). */
export const CHANGES_RETENTION_MS = 48 * 60 * 60 * 1000;
export const CHANGES_PURGE_INTERVAL_MS = 60 * 60 * 1000;
export const MAX_REPLAY = 500;

/* ------------------------------- Pub/sub en memoria ------------------------------- */

type Listener = (message: AlbumMessage) => void;
const subscribers: Record<Audience, Map<string, Set<Listener>>> = { participante: new Map(), admin: new Map() };

/** Suscribe a los cambios en vivo de un evento. Devuelve la función que borra la suscripción (idempotente). */
export function subscribeAlbum(eventId: string, listener: Listener, audience: Audience = 'participante'): () => void {
    const byEvent = subscribers[audience];
    let set = byEvent.get(eventId);
    if (set === undefined) {
        set = new Set();
        byEvent.set(eventId, set);
    }
    set.add(listener);
    return () => {
        const current = byEvent.get(eventId);
        if (current === undefined) return;
        current.delete(listener);
        if (current.size === 0) byEvent.delete(eventId);
    };
}

/** Cuántos suscriptores hay conectados (de un evento o en total, de los dos canales): para las pruebas de fugas. */
export function albumSubscriberCount(eventId?: string): number {
    let total = 0;
    for (const audience of AUDIENCES) {
        if (eventId !== undefined) total += subscribers[audience].get(eventId)?.size ?? 0;
        else for (const set of subscribers[audience].values()) total += set.size;
    }
    return total;
}

/* ------------------------------- Armado de los mensajes ------------------------------- */

/**
 * Arma los mensajes de una lista de cambios del mismo evento (en orden): una consulta de fotos, una de autores
 * y una de total para todos. Participante: los `foto-nueva`/`foto-actualizada`/`foto-visible` de una foto que ya no
 * está o está oculta se omiten (los cambios posteriores la sacan igual). Admin: lleva `FotoAdmin` y `resumen`, también
 * en `foto-oculta`; se omiten los de una foto que ya no existe.
 */
export async function buildMessages(
    eventId: string,
    changes: AlbumChange[],
    audience: Audience = 'participante'
): Promise<AlbumMessage[]> {
    if (changes.length === 0) return [];
    if (audience === 'admin') return buildAdminMessages(eventId, changes);

    const withPhoto = changes.filter(
        (c) => c.type === 'foto-nueva' || c.type === 'foto-actualizada' || c.type === 'foto-visible'
    );
    const rows = await findPhotosByIds([...new Set(withPhoto.map((c) => c.photoId))]);
    const visible = rows.filter((row) => row.hiddenAt === null);
    const fotos = new Map((await toFotos(visible)).map((foto) => [foto.id, foto]));
    // Solo los cambios viejos (sin foto del momento) se cuentan ahora.
    const nowTotal = changes.some((c) => c.visibleCount === null) ? await countVisiblePhotos(eventId) : 0;

    const messages: AlbumMessage[] = [];
    for (const change of changes) {
        const total = change.visibleCount ?? nowTotal;
        if (change.type === 'foto-oculta' || change.type === 'foto-eliminada') {
            messages.push({ id: change.id, event: change.type, data: { id: change.photoId, total } });
            continue;
        }
        const foto = fotos.get(change.photoId);
        if (foto !== undefined) messages.push({ id: change.id, event: change.type, data: { foto, total } });
    }
    return messages;
}

/** El `resumen` guardado con el cambio (`null` si es un cambio anterior a que se guardara). */
function snapshotResumen(change: AlbumChange): { total: number; visibles: number; ocultas: number } | null {
    if (change.visibleCount === null || change.hiddenCount === null) return null;
    return {
        total: change.visibleCount + change.hiddenCount,
        visibles: change.visibleCount,
        ocultas: change.hiddenCount
    };
}

async function buildAdminMessages(eventId: string, changes: AlbumChange[]): Promise<AlbumMessage[]> {
    const withPhoto = changes.filter((c) => c.type !== 'foto-eliminada');
    const rows = await findPhotosByIds([...new Set(withPhoto.map((c) => c.photoId))]);
    const fotos = new Map((await toFotosAdmin(rows)).map((foto) => [foto.id, foto]));
    const nowResumen = changes.some((c) => c.visibleCount === null || c.hiddenCount === null)
        ? await countPhotoSummary(eventId)
        : null;

    const messages: AlbumMessage[] = [];
    for (const change of changes) {
        const resumen = snapshotResumen(change) ?? nowResumen ?? (await countPhotoSummary(eventId));
        if (change.type === 'foto-eliminada') {
            messages.push({ id: change.id, event: change.type, data: { id: change.photoId, resumen } });
            continue;
        }
        const foto = fotos.get(change.photoId);
        if (foto !== undefined) messages.push({ id: change.id, event: change.type, data: { foto, resumen } });
    }
    return messages;
}

/* ------------------------------- Publicar ------------------------------- */

/** Una cola por evento: los mensajes salen en el orden en que se publicaron, aunque armarlos tarde distinto. */
const queues = new Map<string, Promise<void>>();

function notify(change: AlbumChange): void {
    const audiences = AUDIENCES.filter((audience) => (subscribers[audience].get(change.eventId)?.size ?? 0) > 0);
    if (audiences.length === 0) return;
    const previous = queues.get(change.eventId) ?? Promise.resolve();
    const next = previous
        .then(async () => {
            for (const audience of audiences) {
                const [message] = await buildMessages(change.eventId, [change], audience);
                if (message === undefined) continue;
                for (const listener of [...(subscribers[audience].get(change.eventId) ?? [])]) listener(message);
            }
        })
        .catch((error: unknown) =>
            logger.error({ err: error, changeId: change.id }, 'No se pudo avisar un cambio del álbum')
        );
    queues.set(change.eventId, next);
    void next.then(() => {
        if (queues.get(change.eventId) === next) queues.delete(change.eventId);
    });
}

export type ChangeInput = { eventId: string; type: AlbumChangeType; photoId: string };

/**
 * Aplica una escritura y registra su cambio en **la misma transacción**; después del commit avisa a los
 * suscriptores. Si `apply` devuelve `publish: false` no se registra nada (por ejemplo, el reintento idempotente de una subida).
 */
export async function applyAndPublish<T>(
    input: ChangeInput,
    apply: (tx: Tx) => Promise<{ publish: boolean; value: T }>
): Promise<{ change: AlbumChange | null; value: T }> {
    const { change, value } = await db.transaction(async (tx) => {
        // Un cambio a la vez por evento: así la foto del momento de cada cambio es exacta y el orden de ids es el del commit.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.eventId}))`);
        const result = await apply(tx);
        const recorded = result.publish ? await insertChange(tx, input) : null;
        return { change: recorded, value: result.value };
    });
    if (change !== null) notify(change);
    return { change, value };
}

/**
 * Publica un cambio sin otra escritura (la fase 3 la usa para `foto-oculta` y `foto-visible`; si el cambio
 * va con la escritura, usar `applyAndPublish` para compartir la transacción).
 */
export async function publishAlbumChange(input: ChangeInput): Promise<AlbumChange> {
    const { change } = await applyAndPublish(input, () => Promise.resolve({ publish: true, value: undefined }));
    if (change === null) throw new Error('No se registró el cambio del álbum');
    return change;
}

/* ------------------------------- Retención y reenvío ------------------------------- */

/** El id más alto que ya se purgó: un cliente que quedó por debajo pudo perder cambios y tiene que recargar. */
let purgedUpTo = 0;
let purgeMarkerReady = false;

async function ensurePurgeMarker(): Promise<number> {
    if (!purgeMarkerReady) {
        // Tras un reinicio no se sabe qué se purgó antes: lo que está por debajo del más viejo que queda se da por perdido.
        const oldest = await findOldestChangeId();
        purgedUpTo = Math.max(purgedUpTo, oldest === null ? 0 : oldest - 1);
        purgeMarkerReady = true;
    }
    return purgedUpTo;
}

/** Borra los cambios de más de 48 horas. Devuelve cuántos. */
export async function purgeOldChanges(now: Date = new Date()): Promise<number> {
    await ensurePurgeMarker();
    const { count, maxId } = await deleteChangesBefore(new Date(now.getTime() - CHANGES_RETENTION_MS));
    if (maxId !== null) purgedUpTo = Math.max(purgedUpTo, maxId);
    return count;
}

let retentionTimer: NodeJS.Timeout | undefined;

/** Purga al arrancar y una vez por hora, sin bloquear (los errores solo se registran). */
export function startAlbumRetention(): void {
    if (retentionTimer !== undefined) return;
    const run = (): void => {
        purgeOldChanges().catch((error: unknown) =>
            logger.error({ err: error }, 'No se pudo purgar el registro del álbum')
        );
    };
    run();
    retentionTimer = setInterval(run, CHANGES_PURGE_INTERVAL_MS);
    retentionTimer.unref();
}

/**
 * El `ultimoCambio` que se le da al cliente: el último cambio del evento o, si no tiene (o ya se purgaron),
 * el marcador de purga. Así un cliente al día nunca queda "por debajo" del marcador.
 */
export async function getLastChangeId(eventId: string): Promise<number> {
    const purged = await ensurePurgeMarker();
    return Math.max(await findLastChangeId(eventId), purged);
}

export type Replay = { reset: true; ultimoCambio: number } | { reset: false; messages: AlbumMessage[] };

/**
 * Lo que se perdió un cliente que dice haber visto hasta `lastId`: los cambios del evento con `id` mayor, en orden.
 * `reset` si el id es más viejo que lo que se conserva, es mayor que el último que existe o hay demasiados pendientes.
 */
export async function loadReplay(
    eventId: string,
    lastId: number,
    audience: Audience = 'participante'
): Promise<Replay> {
    const purged = await ensurePurgeMarker();
    const ultimoCambio = Math.max(await findLastChangeId(eventId), purged);
    const globalLast = Math.max(await findGlobalLastChangeId(), purged);
    if (lastId < purged || lastId > globalLast) return { reset: true, ultimoCambio };

    const changes = await listChangesAfter(eventId, lastId, MAX_REPLAY + 1);
    if (changes.length > MAX_REPLAY) return { reset: true, ultimoCambio };
    return { reset: false, messages: await buildMessages(eventId, changes, audience) };
}
