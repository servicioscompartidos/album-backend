import { randomUUID } from 'node:crypto';
import { conflict, forbidden, notFound } from '../../shared/http/errors.js';
import { env } from '../../config/env.js';
import { pgErrorCode, PG_FOREIGN_KEY_VIOLATION } from '../../shared/db/pg-errors.js';
import { getParticipantAuthors, resolveEventEntry, type EventEntry } from '../core/index.js';
import { logger } from '../../shared/logger.js';
import { processPhoto } from './image-processing.js';
import {
    deletePhotoById,
    findPhotoByUploadId,
    findPhotoInEvent,
    insertPhoto,
    updatePhotoDescription
} from './repository.js';
import type { PhotoRow } from './schema.js';
import { photoPaths, removeFiles, writeFileAtomic } from './storage.js';
import { MAX_MB_PER_PHOTO, PHOTO_FORMATS, type AlbumConfigData, type Foto } from './validators.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const photoNotFound = () => notFound({ title: 'Foto no encontrada', message: 'Puede que la hayan eliminado.' });

export const isUuid = (value: string): boolean => UUID_PATTERN.test(value);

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

async function toFotoUna(row: PhotoRow): Promise<Foto> {
    const [foto] = await toFotos([row]);
    if (foto === undefined) throw new Error('No se pudo serializar la foto');
    return foto;
}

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
 * Orden: reintento conocido → procesar y escribir archivos → insertar (la restricción única decide las carreras).
 * Si el insert no se concreta, se borran los archivos escritos.
 */
export async function subirFoto(input: SubirFotoInput): Promise<{ foto: Foto; created: boolean }> {
    const { entry, uploadId } = input;

    const known = await findPhotoByUploadId(uploadId);
    if (known !== null) return { foto: await existingOrConflict(known, entry), created: false };

    const processed = await processPhoto(input.file);
    const photoId = randomUUID();
    const { imagePath, thumbPath } = photoPaths(entry.eventId, photoId);
    const files = [imagePath, thumbPath];

    try {
        await writeFileAtomic(imagePath, processed.image);
        await writeFileAtomic(thumbPath, processed.thumb);

        const inserted = await insertPhoto({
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

        if (inserted === null) {
            // Carrera: otro request con el mismo `uploadId` ganó. Se descartan mis archivos y se devuelve su foto.
            await removeFiles(files);
            const winner = await findPhotoByUploadId(uploadId);
            if (winner === null) throw new Error('La foto del uploadId desapareció durante la subida');
            return { foto: await existingOrConflict(winner, entry), created: false };
        }

        return { foto: await toFotoUna(inserted), created: true };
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
}

/** Edita la descripción: solo el autor (403 si no), 404 si la foto no está en ese evento o está oculta. */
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
    await updatePhotoDescription(fotoId, descripcion);
    return toFotoUna({ ...found, description: descripcion, updatedAt: new Date() });
}

/** Borra la foto (Admin) y sus dos archivos. */
export async function eliminarFoto(fotoId: string): Promise<void> {
    const deleted = await deletePhotoById(fotoId);
    if (deleted === null) throw photoNotFound();
    await removeFiles([deleted.imagePath, deleted.thumbPath]).catch((error: unknown) =>
        logger.warn({ err: error, fotoId }, 'No se pudieron borrar los archivos de la foto')
    );
}
