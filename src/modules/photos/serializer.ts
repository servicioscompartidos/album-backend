import { getParticipantAuthors, getParticipantAuthorsWithTicket } from '../core/index.js';
import type { PhotoRow } from './schema.js';
import type { Foto, FotoAdmin } from './validators.js';

/** Único serializador de la foto (el autor es solo su nombre; las URLs, relativas). */
export function toFoto(photo: PhotoRow, autor: { nombre: string }): Foto {
    return {
        id: photo.id,
        descripcion: photo.description,
        ancho: photo.width,
        alto: photo.height,
        autor,
        createdAt: photo.createdAt.toISOString(),
        urls: { imagen: `/api/fotos/${photo.id}/imagen`, miniatura: `/api/fotos/${photo.id}/miniatura` }
    };
}

/** Serializa fotos completando el autor con una sola consulta a Core (sin N+1). */
export async function toFotos(rows: PhotoRow[]): Promise<Foto[]> {
    const authors = await getParticipantAuthors(rows.map((row) => row.eventParticipantId));
    return rows.map((row) => {
        const autor = authors.get(row.eventParticipantId);
        if (autor === undefined) throw new Error('La foto no tiene autor en la lista del evento');
        return toFoto(row, autor);
    });
}

export async function toFotoUna(row: PhotoRow): Promise<Foto> {
    const [foto] = await toFotos([row]);
    if (foto === undefined) throw new Error('No se pudo serializar la foto');
    return foto;
}

/** La foto para el Admin: la de siempre más `oculta`, `ocultaEn` y el boleto del autor (una consulta a Core para todas). */
export async function toFotosAdmin(rows: PhotoRow[]): Promise<FotoAdmin[]> {
    const authors = await getParticipantAuthorsWithTicket(rows.map((row) => row.eventParticipantId));
    return rows.map((row) => {
        const autor = authors.get(row.eventParticipantId);
        if (autor === undefined) throw new Error('La foto no tiene autor en la lista del evento');
        return {
            ...toFoto(row, autor),
            autor,
            oculta: row.hiddenAt !== null,
            ocultaEn: row.hiddenAt?.toISOString() ?? null
        };
    });
}

export async function toFotoAdminUna(row: PhotoRow): Promise<FotoAdmin> {
    const [foto] = await toFotosAdmin([row]);
    if (foto === undefined) throw new Error('No se pudo serializar la foto');
    return foto;
}
