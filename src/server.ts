import { createApp } from './app.js';
import { env } from './config/env.js';
import { closeDb } from './db/client.js';
import { logger } from './shared/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const app = createApp();

const server = app.listen(env.PORT, (error?: Error) => {
    if (error) {
        logger.fatal({ err: error }, `No se pudo escuchar en el puerto ${env.PORT}`);
        process.exit(1);
    }
    logger.info(`API escuchando en http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

let shuttingDown = false;

/** Apagado ordenado: deja de aceptar conexiones, espera las que están en curso y cierra el pool de PostgreSQL. */
function shutdown(signal: NodeJS.Signals): void {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Apagando el servidor');

    const forceExit = setTimeout(() => {
        logger.error('El apagado tardó demasiado: se fuerza la salida');
        process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    server.close((closeError) => {
        closeDb()
            .then(() => {
                logger.info('Servidor y conexiones a la base cerrados');
                process.exit(closeError ? 1 : 0);
            })
            .catch((dbError: unknown) => {
                logger.error({ err: dbError }, 'Error al cerrar el pool de PostgreSQL');
                process.exit(1);
            });
    });
    server.closeIdleConnections();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
