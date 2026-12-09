import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { events, type EventRow } from './schema.js';

export async function listEvents(): Promise<EventRow[]> {
    return db.select().from(events).orderBy(desc(events.eventDate), desc(events.createdAt));
}

export async function findEventById(id: string): Promise<EventRow | null> {
    const [row] = await db.select().from(events).where(eq(events.id, id)).limit(1);
    return row ?? null;
}

/** Alta. `null` si el slug ya existe (sin carrera: `ON CONFLICT DO NOTHING` sobre la restricción única). */
export async function insertEvent(input: {
    name: string;
    description: string | null;
    eventDate: string;
    slug: string;
}): Promise<EventRow | null> {
    const [created] = await db.insert(events).values(input).onConflictDoNothing({ target: events.slug }).returning();
    return created ?? null;
}

/** Edita campos. `null` si no existe. Lanza el error de `pg` `23505` si el slug es de otro evento. */
export async function updateEventFields(
    id: string,
    fields: {
        name?: string | undefined;
        description?: string | null | undefined;
        eventDate?: string | undefined;
        slug?: string | undefined;
    }
): Promise<EventRow | null> {
    const [updated] = await db
        .update(events)
        .set({
            ...(fields.name !== undefined ? { name: fields.name } : {}),
            ...(fields.description !== undefined ? { description: fields.description } : {}),
            ...(fields.eventDate !== undefined ? { eventDate: fields.eventDate } : {}),
            ...(fields.slug !== undefined ? { slug: fields.slug } : {})
        })
        .where(eq(events.id, id))
        .returning();
    return updated ?? null;
}

/** Borra el evento. `false` si no existía. Lanza `23503` si una clave foránea lo impide. */
export async function deleteEventById(id: string): Promise<boolean> {
    const deleted = await db.delete(events).where(eq(events.id, id)).returning({ id: events.id });
    return deleted.length > 0;
}
