import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lt, max, min, sql, type SQL } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { albumChanges, photos, type AlbumChangeRow, type PhotoRow } from './schema.js';
import type { AlbumChangeType, AlbumCursor, EstadoFoto, ResumenFotos } from './validators.js';

/** Una transacción de Drizzle (las escrituras que publican un cambio comparten la del cambio). */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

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
export async function insertPhoto(tx: Tx, input: NewPhoto): Promise<PhotoRow | null> {
    const [row] = await tx.insert(photos).values(input).onConflictDoNothing({ target: photos.uploadId }).returning();
    return row ?? null;
}

/** Cambia la descripción. `null` si la foto ya no existe. */
export async function updatePhotoDescription(
    tx: Tx,
    photoId: string,
    description: string | null
): Promise<PhotoRow | null> {
    const [row] = await tx.update(photos).set({ description }).where(eq(photos.id, photoId)).returning();
    return row ?? null;
}

/** Borra la fila y devuelve la foto borrada (para borrar sus archivos); `null` si no existía. */
export async function deletePhotoById(tx: Tx, photoId: string): Promise<PhotoRow | null> {
    const [row] = await tx.delete(photos).where(eq(photos.id, photoId)).returning();
    return row ?? null;
}

/** Cualquier foto por id (oculta o no): para armar un cambio o borrarla. */
export async function findAnyPhoto(photoId: string): Promise<PhotoRow | null> {
    const [row] = await db.select().from(photos).where(eq(photos.id, photoId)).limit(1);
    return row ?? null;
}

export async function findPhotosByIds(ids: string[]): Promise<PhotoRow[]> {
    if (ids.length === 0) return [];
    return db.select().from(photos).where(inArray(photos.id, ids));
}

/* ------------------------------- Lista, total y vecinas ------------------------------- */

export async function countVisiblePhotos(eventId: string): Promise<number> {
    const [row] = await db
        .select({ total: count() })
        .from(photos)
        .where(and(eq(photos.eventId, eventId), isNull(photos.hiddenAt)));
    return row?.total ?? 0;
}

export type PhotoPageRow = { photo: PhotoRow; createdAtText: string };

/**
 * Una página de fotos del evento, de la más reciente a la más vieja (`estado`: solo visibles por defecto). El cursor
 * compara `(created_at, id)` con la fecha tal como la guarda PostgreSQL (microsegundos): con milisegundos de
 * JavaScript se perderían fotos del mismo instante.
 */
export async function listPhotos(
    eventId: string,
    limit: number,
    cursor: AlbumCursor | undefined,
    estado: EstadoFoto = 'visibles'
): Promise<PhotoPageRow[]> {
    const conditions: SQL[] = [eq(photos.eventId, eventId)];
    if (estado === 'visibles') conditions.push(isNull(photos.hiddenAt));
    if (estado === 'ocultas') conditions.push(isNotNull(photos.hiddenAt));
    if (cursor !== undefined) {
        conditions.push(
            sql`(${photos.createdAt}, ${photos.id}) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
        );
    }
    return db
        .select({ photo: photos, createdAtText: sql<string>`${photos.createdAt}::text` })
        .from(photos)
        .where(and(...conditions))
        .orderBy(desc(photos.createdAt), desc(photos.id))
        .limit(limit);
}

/** Total, visibles y ocultas del evento (una sola consulta). */
export async function countPhotoSummary(eventId: string, executor: Tx | typeof db = db): Promise<ResumenFotos> {
    const [row] = await executor
        .select({
            total: count(),
            visibles: sql<number>`count(*) filter (where ${photos.hiddenAt} is null)`.mapWith(Number),
            ocultas: sql<number>`count(*) filter (where ${photos.hiddenAt} is not null)`.mapWith(Number)
        })
        .from(photos)
        .where(eq(photos.eventId, eventId));
    return row ?? { total: 0, visibles: 0, ocultas: 0 };
}

/** Todas las fotos visibles del evento, de la más vieja a la más nueva (para el ZIP). */
export async function listAllVisibleAscending(eventId: string): Promise<PhotoRow[]> {
    return db
        .select()
        .from(photos)
        .where(and(eq(photos.eventId, eventId), isNull(photos.hiddenAt)))
        .orderBy(asc(photos.createdAt), asc(photos.id));
}

/** Las `limit` fotos visibles más recientes del evento (de la más nueva a la más vieja; la presentación las invierte). */
export async function listRecentVisible(eventId: string, limit: number): Promise<PhotoRow[]> {
    return db
        .select()
        .from(photos)
        .where(and(eq(photos.eventId, eventId), isNull(photos.hiddenAt)))
        .orderBy(desc(photos.createdAt), desc(photos.id))
        .limit(limit);
}

/**
 * Oculta (`hidden = true`) o muestra la foto. Devuelve la foto solo si **cambió** (repetir el mismo estado no
 * toca nada); `null` si ya estaba así o no existe.
 */
export async function setPhotoHidden(tx: Tx, photoId: string, hidden: boolean): Promise<PhotoRow | null> {
    const [row] = await tx
        .update(photos)
        .set({ hiddenAt: hidden ? new Date() : null })
        .where(and(eq(photos.id, photoId), hidden ? isNull(photos.hiddenAt) : isNotNull(photos.hiddenAt)))
        .returning();
    return row ?? null;
}

/** Las vecinas visibles de una foto: la más nueva que ella (`anterior`) y la más vieja (`siguiente`). */
export async function findNeighbors(
    eventId: string,
    photoId: string
): Promise<{ anteriorId: string | null; siguienteId: string | null }> {
    const self = sql`(select p2.created_at, p2.id from photos p2 where p2.id = ${photoId})`;
    const base = [eq(photos.eventId, eventId), isNull(photos.hiddenAt)];
    const [newer] = await db
        .select({ id: photos.id })
        .from(photos)
        .where(and(...base, sql`(${photos.createdAt}, ${photos.id}) > ${self}`))
        .orderBy(asc(photos.createdAt), asc(photos.id))
        .limit(1);
    const [older] = await db
        .select({ id: photos.id })
        .from(photos)
        .where(and(...base, sql`(${photos.createdAt}, ${photos.id}) < ${self}`))
        .orderBy(desc(photos.createdAt), desc(photos.id))
        .limit(1);
    return { anteriorId: newer?.id ?? null, siguienteId: older?.id ?? null };
}

/* ------------------------------- Registro de cambios ------------------------------- */

export async function insertChange(
    tx: Tx,
    input: { eventId: string; type: AlbumChangeType; photoId: string }
): Promise<AlbumChangeRow> {
    // Foto exacta del momento del cambio: se cuenta en la misma transacción que la escritura.
    const resumen = await countPhotoSummary(input.eventId, tx);
    const [row] = await tx
        .insert(albumChanges)
        .values({ ...input, visibleCount: resumen.visibles, hiddenCount: resumen.ocultas })
        .returning();
    if (row === undefined) throw new Error('No se pudo registrar el cambio del álbum');
    return row;
}

/** El id del último cambio del evento (0 si no hay). */
export async function findLastChangeId(eventId: string): Promise<number> {
    const [row] = await db
        .select({ last: max(albumChanges.id) })
        .from(albumChanges)
        .where(eq(albumChanges.eventId, eventId));
    return row?.last ?? 0;
}

/** El id más alto de todo el registro (0 si está vacío). */
export async function findGlobalLastChangeId(): Promise<number> {
    const [row] = await db.select({ last: max(albumChanges.id) }).from(albumChanges);
    return row?.last ?? 0;
}

/** El id más bajo que queda en el registro, o `null` si está vacío. */
export async function findOldestChangeId(): Promise<number | null> {
    const [row] = await db.select({ first: min(albumChanges.id) }).from(albumChanges);
    return row?.first ?? null;
}

/** Hasta `limit` cambios del evento con `id` mayor al dado, en orden. */
export async function listChangesAfter(eventId: string, afterId: number, limit: number): Promise<AlbumChangeRow[]> {
    return db
        .select()
        .from(albumChanges)
        .where(and(eq(albumChanges.eventId, eventId), gt(albumChanges.id, afterId)))
        .orderBy(asc(albumChanges.id))
        .limit(limit);
}

/** Borra los cambios anteriores a la fecha. Devuelve cuántos y el id más alto borrado (`null` si no borró nada). */
export async function deleteChangesBefore(cutoff: Date): Promise<{ count: number; maxId: number | null }> {
    const deleted = await db
        .delete(albumChanges)
        .where(lt(albumChanges.createdAt, cutoff))
        .returning({ id: albumChanges.id });
    return {
        count: deleted.length,
        maxId: deleted.length === 0 ? null : deleted.reduce((highest, row) => Math.max(highest, row.id), 0)
    };
}
