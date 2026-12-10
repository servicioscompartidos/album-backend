import type { Response } from 'express';
import { openSse, type SseStream } from '../../shared/http/sse.js';
import { loadReplay, subscribeAlbum, type AlbumMessage, type Audience, type Replay } from './album-changes.js';

/** Cuánto espera el cliente antes de reconectar (`retry:`). */
export const STREAM_RETRY_MS = 3_000;

/**
 * Abre el stream SSE del álbum de un evento. Los errores de acceso (401/403/404) se resolvieron **antes**, como JSON.
 * Sin carreras: se suscribe **antes** de leer los cambios pendientes, los que lleguen mientras tanto se guardan
 * y se mandan después de los reenviados, y se descartan los repetidos por `id`.
 */
export async function streamAlbum(
    res: Response,
    eventId: string,
    lastId: number | undefined,
    audience: Audience = 'participante'
): Promise<void> {
    let replaying = lastId !== undefined;
    let clientGone = false;
    const buffer: AlbumMessage[] = [];
    const sent = new Set<number>();
    let stream: SseStream | undefined;

    const emit = (message: AlbumMessage): void => {
        if (sent.has(message.id)) return;
        sent.add(message.id);
        stream?.send(message.event, message.data, message.id);
    };
    const unsubscribe = subscribeAlbum(
        eventId,
        (message) => {
            if (replaying) buffer.push(message);
            else emit(message);
        },
        audience
    );
    res.once('close', () => {
        clientGone = true;
        unsubscribe();
    });

    try {
        const replay: Replay | null = lastId === undefined ? null : await loadReplay(eventId, lastId, audience);
        if (clientGone) {
            unsubscribe();
            return;
        }
        stream = openSse(res, { retryMs: STREAM_RETRY_MS, onClose: unsubscribe });

        if (replay?.reset === true) {
            // El id del `reset` es el último cambio: no entra en `sent` (podría coincidir con un cambio real).
            stream.send('reset', { ultimoCambio: replay.ultimoCambio }, replay.ultimoCambio);
        } else if (replay !== null) {
            for (const message of replay.messages) emit(message);
        }
        replaying = false;
        for (const message of buffer.splice(0)) emit(message);
    } catch (error) {
        unsubscribe();
        throw error;
    }
}
