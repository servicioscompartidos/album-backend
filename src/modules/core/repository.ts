import { count, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { adminUsers, type AdminUser } from './schema.js';

/** `SELECT 1` contra la base. Rechaza si la base no responde. */
export async function pingDatabase(): Promise<void> {
    await db.execute(sql`select 1`);
}

/** Cantidad de admins en la tabla. */
export async function countAdmins(): Promise<number> {
    const [row] = await db.select({ total: count() }).from(adminUsers);
    return row?.total ?? 0;
}

/**
 * Inserta un admin si no existe otro con el mismo `username` (`ON CONFLICT DO NOTHING`).
 * Devuelve el admin creado, o `null` si ya existía (por ejemplo, si otro proceso lo creó a la vez).
 */
export async function insertAdminIfAbsent(username: string, passwordHash: string): Promise<AdminUser | null> {
    const [created] = await db
        .insert(adminUsers)
        .values({ username, passwordHash })
        .onConflictDoNothing({ target: adminUsers.username })
        .returning();
    return created ?? null;
}

export async function findAdminByUsername(username: string): Promise<AdminUser | null> {
    const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.username, username)).limit(1);
    return admin ?? null;
}

export async function findAdminById(id: string): Promise<AdminUser | null> {
    const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.id, id)).limit(1);
    return admin ?? null;
}

export async function updateLastLogin(id: string, at: Date): Promise<void> {
    await db.update(adminUsers).set({ lastLoginAt: at }).where(eq(adminUsers.id, id));
}
