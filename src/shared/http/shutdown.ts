import type { Server } from 'node:http';
import { logger } from '../logger.js';
import { closeAllLongResponses } from './long-responses.js';

export type ShutdownOptions = {
    /** Cierra los recursos externos (el pool de PostgreSQL) cuando el servidor ya no tiene conexiones. */
    closeResources: () => Promise<void>;
};

/**
 * Apagado ordenado: deja de aceptar conexiones, cierra los SSE (el cliente reconecta solo con `Last-Event-ID` al
 * contenedor nuevo), aborta los ZIP en curso, espera a que el servidor termine y cierra los recursos.
 * Devuelve `true` si todo cerró sin errores. No mata el proceso: eso lo decide quien llama.
 */
export async function gracefulShutdown(server: Server, options: ShutdownOptions): Promise<boolean> {
    let ok = true;
    const closed = new Promise<Error | undefined>((resolve) => {
        // `close` deja de aceptar conexiones nuevas y avisa cuando se fue la última.
        if (server.listening) server.close((error) => resolve(error));
        else resolve(undefined);
    });

    const counts = closeAllLongResponses();
    logger.info({ sse: counts.sse, zip: counts.zip }, 'Streams cerrados en el apagado');
    server.closeIdleConnections();

    const closeError = await closed;
    if (closeError !== undefined) {
        ok = false;
        logger.error({ err: closeError }, 'Error al cerrar el servidor HTTP');
    }
    try {
        await options.closeResources();
    } catch (error) {
        ok = false;
        logger.error({ err: error }, 'Error al cerrar el pool de PostgreSQL');
    }
    return ok;
}
