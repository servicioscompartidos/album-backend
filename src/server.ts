import { createApp } from './app.js';
import { env } from './config/env.js';
import { closeDb } from './db/client.js';
import { ensureInitialAdmin } from './modules/core/index.js';
import { startAlbumRetention } from './modules/photos/index.js';
import { gracefulShutdown } from './shared/http/shutdown.js';
import { logger } from './shared/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

// Antes de escuchar: si no hay ningún admin, crea el inicial con ADMIN_INITIAL_*. Si falla, el proceso sale con 1
// (Docker lo reinicia; en el deploy, el migrator ya creó la tabla antes de arrancar el backend).
try {
    await ensureInitialAdmin();
} catch (error) {
    logger.fatal({ err: error }, 'No se pudo preparar el admin inicial');
    await closeDb().catch(() => undefined);
    process.exit(1);
}

// Purga el registro de cambios del álbum al arrancar y cada hora (sin bloquear el arranque).
startAlbumRetention();

const app = createApp();

const server = app.listen(env.PORT, (error?: Error) => {
    if (error) {
        logger.fatal({ err: error }, `No se pudo escuchar en el puerto ${env.PORT}`);
        process.exit(1);
    }
    logger.info(`API escuchando en http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

let shuttingDown = false;

/**
 * Apagado ordenado (`gracefulShutdown`): deja de aceptar conexiones, cierra los SSE y aborta los ZIP en curso, espera
 * al servidor y cierra el pool de PostgreSQL. Cabe holgado en el `stop_grace_period` (15 s); `forceExit` es la red de seguridad.
 */
function shutdown(signal: NodeJS.Signals): void {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Apagando el servidor');

    const forceExit = setTimeout(() => {
        logger.error('El apagado tardó demasiado: se fuerza la salida');
        process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    void gracefulShutdown(server, { closeResources: closeDb }).then((ok) => {
        if (ok) logger.info('Servidor y conexiones a la base cerrados');
        process.exit(ok ? 0 : 1);
    });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
