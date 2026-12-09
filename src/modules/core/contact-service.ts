import type { ApiError } from '../../shared/http/api-response.js';
import { conflict, notFound } from '../../shared/http/errors.js';
import {
    deactivateContactManually,
    deleteContact,
    findContactById,
    findContactByIdentidad,
    insertManualContact,
    listContacts,
    pgErrorCode,
    PG_FOREIGN_KEY_VIOLATION,
    PG_UNIQUE_VIOLATION,
    reactivateContact,
    summarizeContacts,
    updateContactFields
} from './contact-repository.js';
import type { Contact } from './schema.js';
import type {
    Contacto,
    CrearContactoBody,
    EditarContactoBody,
    ListarContactosData,
    ListarContactosQuery
} from './validators.js';

/** Único serializador del contacto para las respuestas del Admin (fechas en ISO). */
export function toContacto(contact: Contact): Contacto {
    return {
        id: contact.id,
        name: contact.name,
        identidad: contact.identidad,
        status: contact.status,
        deactivationKind: contact.deactivationKind,
        deactivationReason: contact.deactivationReason,
        deactivatedAt: contact.deactivatedAt?.toISOString() ?? null,
        origin: contact.origin,
        createdAt: contact.createdAt.toISOString()
    };
}

function contactNotFound(): ApiError<null> {
    return notFound({ title: 'Contacto no encontrado', message: 'Puede que lo hayan eliminado. Actualizá la lista.' });
}

/** 409 de identidad repetida: `data.path` le dice al frontend en qué campo mostrarlo. */
async function identidadRepetida(identidad: string): Promise<ApiError<{ path: string[] }>> {
    const existing = await findContactByIdentidad(identidad);
    const who = existing === null ? 'otro contacto' : existing.name;
    return conflict({
        title: 'Identidad repetida',
        message: `Ya hay un contacto con esa identidad: ${who}.`,
        data: { path: ['identidad'] }
    });
}

export async function listarContactos(query: ListarContactosQuery): Promise<ListarContactosData> {
    const [{ rows, total }, resumen] = await Promise.all([
        listContacts({ buscar: query.buscar, estado: query.estado }, query),
        summarizeContacts()
    ]);
    return {
        contactos: rows.map(toContacto),
        paginacion: {
            pagina: query.pagina,
            porPagina: query.porPagina,
            total,
            totalPaginas: Math.ceil(total / query.porPagina)
        },
        resumen
    };
}

export async function crearContacto(body: CrearContactoBody): Promise<Contacto> {
    const created = await insertManualContact(body);
    if (created === null) throw await identidadRepetida(body.identidad);
    return toContacto(created);
}

export async function editarContacto(id: string, body: EditarContactoBody): Promise<Contacto> {
    try {
        const updated = await updateContactFields(id, body);
        if (updated === null) throw contactNotFound();
        return toContacto(updated);
    } catch (error) {
        if (pgErrorCode(error) === PG_UNIQUE_VIOLATION && body.identidad !== undefined) {
            throw await identidadRepetida(body.identidad);
        }
        throw error;
    }
}

export async function desactivarContacto(id: string): Promise<Contacto> {
    const updated = await deactivateContactManually(id, new Date());
    if (updated !== null) return toContacto(updated);

    if ((await findContactById(id)) === null) throw contactNotFound();
    throw conflict({ title: 'Ya está desactivado', message: 'Este contacto ya estaba desactivado.' });
}

export async function reactivarContacto(id: string, confirmar: boolean): Promise<Contacto> {
    const contact = await findContactById(id);
    if (contact === null) throw contactNotFound();
    if (contact.status === 'activo') {
        throw conflict({ title: 'Ya está activo', message: 'Este contacto ya estaba activo.' });
    }
    if (contact.deactivationKind === 'premio' && !confirmar) {
        throw conflict({
            title: 'Confirmación necesaria',
            message: `${contact.name} ganó un premio. Si lo reactivás, vuelve a entrar en los sorteos.`,
            data: { requiereConfirmacion: true, motivo: contact.deactivationReason }
        });
    }

    const updated = await reactivateContact(id);
    if (updated === null) {
        // Otro request lo reactivó o lo borró entre la lectura y el update.
        if ((await findContactById(id)) === null) throw contactNotFound();
        throw conflict({ title: 'Ya está activo', message: 'Este contacto ya estaba activo.' });
    }
    return toContacto(updated);
}

export async function eliminarContacto(id: string): Promise<void> {
    try {
        if (!(await deleteContact(id))) throw contactNotFound();
    } catch (error) {
        // Una clave foránea que referencia al contacto (los ganadores de Rifas): no se borra, se desactiva.
        if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) {
            throw conflict({
                title: 'No se puede eliminar',
                message: 'Este contacto tiene un premio asignado. Desactivalo en su lugar.'
            });
        }
        throw error;
    }
}
