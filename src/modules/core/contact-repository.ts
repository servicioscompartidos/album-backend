import { and, asc, count, eq, or, sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { contacts, type Contact } from './schema.js';

/** Código SQLSTATE de un error de `pg` (drizzle lo envuelve: el original queda en `cause`). */
export function pgErrorCode(error: unknown): string | undefined {
    let current: unknown = error;
    for (let depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth += 1) {
        if ('code' in current && typeof current.code === 'string') return current.code;
        current = 'cause' in current ? current.cause : undefined;
    }
    return undefined;
}

export const PG_UNIQUE_VIOLATION = '23505';
export const PG_FOREIGN_KEY_VIOLATION = '23503';

/** Escapa `\`, `%` y `_` para usar un texto literal dentro de un `LIKE`. */
export function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export type ContactFilter = { buscar?: string | undefined; estado: 'todos' | 'activos' | 'desactivados' };

const nameKey = sql`unaccent(lower(${contacts.name}))`;

function filterConditions(filter: ContactFilter): SQL | undefined {
    const conditions: SQL[] = [];
    if (filter.estado === 'activos') conditions.push(eq(contacts.status, 'activo'));
    if (filter.estado === 'desactivados') conditions.push(eq(contacts.status, 'desactivado'));

    const buscar = filter.buscar?.trim() ?? '';
    if (buscar !== '') {
        const byName = sql`${nameKey} LIKE unaccent(lower(${`%${escapeLike(buscar)}%`})) ESCAPE '\\'`;
        const digits = buscar.replace(/\D/g, '');
        const search =
            digits === '' ? byName : or(byName, sql`replace(${contacts.identidad}, '-', '') LIKE ${`%${digits}%`}`);
        if (search !== undefined) conditions.push(search);
    }
    return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function listContacts(
    filter: ContactFilter,
    page: { pagina: number; porPagina: number }
): Promise<{ rows: Contact[]; total: number }> {
    const where = filterConditions(filter);
    const [totalRow] = await db.select({ total: count() }).from(contacts).where(where);
    const rows = await db
        .select()
        .from(contacts)
        .where(where)
        .orderBy(asc(nameKey), asc(contacts.id))
        .limit(page.porPagina)
        .offset((page.pagina - 1) * page.porPagina);
    return { rows, total: totalRow?.total ?? 0 };
}

/** Resumen de toda la lista (no depende de la búsqueda ni del filtro). */
export async function summarizeContacts(): Promise<{
    total: number;
    activos: number;
    desactivados: number;
    desactivadosPorPremio: number;
}> {
    const [row] = await db
        .select({
            total: sql<number>`count(*)::int`,
            activos: sql<number>`(count(*) filter (where ${contacts.status} = 'activo'))::int`,
            desactivados: sql<number>`(count(*) filter (where ${contacts.status} = 'desactivado'))::int`,
            desactivadosPorPremio: sql<number>`(count(*) filter (where ${contacts.status} = 'desactivado' and ${contacts.deactivationKind} = 'premio'))::int`
        })
        .from(contacts);
    return row ?? { total: 0, activos: 0, desactivados: 0, desactivadosPorPremio: 0 };
}

export async function findContactById(id: string): Promise<Contact | null> {
    const [contact] = await db.select().from(contacts).where(eq(contacts.id, id)).limit(1);
    return contact ?? null;
}

export async function findContactByIdentidad(identidad: string): Promise<Contact | null> {
    const [contact] = await db.select().from(contacts).where(eq(contacts.identidad, identidad)).limit(1);
    return contact ?? null;
}

/** Alta manual. `null` si la identidad ya existe (sin carrera: `ON CONFLICT DO NOTHING`). */
export async function insertManualContact(input: { name: string; identidad: string }): Promise<Contact | null> {
    const [created] = await db
        .insert(contacts)
        .values({ name: input.name, identidad: input.identidad, origin: 'manual' })
        .onConflictDoNothing({ target: contacts.identidad })
        .returning();
    return created ?? null;
}

/** Edita nombre y/o identidad. `null` si no existe. Lanza el error de `pg` `23505` si la identidad es de otro. */
export async function updateContactFields(
    id: string,
    fields: { name?: string | undefined; identidad?: string | undefined }
): Promise<Contact | null> {
    const [updated] = await db
        .update(contacts)
        .set({
            ...(fields.name !== undefined ? { name: fields.name } : {}),
            ...(fields.identidad !== undefined ? { identidad: fields.identidad } : {})
        })
        .where(eq(contacts.id, id))
        .returning();
    return updated ?? null;
}

/** Desactiva a mano solo si estaba activo. `null` si no existe o ya estaba desactivado. */
export async function deactivateContactManually(id: string, at: Date): Promise<Contact | null> {
    const [updated] = await db
        .update(contacts)
        .set({
            status: 'desactivado',
            deactivationKind: 'manual',
            deactivationReason: 'Desactivado manualmente',
            deactivatedAt: at
        })
        .where(and(eq(contacts.id, id), eq(contacts.status, 'activo')))
        .returning();
    return updated ?? null;
}

/** Reactiva solo si estaba desactivado. `null` si no existe o ya estaba activo. */
export async function reactivateContact(id: string): Promise<Contact | null> {
    const [updated] = await db
        .update(contacts)
        .set({ status: 'activo', deactivationKind: null, deactivationReason: null, deactivatedAt: null })
        .where(and(eq(contacts.id, id), eq(contacts.status, 'desactivado')))
        .returning();
    return updated ?? null;
}

/** Borra el contacto (sus sesiones de dispositivo caen por cascade). `false` si no existía. */
export async function deleteContact(id: string): Promise<boolean> {
    const deleted = await db.delete(contacts).where(eq(contacts.id, id)).returning({ id: contacts.id });
    return deleted.length > 0;
}

/**
 * Inserta un lote de la importación en una transacción (`origin = 'importacion'`).
 * Devuelve las identidades que se crearon; las que ya existían no se tocan.
 */
export async function insertImportedContacts(rows: { name: string; identidad: string }[]): Promise<Set<string>> {
    if (rows.length === 0) return new Set();
    return db.transaction(async (tx) => {
        const inserted = await tx
            .insert(contacts)
            .values(rows.map((row) => ({ name: row.name, identidad: row.identidad, origin: 'importacion' as const })))
            .onConflictDoNothing({ target: contacts.identidad })
            .returning({ identidad: contacts.identidad });
        return new Set(inserted.map((row) => row.identidad));
    });
}
