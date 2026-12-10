import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { photos, type PhotoRow } from './schema.js';

export async function findPhotoByUploadId(uploadId: string): Promise<PhotoRow | null> {
    const [row] = await db.select().from(photos).where(eq(photos.uploadId, uploadId)).limit(1);
    return row ?? null;
}

/** La foto de ese evento, esté oculta o no. */
export async function findPhotoInEvent(eventId: string, photoId: string): Promise<PhotoRow | null> {
    const [row] = await db
        .select()
        .from(photos)
        .where(and(eq(photos.id, photoId), eq(photos.eventId, eventId)))
        .limit(1);
    return row ?? null;
}

/** La foto visible (no oculta) para servir sus archivos. */
export async function findVisiblePhoto(photoId: string): Promise<PhotoRow | null> {
    const [row] = await db
        .select()
        .from(photos)
        .where(and(eq(photos.id, photoId), isNull(photos.hiddenAt)))
        .limit(1);
    return row ?? null;
}

export type NewPhoto = {
    id: string;
    eventId: string;
    eventParticipantId: string;
    uploadId: string;
    description: string | null;
    width: number;
    height: number;
    imagePath: string;
    thumbPath: string;
    sizeBytes: number;
};

/** Inserta la foto. `null` si el `uploadId` ya existe (la restricción única decide la carrera). Lanza `23503` si la FK falla. */
export async function insertPhoto(input: NewPhoto): Promise<PhotoRow | null> {
    const [row] = await db.insert(photos).values(input).onConflictDoNothing({ target: photos.uploadId }).returning();
    return row ?? null;
}

export async function updatePhotoDescription(photoId: string, description: string | null): Promise<void> {
    await db.update(photos).set({ description }).where(eq(photos.id, photoId));
}

/** Borra la fila y devuelve la foto borrada (para borrar sus archivos); `null` si no existía. */
export async function deletePhotoById(photoId: string): Promise<PhotoRow | null> {
    const [row] = await db.delete(photos).where(eq(photos.id, photoId)).returning();
    return row ?? null;
}
