import { and, asc, count, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { contacts, eventParticipants, events, type Contact, type EventParticipantRow } from './schema.js';
import { escapeLike, pgErrorCode, PG_UNIQUE_VIOLATION } from '../../shared/db/pg-errors.js';

export type ParticipantWithContact = { participant: EventParticipantRow; contact: Contact };

/** El evento no existe (se borró entre la validación y la operación). */
export class EventGoneError extends Error {
    constructor() {
        super('El evento ya no existe');
    }
}

export type ParticipantFilter = {
    buscar?: string | undefined;
    estado: 'todos' | 'invitados' | 'presentes' | 'excluidos';
};

const nameKey = sql`unaccent(lower(${contacts.name}))`;

/** El boleto que busca un texto como `12`, `012` o `#012`; `null` si el texto no es un número. */
export function ticketFromSearch(buscar: string): number | null {
    const match = /^#?(\d{1,9})$/.exec(buscar.trim());
    if (match === null || match[1] === undefined) return null;
    const ticket = Number.parseInt(match[1], 10);
    return ticket >= 1 ? ticket : null;
}

function filterConditions(eventId: string, filter: ParticipantFilter): SQL {
    const conditions: SQL[] = [eq(eventParticipants.eventId, eventId)];
    if (filter.estado === 'invitados') conditions.push(eq(eventParticipants.attendance, 'invitado'));
    if (filter.estado === 'presentes') conditions.push(eq(eventParticipants.attendance, 'presente'));
    if (filter.estado === 'excluidos') conditions.push(sql`${eventParticipants.excludedAt} IS NOT NULL`);

    const buscar = filter.buscar?.trim() ?? '';
    if (buscar.startsWith('#')) {
        // `#12`: solo por boleto (exacto), sin nombre ni identidad. Si no es un número, no hay resultados.
        const ticket = ticketFromSearch(buscar);
        conditions.push(ticket === null ? sql`false` : eq(eventParticipants.ticketNumber, ticket));
    } else if (buscar !== '') {
        const alternatives: SQL[] = [sql`${nameKey} LIKE unaccent(lower(${`%${escapeLike(buscar)}%`})) ESCAPE '\\'`];
        const digits = buscar.replace(/\D/g, '');
        if (digits !== '') alternatives.push(sql`replace(${contacts.identidad}, '-', '') LIKE ${`%${digits}%`}`);
        const ticket = ticketFromSearch(buscar);
        if (ticket !== null) alternatives.push(eq(eventParticipants.ticketNumber, ticket));
        const search = or(...alternatives);
        if (search !== undefined) conditions.push(search);
    }
    return and(...conditions) ?? sql`true`;
}

export async function listParticipants(
    eventId: string,
    filter: ParticipantFilter,
    page: { pagina: number; porPagina: number }
): Promise<{ rows: ParticipantWithContact[]; total: number }> {
    const where = filterConditions(eventId, filter);
    const [totalRow] = await db
        .select({ total: count() })
        .from(eventParticipants)
        .innerJoin(contacts, eq(contacts.id, eventParticipants.contactId))
        .where(where);

    const ticket = filter.buscar === undefined ? null : ticketFromSearch(filter.buscar);
    const exactFirst = ticket === null ? [] : [sql`(${eventParticipants.ticketNumber} = ${ticket}) DESC`];
    const rows = await db
        .select({ participant: eventParticipants, contact: contacts })
        .from(eventParticipants)
        .innerJoin(contacts, eq(contacts.id, eventParticipants.contactId))
        .where(where)
        .orderBy(...exactFirst, asc(eventParticipants.ticketNumber))
        .limit(page.porPagina)
        .offset((page.pagina - 1) * page.porPagina);
    return { rows, total: totalRow?.total ?? 0 };
}

/** Resumen del evento completo (no depende de la búsqueda ni del filtro). */
export async function summarizeParticipants(
    eventId: string
): Promise<{ total: number; invitados: number; presentes: number; excluidos: number }> {
    const [row] = await db
        .select({
            total: sql<number>`count(*)::int`,
            invitados: sql<number>`(count(*) filter (where ${eventParticipants.attendance} = 'invitado'))::int`,
            presentes: sql<number>`(count(*) filter (where ${eventParticipants.attendance} = 'presente'))::int`,
            excluidos: sql<number>`(count(*) filter (where ${eventParticipants.excludedAt} IS NOT NULL))::int`
        })
        .from(eventParticipants)
        .where(eq(eventParticipants.eventId, eventId));
    return row ?? { total: 0, invitados: 0, presentes: 0, excluidos: 0 };
}

/** El participante de ese evento (con su persona), o `null` si no existe en él. */
export async function findParticipant(eventId: string, participantId: string): Promise<ParticipantWithContact | null> {
    const [row] = await db
        .select({ participant: eventParticipants, contact: contacts })
        .from(eventParticipants)
        .innerJoin(contacts, eq(contacts.id, eventParticipants.contactId))
        .where(and(eq(eventParticipants.id, participantId), eq(eventParticipants.eventId, eventId)))
        .limit(1);
    return row ?? null;
}

export async function findContactByIdentidad(identidad: string): Promise<Contact | null> {
    const [contact] = await db.select().from(contacts).where(eq(contacts.identidad, identidad)).limit(1);
    return contact ?? null;
}

/** En cuántos eventos está la persona. */
export async function countContactEvents(contactId: string): Promise<number> {
    const [row] = await db
        .select({ total: count() })
        .from(eventParticipants)
        .where(eq(eventParticipants.contactId, contactId));
    return row?.total ?? 0;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Bloquea la fila del evento hasta el final de la transacción: serializa las altas del mismo evento
 * (sin carreras en el boleto ni en el "ya está en la lista"). Lanza `EventGoneError` si no existe.
 */
async function lockEvent(tx: Tx, eventId: string): Promise<void> {
    const locked = await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId)).for('update');
    if (locked.length === 0) throw new EventGoneError();
}

/** Reserva `n` boletos con un solo UPDATE; devuelve el primero. */
async function reserveTickets(tx: Tx, eventId: string, n: number): Promise<number> {
    const [row] = await tx
        .update(events)
        .set({ lastTicketNumber: sql`${events.lastTicketNumber} + ${n}` })
        .where(eq(events.id, eventId))
        .returning({ last: events.lastTicketNumber });
    if (row === undefined) throw new EventGoneError();
    return row.last - n + 1;
}

export type AddResult =
    | { kind: 'added'; row: ParticipantWithContact; personaCreada: boolean }
    | { kind: 'exists'; contact: Contact; ticketNumber: number };

/**
 * Alta manual en una transacción: crea la persona si no existe (`origin = 'manual'`) o reutiliza la existente
 * (sin tocar su nombre) y la agrega a la lista con el boleto siguiente. Lanza `EventGoneError` si el evento no existe.
 */
export async function addManualParticipant(
    eventId: string,
    input: { name: string; identidad: string }
): Promise<AddResult> {
    try {
        return await db.transaction(async (tx) => {
            await lockEvent(tx, eventId);

            const [inserted] = await tx
                .insert(contacts)
                .values({ name: input.name, identidad: input.identidad, origin: 'manual' })
                .onConflictDoNothing({ target: contacts.identidad })
                .returning();
            let contact = inserted;
            if (contact === undefined) {
                [contact] = await tx.select().from(contacts).where(eq(contacts.identidad, input.identidad)).limit(1);
            }
            if (contact === undefined) throw new Error('No se pudo crear ni encontrar a la persona');

            const [existing] = await tx
                .select({ ticketNumber: eventParticipants.ticketNumber })
                .from(eventParticipants)
                .where(and(eq(eventParticipants.eventId, eventId), eq(eventParticipants.contactId, contact.id)))
                .limit(1);
            if (existing !== undefined) return { kind: 'exists', contact, ticketNumber: existing.ticketNumber };

            const ticketNumber = await reserveTickets(tx, eventId, 1);
            const [participant] = await tx
                .insert(eventParticipants)
                .values({ eventId, contactId: contact.id, ticketNumber, addedVia: 'manual' })
                .returning();
            if (participant === undefined) throw new Error('No se pudo agregar al participante');
            return { kind: 'added', row: { participant, contact }, personaCreada: inserted !== undefined };
        });
    } catch (error) {
        if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) {
            // Carrera improbable (el lock del evento la evita): alguien la agregó entre la lectura y el insert.
            const contact = await findContactByIdentidad(input.identidad);
            if (contact !== null) {
                const [existing] = await db
                    .select({ ticketNumber: eventParticipants.ticketNumber })
                    .from(eventParticipants)
                    .where(and(eq(eventParticipants.eventId, eventId), eq(eventParticipants.contactId, contact.id)))
                    .limit(1);
                if (existing !== undefined) return { kind: 'exists', contact, ticketNumber: existing.ticketNumber };
            }
        }
        throw error;
    }
}

export type BatchResult = { agregados: number; personasNuevas: number; yaEnLista: number };

/**
 * Agrega un lote de la importación en una transacción: crea las personas que no existen (`origin = 'importacion'`),
 * saltea a quienes ya están en la lista del evento y reserva los boletos del resto con un solo UPDATE
 * (se asignan en el orden de las filas). Las identidades del lote deben ser únicas.
 */
export async function addImportedBatch(
    eventId: string,
    rows: { name: string; identidad: string }[]
): Promise<BatchResult> {
    if (rows.length === 0) return { agregados: 0, personasNuevas: 0, yaEnLista: 0 };
    return db.transaction(async (tx) => {
        await lockEvent(tx, eventId);

        const created = await tx
            .insert(contacts)
            .values(rows.map((row) => ({ name: row.name, identidad: row.identidad, origin: 'importacion' as const })))
            .onConflictDoNothing({ target: contacts.identidad })
            .returning({ identidad: contacts.identidad });
        const createdSet = new Set(created.map((row) => row.identidad));

        const people = await tx
            .select({ id: contacts.id, identidad: contacts.identidad })
            .from(contacts)
            .where(
                inArray(
                    contacts.identidad,
                    rows.map((row) => row.identidad)
                )
            );
        const idByIdentidad = new Map(people.map((person) => [person.identidad, person.id]));

        const already = await tx
            .select({ contactId: eventParticipants.contactId })
            .from(eventParticipants)
            .where(
                and(
                    eq(eventParticipants.eventId, eventId),
                    inArray(
                        eventParticipants.contactId,
                        people.map((person) => person.id)
                    )
                )
            );
        const alreadySet = new Set(already.map((row) => row.contactId));

        const toAdd = rows.flatMap((row) => {
            const contactId = idByIdentidad.get(row.identidad);
            return contactId === undefined || alreadySet.has(contactId)
                ? []
                : [{ identidad: row.identidad, contactId }];
        });
        if (toAdd.length > 0) {
            const first = await reserveTickets(tx, eventId, toAdd.length);
            await tx.insert(eventParticipants).values(
                toAdd.map((item, index) => ({
                    eventId,
                    contactId: item.contactId,
                    ticketNumber: first + index,
                    addedVia: 'importacion' as const
                }))
            );
        }
        return {
            agregados: toAdd.length,
            personasNuevas: toAdd.filter((item) => createdSet.has(item.identidad)).length,
            yaEnLista: rows.length - toAdd.length
        };
    });
}

/** Edita nombre y/o identidad de la persona. `null` si no existe. Lanza `23505` si la identidad es de otra. */
export async function updateContactFields(
    contactId: string,
    fields: { name?: string | undefined; identidad?: string | undefined }
): Promise<Contact | null> {
    const [updated] = await db
        .update(contacts)
        .set({
            ...(fields.name !== undefined ? { name: fields.name } : {}),
            ...(fields.identidad !== undefined ? { identidad: fields.identidad } : {})
        })
        .where(eq(contacts.id, contactId))
        .returning();
    return updated ?? null;
}

/**
 * Marca o desmarca la presencia (solo `admin` desde esta fase). Marcar es idempotente: quien ya está presente
 * conserva su hora y su origen. `null` si el participante no existe en ese evento.
 */
export async function setAttendance(
    eventId: string,
    participantId: string,
    presente: boolean
): Promise<EventParticipantRow | null> {
    const [updated] = await db
        .update(eventParticipants)
        .set(
            presente
                ? {
                      attendance: 'presente',
                      presentAt: sql`coalesce(${eventParticipants.presentAt}, now())`,
                      presentBy: sql`coalesce(${eventParticipants.presentBy}, 'admin')`
                  }
                : { attendance: 'invitado', presentAt: null, presentBy: null }
        )
        .where(and(eq(eventParticipants.id, participantId), eq(eventParticipants.eventId, eventId)))
        .returning();
    return updated ?? null;
}

/** Excluye (con motivo; si ya estaba excluido actualiza motivo y fecha) o incluye. `null` si no existe en ese evento. */
export async function setExclusion(
    eventId: string,
    participantId: string,
    exclusion: { motivo: string; at: Date } | null
): Promise<EventParticipantRow | null> {
    const [updated] = await db
        .update(eventParticipants)
        .set(
            exclusion === null
                ? { excludedAt: null, excludedReason: null }
                : { excludedAt: exclusion.at, excludedReason: exclusion.motivo }
        )
        .where(and(eq(eventParticipants.id, participantId), eq(eventParticipants.eventId, eventId)))
        .returning();
    return updated ?? null;
}

/** Quita de la lista (la persona no se borra). `false` si no existía en ese evento. Lanza `23503` si una FK lo impide. */
export async function removeParticipant(eventId: string, participantId: string): Promise<boolean> {
    const deleted = await db
        .delete(eventParticipants)
        .where(and(eq(eventParticipants.id, participantId), eq(eventParticipants.eventId, eventId)))
        .returning({ id: eventParticipants.id });
    return deleted.length > 0;
}

export type ParticipantEventRow = {
    slug: string;
    name: string;
    description: string | null;
    eventDate: string;
    ticketNumber: number;
};

/** Los eventos en cuya lista está la persona, del más reciente al más viejo (una sola consulta). */
export async function listContactEvents(contactId: string): Promise<ParticipantEventRow[]> {
    return db
        .select({
            slug: events.slug,
            name: events.name,
            description: events.description,
            eventDate: events.eventDate,
            ticketNumber: eventParticipants.ticketNumber
        })
        .from(eventParticipants)
        .innerJoin(events, eq(events.id, eventParticipants.eventId))
        .where(eq(eventParticipants.contactId, contactId))
        .orderBy(desc(events.eventDate), desc(events.createdAt));
}

export type EventForContact = {
    eventId: string;
    participantId: string | null;
    slug: string;
    name: string;
    description: string | null;
    eventDate: string;
    ticketNumber: number | null;
};

/**
 * El evento por slug con el participante de la persona (una sola consulta con `LEFT JOIN`).
 * `null` si no hay evento con ese slug; `participantId` y `ticketNumber` son `null` si la persona no está en su lista.
 */
export async function findEventForContact(
    by: { slug: string } | { id: string },
    contactId: string
): Promise<EventForContact | null> {
    const [row] = await db
        .select({
            eventId: events.id,
            participantId: eventParticipants.id,
            slug: events.slug,
            name: events.name,
            description: events.description,
            eventDate: events.eventDate,
            ticketNumber: eventParticipants.ticketNumber
        })
        .from(events)
        .leftJoin(
            eventParticipants,
            and(eq(eventParticipants.eventId, events.id), eq(eventParticipants.contactId, contactId))
        )
        .where('slug' in by ? eq(events.slug, by.slug) : eq(events.id, by.id))
        .limit(1);
    return row ?? null;
}

/** El nombre y el boleto de cada participante del evento, en una sola consulta (`participanteId → datos`). */
export async function listParticipantNames(
    participantIds: string[]
): Promise<Map<string, { name: string; ticketNumber: number }>> {
    if (participantIds.length === 0) return new Map();
    const rows = await db
        .select({ id: eventParticipants.id, name: contacts.name, ticketNumber: eventParticipants.ticketNumber })
        .from(eventParticipants)
        .innerJoin(contacts, eq(contacts.id, eventParticipants.contactId))
        .where(inArray(eventParticipants.id, participantIds));
    return new Map(rows.map((row) => [row.id, { name: row.name, ticketNumber: row.ticketNumber }]));
}
