import { sql } from 'drizzle-orm';
import { db } from '../../db/client.js';

/** `SELECT 1` contra la base. Rechaza si la base no responde. */
export async function pingDatabase(): Promise<void> {
    await db.execute(sql`select 1`);
}
