import { db } from '../../db/client.js';
import { logger } from '../../shared/logger.js';
import {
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
import { toFotos } from './serializer.js';
import type { AlbumChangeType, AlbumEventoFoto, AlbumEventoId, AlbumReset } from './validators.js';

/**
 * Registro de cambios del álbum y su canal en vivo.
 * - `publishAlbumChange` es **la** función que publica: guarda el cambio en la misma transacción que la escritura y,
 *   después del commit, avisa a los suscriptores conectados del evento (pub/sub en memoria: hay una sola instancia).
 * - `loadReplay` arma lo que un cliente se perdió al reconectar (o un `reset`).
 */

export type AlbumChange = AlbumChangeRow;

/** Un evento SSE ya armado: su `id` es el del registro de cambios. */
export type AlbumMessage = {
    id: number;
    event: AlbumChangeType | 'reset';
    data: AlbumEventoFoto | AlbumEventoId | AlbumReset;
};

/** Retención del registro y tope de cambios que se reenvían: más que eso, el cliente recarga (`reset`). */
export const CHANGES_RETENTION_MS = 48 * 60 * 60 * 1000;
export const CHANGES_PURGE_INTERVAL_MS = 60 * 60 * 1000;
export const MAX_REPLAY = 500;

/* ------------------------------- Pub/sub en memoria ------------------------------- */

type Listener = (message: AlbumMessage) => void;
const subscribers = new Map<string, Set<Listener>>();

/** Suscribe a los cambios en vivo de un evento. Devuelve la función que borra la suscripción (idempotente). */
export function subscribeAlbum(eventId: string, listener: Listener): () => void {
    let set = subscribers.get(eventId);
    if (set === undefined) {
        set = new Set();
        subscribers.set(eventId, set);
    }
    set.add(listener);
    return () => {
        const current = subscribers.get(eventId);
        if (current === undefined) return;
        current.delete(listener);
        if (current.size === 0) subscribers.delete(eventId);
    };
}

/** Cuántos suscriptores hay conectados (de un evento o en total): para las pruebas de fugas. */
export function albumSubscriberCount(eventId?: string): number {
    if (eventId !== undefined) return subscribers.get(eventId)?.size ?? 0;
    let total = 0;
    for (const set of subscribers.values()) total += set.size;
    return total;
}

/* ------------------------------- Armado de los mensajes ------------------------------- */

/**
 * Arma los mensajes de una lista de cambios del mismo evento (en orden): una consulta de fotos, una de autores
 * y una de total para todos. Los `foto-nueva`/`foto-actualizada`/`foto-visible` de una foto que ya no está o está
 * oculta se omiten (los cambios posteriores la sacan igual).
 */
export async function buildMessages(eventId: string, changes: AlbumChange[]): Promise<AlbumMessage[]> {
    if (changes.length === 0) return [];
    const withPhoto = changes.filter(
        (c) => c.type === 'foto-nueva' || c.type === 'foto-actualizada' || c.type === 'foto-visible'
    );
    const rows = await findPhotosByIds([...new Set(withPhoto.map((c) => c.photoId))]);
    const visible = rows.filter((row) => row.hiddenAt === null);
    const fotos = new Map((await toFotos(visible)).map((foto) => [foto.id, foto]));
    const total = await countVisiblePhotos(eventId);

    const messages: AlbumMessage[] = [];
    for (const change of changes) {
        if (change.type === 'foto-oculta' || change.type === 'foto-eliminada') {
            messages.push({ id: change.id, event: change.type, data: { id: change.photoId, total } });
            continue;
        }
        const foto = fotos.get(change.photoId);
        if (foto !== undefined) messages.push({ id: change.id, event: change.type, data: { foto, total } });
    }
    return messages;
}

/* ------------------------------- Publicar ------------------------------- */

/** Una cola por evento: los mensajes salen en el orden en que se publicaron, aunque armarlos tarde distinto. */
const queues = new Map<string, Promise<void>>();

function notify(change: AlbumChange): void {
    const listeners = subscribers.get(change.eventId);
    if (listeners === undefined || listeners.size === 0) return;
    const previous = queues.get(change.eventId) ?? Promise.resolve();
    const next = previous
        .then(async () => {
            const [message] = await buildMessages(change.eventId, [change]);
            if (message === undefined) return;
            for (const listener of [...(subscribers.get(change.eventId) ?? [])]) listener(message);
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
export async function loadReplay(eventId: string, lastId: number): Promise<Replay> {
    const purged = await ensurePurgeMarker();
    const ultimoCambio = Math.max(await findLastChangeId(eventId), purged);
    const globalLast = Math.max(await findGlobalLastChangeId(), purged);
    if (lastId < purged || lastId > globalLast) return { reset: true, ultimoCambio };

    const changes = await listChangesAfter(eventId, lastId, MAX_REPLAY + 1);
    if (changes.length > MAX_REPLAY) return { reset: true, ultimoCambio };
    return { reset: false, messages: await buildMessages(eventId, changes) };
}
