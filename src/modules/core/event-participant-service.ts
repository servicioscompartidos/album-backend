import type { ApiError } from '../../shared/http/api-response.js';
import { conflict, forbidden, notFound } from '../../shared/http/errors.js';
import { findEventById } from './event-repository.js';
import {
    addManualParticipant,
    countContactEvents,
    EventGoneError,
    findContactByIdentidad,
    findEventForContact,
    type EventForContact,
    findParticipant,
    listContactEvents,
    listParticipantNames,
    listParticipants,
    removeParticipant,
    setAttendance,
    setExclusion,
    summarizeParticipants,
    updateContactFields,
    type ParticipantEventRow,
    type ParticipantWithContact
} from './event-participant-repository.js';
import { pgErrorCode, PG_FOREIGN_KEY_VIOLATION, PG_UNIQUE_VIOLATION } from '../../shared/db/pg-errors.js';
import type {
    AgregarParticipanteBody,
    AsistenciaBody,
    EditarParticipanteBody,
    EventoParticipante,
    ExclusionBody,
    ListarParticipantesData,
    ListarParticipantesQuery,
    ParticipanteEvento
} from './validators.js';

/** Único serializador del participante del evento para las respuestas del Admin (fechas en ISO). */
export function toParticipante({ participant, contact }: ParticipantWithContact): ParticipanteEvento {
    const excluded = participant.excludedAt !== null && participant.excludedReason !== null;
    return {
        id: participant.id,
        boleto: participant.ticketNumber,
        persona: { id: contact.id, name: contact.name, identidad: contact.identidad },
        asistencia: participant.attendance,
        presenteEn: participant.presentAt?.toISOString() ?? null,
        presentePor: participant.presentBy,
        excluido: excluded,
        exclusion:
            participant.excludedAt !== null && participant.excludedReason !== null
                ? { motivo: participant.excludedReason, fecha: participant.excludedAt.toISOString() }
                : null,
        agregadoPor: participant.addedVia,
        createdAt: participant.createdAt.toISOString()
    };
}

export function eventNotFound(): ApiError<null> {
    return notFound({ title: 'Evento no encontrado', message: 'Puede que lo hayan eliminado. Actualizá la lista.' });
}

function participantNotFound(): ApiError<null> {
    return notFound({
        title: 'Participante no encontrado',
        message: 'Puede que lo hayan quitado de la lista. Actualizá la lista.'
    });
}

/** `12` → `#012`. */
export function formatTicket(ticket: number): string {
    return `#${String(ticket).padStart(3, '0')}`;
}

/** Falla con 404 si el evento no existe. */
export async function ensureEvent(eventId: string): Promise<void> {
    if ((await findEventById(eventId)) === null) throw eventNotFound();
}

async function requireParticipant(eventId: string, participantId: string): Promise<ParticipantWithContact> {
    const found = await findParticipant(eventId, participantId);
    if (found === null) {
        await ensureEvent(eventId);
        throw participantNotFound();
    }
    return found;
}

/** 409 de identidad repetida: `data.path` le dice al frontend en qué campo mostrarlo. */
async function identidadRepetida(identidad: string): Promise<ApiError<{ path: string[] }>> {
    const existing = await findContactByIdentidad(identidad);
    const who = existing === null ? 'otra persona' : existing.name;
    return conflict({
        title: 'Identidad repetida',
        message: `Ya hay una persona con esa identidad: ${who}.`,
        data: { path: ['identidad'] }
    });
}

export async function listarParticipantes(
    eventId: string,
    query: ListarParticipantesQuery
): Promise<ListarParticipantesData> {
    await ensureEvent(eventId);
    const [{ rows, total }, resumen] = await Promise.all([
        listParticipants(eventId, { buscar: query.buscar, estado: query.estado }, query),
        summarizeParticipants(eventId)
    ]);
    return {
        participantes: rows.map(toParticipante),
        resumen,
        paginacion: {
            pagina: query.pagina,
            porPagina: query.porPagina,
            total,
            totalPaginas: Math.ceil(total / query.porPagina)
        }
    };
}

export async function agregarParticipante(
    eventId: string,
    body: AgregarParticipanteBody
): Promise<{ participante: ParticipanteEvento; warnings: string[] }> {
    let result;
    try {
        result = await addManualParticipant(eventId, body);
    } catch (error) {
        if (error instanceof EventGoneError) throw eventNotFound();
        throw error;
    }
    if (result.kind === 'exists') {
        throw conflict({
            title: 'Ya está en la lista',
            message: `${result.contact.name} ya tiene el boleto ${formatTicket(result.ticketNumber)} en este evento.`,
            data: { path: ['identidad'] }
        });
    }
    const warnings =
        result.row.contact.name !== body.name
            ? [`Esa identidad ya estaba registrada como «${result.row.contact.name}»; se conservó ese nombre.`]
            : [];
    return { participante: toParticipante(result.row), warnings };
}

export async function editarParticipante(
    eventId: string,
    participantId: string,
    body: EditarParticipanteBody
): Promise<{ participante: ParticipanteEvento; warnings: string[] }> {
    const found = await requireParticipant(eventId, participantId);
    let contact;
    try {
        contact = await updateContactFields(found.contact.id, body);
    } catch (error) {
        if (pgErrorCode(error) === PG_UNIQUE_VIOLATION && body.identidad !== undefined) {
            throw await identidadRepetida(body.identidad);
        }
        throw error;
    }
    if (contact === null) throw participantNotFound();

    const events = await countContactEvents(contact.id);
    return {
        participante: toParticipante({ participant: found.participant, contact }),
        warnings: events > 1 ? [`El cambio se ve en los ${events} eventos de esta persona.`] : []
    };
}

export async function marcarAsistencia(
    eventId: string,
    participantId: string,
    body: AsistenciaBody
): Promise<ParticipanteEvento> {
    const found = await requireParticipant(eventId, participantId);
    const participant = await setAttendance(eventId, participantId, body.presente);
    if (participant === null) throw participantNotFound();
    return toParticipante({ participant, contact: found.contact });
}

export async function cambiarExclusion(
    eventId: string,
    participantId: string,
    body: ExclusionBody
): Promise<ParticipanteEvento> {
    const found = await requireParticipant(eventId, participantId);
    const participant = await setExclusion(
        eventId,
        participantId,
        body.excluido ? { motivo: body.motivo, at: new Date() } : null
    );
    if (participant === null) throw participantNotFound();
    return toParticipante({ participant, contact: found.contact });
}

export async function quitarParticipante(eventId: string, participantId: string): Promise<void> {
    try {
        if (!(await removeParticipant(eventId, participantId))) {
            await ensureEvent(eventId);
            throw participantNotFound();
        }
    } catch (error) {
        // Una clave foránea que referencia al participante (sus fotos o los ganadores de Rifas): no se puede quitar.
        if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) {
            throw conflict({
                title: 'No se puede quitar de la lista',
                message: 'Tiene fotos o ganó un premio en este evento.'
            });
        }
        throw error;
    }
}

/* ------------------------------- Entrada al evento (participante) ------------------------------- */

function toEventoParticipante(row: ParticipantEventRow & { ticketNumber: number }): EventoParticipante {
    return {
        slug: row.slug,
        name: row.name,
        description: row.description,
        eventDate: row.eventDate,
        boleto: row.ticketNumber
    };
}

export async function listEventosDeParticipante(contactId: string): Promise<EventoParticipante[]> {
    return (await listContactEvents(contactId)).map(toEventoParticipante);
}

/** El evento al que entra una persona y su lugar en la lista (lo usa Fotos para saber quién sube). */
export type EventEntry = { eventId: string; participantId: string; evento: EventoParticipante };

function entryFromRow(row: EventForContact | null): EventEntry {
    if (row === null) {
        throw notFound({ title: 'Evento no disponible', message: 'Este evento ya no está disponible.' });
    }
    if (row.ticketNumber === null || row.participantId === null) {
        throw forbidden({
            title: 'No estás en la lista',
            message: 'Tu identidad no está en la lista de este evento. Hablá con el organizador.'
        });
    }
    return {
        eventId: row.eventId,
        participantId: row.participantId,
        evento: toEventoParticipante({ ...row, ticketNumber: row.ticketNumber })
    };
}

/** Resuelve la entrada: 404 si no existe el slug (cualquier formato), 403 si la persona no está en su lista. */
export async function resolveEventEntry(contactId: string, slug: string): Promise<EventEntry> {
    return entryFromRow(await findEventForContact({ slug }, contactId));
}

/** Lo mismo que `resolveEventEntry`, pero por el id del evento (el evento de una foto). */
export async function resolveEventEntryById(contactId: string, eventId: string): Promise<EventEntry> {
    return entryFromRow(await findEventForContact({ id: eventId }, contactId));
}

/** El slug público de un evento (para nombrar archivos), o `null` si ya no existe. */
export async function getEventSlug(eventId: string): Promise<string | null> {
    return (await findEventById(eventId))?.slug ?? null;
}

/** Entrar a un evento: el evento con el boleto de la persona. */
export async function entrarAEvento(contactId: string, slug: string): Promise<EventoParticipante> {
    return (await resolveEventEntry(contactId, slug)).evento;
}

/**
 * Autores de las fotos: `participanteId → { nombre }` (solo el nombre, nunca la identidad).
 * Una sola consulta para todos los ids (la página del álbum la usa con los de toda la página).
 */
export async function getParticipantAuthors(participantIds: string[]): Promise<Map<string, { nombre: string }>> {
    const names = await listParticipantNames([...new Set(participantIds)]);
    return new Map([...names].map(([id, row]) => [id, { nombre: row.name }]));
}

/**
 * Autores para el Admin: nombre y **boleto** (`Ana Torres · #047`). Solo para rutas del Admin: el participante
 * no recibe el boleto de otros. Una sola consulta para todos los ids.
 */
export async function getParticipantAuthorsWithTicket(
    participantIds: string[]
): Promise<Map<string, { nombre: string; boleto: number }>> {
    const names = await listParticipantNames([...new Set(participantIds)]);
    return new Map([...names].map(([id, row]) => [id, { nombre: row.name, boleto: row.ticketNumber }]));
}
