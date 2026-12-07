import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../shared/logger.js';
import * as schema from './schema.js';

/** Pool único de conexiones a PostgreSQL. */
export const pool = new pg.Pool({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 5_000
});

// Un cliente inactivo que pierde la conexión (por ejemplo, si se reinicia la base) no tiene que tumbar el proceso.
pool.on('error', (error) => {
    logger.error({ err: error }, 'Error en una conexión inactiva de PostgreSQL');
});

/** Instancia de Drizzle sobre el pool, con los esquemas de todos los módulos. */
export const db = drizzle({ client: pool, schema });

export type Database = typeof db;

/** Cierra el pool (apagado ordenado y fin de las pruebas). */
export async function closeDb(): Promise<void> {
    await pool.end();
}
