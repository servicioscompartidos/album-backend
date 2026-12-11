import { randomUUID } from 'node:crypto';
import { conflict, forbidden, notFound } from '../../shared/http/errors.js';
import { env } from '../../config/env.js';
import { pgErrorCode, PG_FOREIGN_KEY_VIOLATION } from '../../shared/db/pg-errors.js';
import {
    getEventSlug,
    requireEvent,
    resolveEventEntry,
    resolveEventEntryById,
    type EventEntry
} from '../core/index.js';
import { applyAndPublish, getLastChangeId } from './album-changes.js';
import { logger } from '../../shared/logger.js';
import { processPhoto } from './image-processing.js';
import {
    countPhotoSummary,
    countVisiblePhotos,
    deletePhotoById,
    findAnyPhoto,
    findNeighbors,
    findPhotoByUploadId,
    findPhotoInEvent,
    insertPhoto,
    listPhotos,
    listRecentVisible,
    setPhotoHidden,
    updatePhotoDescription
} from './repository.js';
import { toFotoAdminUna, toFotos, toFotosAdmin, toFotoUna } from './serializer.js';
import type { PhotoRow } from './schema.js';
import { photoPaths, removeFiles, writeFileAtomic } from './storage.js';
import {
    MAX_MB_PER_PHOTO,
    PRESENTATION_MAX_PHOTOS,
    PHOTO_FORMATS,
    encodeCursor,
    type AlbumConfigData,
    type DetalleFotoData,
    type FotoAdmin,
    type ListarFotosAdminData,
    type ListarFotosAdminQuery,
    type Foto,
    type PresentacionData,
    type ListarFotosData,
    type ListarFotosQuery
} from './validators.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const photoNotFound = () => notFound({ title: 'Foto no encontrada', message: 'Puede que la hayan eliminado.' });

export const isUuid = (value: string): boolean => UUID_PATTERN.test(value);

export function getAlbumConfig(): AlbumConfigData {
    return {
        maxFotosPorSubida: env.MAX_PHOTOS_PER_UPLOAD,
        maxMbPorFoto: MAX_MB_PER_PHOTO,
        formatos: [...PHOTO_FORMATS]
    };
}

/** El `uploadId` ya existe: es un reintento si es de la misma persona y el mismo evento; si no, es un conflicto. */
async function existingOrConflict(existing: PhotoRow, entry: EventEntry): Promise<Foto> {
    if (existing.eventId === entry.eventId && existing.eventParticipantId === entry.participantId) {
        return toFotoUna(existing);
    }
    throw conflict({ title: 'ID de subida repetido', message: 'Generá un ID nuevo para esta foto.' });
}

export type SubirFotoInput = {
    contactId: string;
    slug: string;
    entry: EventEntry;
    uploadId: string;
    descripcion: string | null;
    file: Buffer;
};

/**
 * Sube una foto de forma idempotente. Devuelve `created: false` si el `uploadId` ya estaba guardado (reintento).
 * Orden: reintento conocido → procesar y escribir archivos → insertar y registrar `foto-nueva` en una transacción
 * (la restricción única decide las carreras; el reintento no publica). Hasta el commit, un fallo borra los archivos.
 */
export async function subirFoto(input: SubirFotoInput): Promise<{ foto: Foto; created: boolean }> {
    const { entry, uploadId } = input;

    const known = await findPhotoByUploadId(uploadId);
    if (known !== null) return { foto: await existingOrConflict(known, entry), created: false };

    const processed = await processPhoto(input.file);
    const photoId = randomUUID();
    const { imagePath, thumbPath } = photoPaths(entry.eventId, photoId);
    const files = [imagePath, thumbPath];

    let inserted: PhotoRow | null;
    try {
        await writeFileAtomic(imagePath, processed.image);
        await writeFileAtomic(thumbPath, processed.thumb);

        ({ value: inserted } = await applyAndPublish<PhotoRow | null>(
            { eventId: entry.eventId, type: 'foto-nueva', photoId },
            async (tx) => {
                const row = await insertPhoto(tx, {
                    id: photoId,
                    eventId: entry.eventId,
                    eventParticipantId: entry.participantId,
                    uploadId,
                    description: input.descripcion,
                    width: processed.width,
                    height: processed.height,
                    imagePath,
                    thumbPath,
                    sizeBytes: processed.image.length
                });
                return { publish: row !== null, value: row };
            }
        ));
    } catch (error) {
        await removeFiles(files).catch((cleanupError: unknown) =>
            logger.warn({ err: cleanupError }, 'No se pudieron borrar los archivos de una subida fallida')
        );
        if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) {
            // La persona salió de la lista (o borraron el evento) mientras se procesaba: se vuelve a resolver la entrada.
            await resolveEventEntry(input.contactId, input.slug);
        }
        throw error;
    }

    if (inserted === null) {
        // Carrera: otro request con el mismo `uploadId` ganó. Se descartan mis archivos y se devuelve su foto.
        await removeFiles(files);
        const winner = await findPhotoByUploadId(uploadId);
        if (winner === null) throw new Error('La foto del uploadId desapareció durante la subida');
        return { foto: await existingOrConflict(winner, entry), created: false };
    }
    return { foto: await toFotoUna(inserted), created: true };
}

/** Edita la descripción: solo el autor (403 si no), 404 si la foto no está en ese evento o está oculta. Publica `foto-actualizada`. */
export async function editarDescripcion(entry: EventEntry, fotoId: string, descripcion: string | null): Promise<Foto> {
    if (!isUuid(fotoId)) throw photoNotFound();
    const found = await findPhotoInEvent(entry.eventId, fotoId);
    if (found === null || found.hiddenAt !== null) throw photoNotFound();
    if (found.eventParticipantId !== entry.participantId) {
        throw forbidden({
            title: 'No es tu foto',
            message: 'Solo quien subió la foto puede cambiar la descripción.'
        });
    }
    const { value: updated } = await applyAndPublish<PhotoRow | null>(
        { eventId: entry.eventId, type: 'foto-actualizada', photoId: fotoId },
        async (tx) => {
            const row = await updatePhotoDescription(tx, fotoId, descripcion);
            return { publish: row !== null, value: row };
        }
    );
    if (updated === null) throw photoNotFound();
    return toFotoUna(updated);
}

/** Borra la foto (Admin) y sus dos archivos. Publica `foto-eliminada`. */
export async function eliminarFoto(fotoId: string): Promise<void> {
    const existing = await findAnyPhoto(fotoId);
    if (existing === null) throw photoNotFound();
    const { value: deleted } = await applyAndPublish<PhotoRow | null>(
        { eventId: existing.eventId, type: 'foto-eliminada', photoId: fotoId },
        async (tx) => {
            const row = await deletePhotoById(tx, fotoId);
            return { publish: row !== null, value: row };
        }
    );
    if (deleted === null) throw photoNotFound();
    await removeFiles([deleted.imagePath, deleted.thumbPath]).catch((error: unknown) =>
        logger.warn({ err: error, fotoId }, 'No se pudieron borrar los archivos de la foto')
    );
}

/* ------------------------------- Álbum: lista y detalle ------------------------------- */

/** Una página del álbum con el total y el `ultimoCambio` (que se lee **antes** que las fotos: no hay hueco con el canal). */
export async function listarFotos(entry: EventEntry, query: ListarFotosQuery): Promise<ListarFotosData> {
    const ultimoCambio = await getLastChangeId(entry.eventId);
    const [rows, total] = await Promise.all([
        listPhotos(entry.eventId, query.limite + 1, query.cursor),
        countVisiblePhotos(entry.eventId)
    ]);
    const page = rows.slice(0, query.limite);
    const last = page.at(-1);
    return {
        fotos: await toFotos(page.map((row) => row.photo)),
        siguienteCursor:
            rows.length > query.limite && last !== undefined
                ? encodeCursor({ createdAt: last.createdAtText, id: last.photo.id })
                : null,
        total,
        ultimoCambio
    };
}

const photoUnavailable = () => notFound({ title: 'Foto no disponible', message: 'Esta foto ya no está disponible.' });

/** El detalle de una foto con sus vecinas. 404 si no existe u oculta; 403 si no está en la lista de su evento. */
export async function detalleFoto(contactId: string, fotoId: string): Promise<DetalleFotoData> {
    if (!isUuid(fotoId)) throw photoUnavailable();
    const photo = await findAnyPhoto(fotoId);
    if (photo === null || photo.hiddenAt !== null) throw photoUnavailable();
    const entry = await resolveEventEntryById(contactId, photo.eventId);
    const [neighbors, foto] = await Promise.all([findNeighbors(photo.eventId, photo.id), toFotoUna(photo)]);
    return {
        foto,
        evento: { slug: entry.evento.slug, name: entry.evento.name, eventDate: entry.evento.eventDate },
        anteriorId: neighbors.anteriorId,
        siguienteId: neighbors.siguienteId,
        esMia: photo.eventParticipantId === entry.participantId
    };
}

/** El nombre de archivo de la descarga: `<slug>-<primeros 8 del id>.jpg`. `null` si el evento ya no existe. */
export async function nombreDeDescarga(photo: PhotoRow): Promise<string | null> {
    const slug = await getEventSlug(photo.eventId);
    return slug === null ? null : `${slug}-${photo.id.slice(0, 8)}.jpg`;
}

/* ------------------------------- Presentación ------------------------------- */

/**
 * Todas las fotos visibles del evento, de la más vieja a la más nueva, con un tope (`max`, 2000): si hay más salen las
 * más recientes y `recortada` es `true`. El `ultimoCambio` se lee **antes** que las fotos (sin hueco con el canal).
 */
export async function getPresentation(
    eventId: string,
    evento: PresentacionData['evento'],
    max: number = PRESENTATION_MAX_PHOTOS
): Promise<PresentacionData> {
    const ultimoCambio = await getLastChangeId(eventId);
    const rows = await listRecentVisible(eventId, max + 1);
    const recortada = rows.length > max;
    const ascending = rows.slice(0, max).reverse();
    const fotos = await toFotos(ascending);
    return { evento, fotos, total: fotos.length, recortada, ultimoCambio };
}

/** La presentación para el Admin: 404 si el evento no existe. */
export async function presentacionAdmin(eventoId: string): Promise<PresentacionData> {
    const evento = await requireEvent(eventoId);
    return getPresentation(evento.id, { slug: evento.slug, name: evento.name, eventDate: evento.eventDate });
}

/** La presentación para el participante de la lista (la entrada ya la resolvió la ruta). */
export async function presentacionParticipante(entry: EventEntry): Promise<PresentacionData> {
    const { slug, name, eventDate } = entry.evento;
    return getPresentation(entry.eventId, { slug, name, eventDate });
}

/* ------------------------------- Moderación (Admin) ------------------------------- */

/** Las fotos del evento para el Admin (visibles y ocultas), con cursor, el resumen del evento y el `ultimoCambio`. */
export async function listarFotosAdmin(eventoId: string, query: ListarFotosAdminQuery): Promise<ListarFotosAdminData> {
    await requireEvent(eventoId);
    const ultimoCambio = await getLastChangeId(eventoId);
    const [rows, resumen] = await Promise.all([
        listPhotos(eventoId, query.limite + 1, query.cursor, query.estado),
        countPhotoSummary(eventoId)
    ]);
    const page = rows.slice(0, query.limite);
    const last = page.at(-1);
    return {
        fotos: await toFotosAdmin(page.map((row) => row.photo)),
        siguienteCursor:
            rows.length > query.limite && last !== undefined
                ? encodeCursor({ createdAt: last.createdAtText, id: last.photo.id })
                : null,
        resumen,
        ultimoCambio
    };
}

/**
 * Oculta o muestra una foto y publica `foto-oculta` / `foto-visible` en la misma transacción. Idempotente:
 * repetir el estado no escribe ni publica nada. 404 si la foto no existe.
 */
export async function cambiarVisibilidad(fotoId: string, oculta: boolean): Promise<FotoAdmin> {
    const existing = await findAnyPhoto(fotoId);
    if (existing === null) throw photoNotFound();
    const { value: changed } = await applyAndPublish<PhotoRow | null>(
        { eventId: existing.eventId, type: oculta ? 'foto-oculta' : 'foto-visible', photoId: fotoId },
        async (tx) => {
            const row = await setPhotoHidden(tx, fotoId, oculta);
            return { publish: row !== null, value: row };
        }
    );
    const current = changed ?? (await findAnyPhoto(fotoId));
    if (current === null) throw photoNotFound();
    return toFotoAdminUna(current);
}
