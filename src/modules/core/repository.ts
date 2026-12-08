import { count, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { adminUsers, contacts, deviceSessions, type AdminUser, type Contact } from './schema.js';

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

/* ------------------------------- Contactos y sesiones de dispositivo ------------------------------- */

/** Lo que necesita el registro: el contacto (nuevo o existente) y el hash del token de la sesión nueva. */
export type RegisterContactInput = { name: string; identidad: string; tokenHash: string };

/**
 * En una transacción: crea el contacto si no existe (`origin = 'registro'`) o reutiliza el existente
 * (sin tocar su nombre), y le crea una sesión de dispositivo nueva.
 * Seguro con dos registros simultáneos de la misma identidad: `INSERT … ON CONFLICT (identidad) DO NOTHING`
 * espera al otro insert y, si no insertó, el `SELECT` (READ COMMITTED) ya ve el contacto confirmado.
 */
export async function registerContactSession(
    input: RegisterContactInput
): Promise<{ contact: Contact; created: boolean }> {
    return db.transaction(async (tx) => {
        const [inserted] = await tx
            .insert(contacts)
            .values({ name: input.name, identidad: input.identidad, origin: 'registro' })
            .onConflictDoNothing({ target: contacts.identidad })
            .returning();

        let contact = inserted;
        if (contact === undefined) {
            [contact] = await tx.select().from(contacts).where(eq(contacts.identidad, input.identidad)).limit(1);
        }
        if (contact === undefined) {
            // Solo si alguien borró el contacto entre el insert y el select: lo trata el manejador de errores (500).
            throw new Error('No se pudo crear ni encontrar el contacto del registro');
        }

        await tx.insert(deviceSessions).values({ contactId: contact.id, tokenHash: input.tokenHash });
        return { contact, created: inserted !== undefined };
    });
}

/** La sesión de dispositivo con ese hash de token y su contacto, o `null` si no existe. */
export async function findDeviceSessionByTokenHash(
    tokenHash: string
): Promise<{ sessionId: string; contact: Pick<Contact, 'id' | 'name' | 'identidad'> } | null> {
    const [row] = await db
        .select({
            sessionId: deviceSessions.id,
            id: contacts.id,
            name: contacts.name,
            identidad: contacts.identidad
        })
        .from(deviceSessions)
        .innerJoin(contacts, eq(contacts.id, deviceSessions.contactId))
        .where(eq(deviceSessions.tokenHash, tokenHash))
        .limit(1);
    if (row === undefined) return null;
    return { sessionId: row.sessionId, contact: { id: row.id, name: row.name, identidad: row.identidad } };
}

export async function touchDeviceSession(sessionId: string, at: Date): Promise<void> {
    await db.update(deviceSessions).set({ lastSeenAt: at }).where(eq(deviceSessions.id, sessionId));
}
