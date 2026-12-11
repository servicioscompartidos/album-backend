/**
 * Registro de las respuestas largas abiertas (streams SSE y ZIP en curso), para cerrarlas en el apagado ordenado:
 * si no, `server.close()` espera para siempre a que el cliente se vaya.
 */

export type LongResponseKind = 'sse' | 'zip';

const open = new Map<symbol, { kind: LongResponseKind; abort: () => void }>();

/** Anota una respuesta larga con la función que la cierra. Devuelve la que la saca del registro (idempotente). */
export function trackLongResponse(kind: LongResponseKind, abort: () => void): () => void {
    const key = Symbol(kind);
    open.set(key, { kind, abort });
    return () => {
        open.delete(key);
    };
}

export function openLongResponseCount(): number {
    return open.size;
}

/** Cierra todas las respuestas largas abiertas y dice cuántas de cada tipo. */
export function closeAllLongResponses(): { sse: number; zip: number } {
    const counts = { sse: 0, zip: 0 };
    for (const [key, entry] of [...open]) {
        open.delete(key);
        try {
            entry.abort();
        } finally {
            counts[entry.kind] += 1;
        }
    }
    return counts;
}
