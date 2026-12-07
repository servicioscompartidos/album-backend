import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { logger } from '../shared/logger.js';
import { closeDb, db } from './client.js';

/**
 * Aplica las migraciones pendientes de `drizzle/`. Se corre a mano (`pnpm db:migrate`)
 * o desde el servicio `migrator` del deploy; el servidor no lo ejecuta al arrancar.
 */
const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

try {
    await migrate(db, { migrationsFolder });
    logger.info({ migrationsFolder }, 'Migraciones aplicadas');
} catch (error) {
    logger.error({ err: error }, 'No se pudieron aplicar las migraciones');
    process.exitCode = 1;
} finally {
    await closeDb();
}
