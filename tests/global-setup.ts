import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/** Antes de correr las pruebas, aplica las migraciones a la base de pruebas (la de `.env.test`). */
export default async function setup(): Promise<void> {
    const testEnv = parseEnv(readFileSync(new URL('../.env.test', import.meta.url), 'utf8'));
    const pool = new pg.Pool({ connectionString: testEnv.DATABASE_URL, connectionTimeoutMillis: 5_000 });
    try {
        await migrate(drizzle({ client: pool }), {
            migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url))
        });
    } catch (error) {
        throw new Error(
            `No se pudo migrar la base de pruebas (${testEnv.DATABASE_URL}). ¿Está levantada? Corré "docker compose up -d".`,
            { cause: error }
        );
    } finally {
        await pool.end();
    }
}
