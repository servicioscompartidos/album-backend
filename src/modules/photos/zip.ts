import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import type { Response } from 'express';
import { conflict } from '../../shared/http/errors.js';
import { trackLongResponse } from '../../shared/http/long-responses.js';
import { logger } from '../../shared/logger.js';
import { getParticipantAuthorsWithTicket, requireEvent } from '../core/index.js';
import { listAllVisibleAscending } from './repository.js';
import { absolutePath } from './storage.js';

export type ZipEntry = { name: string; path: string; present: boolean; row: string[] };
export type ZipPlan = { slug: string; entries: ZipEntry[]; csv: string };

const CSV_HEADER = ['archivo', 'autor', 'boleto', 'descripcion', 'subida', 'nota'];
const BOM = '\uFEFF';

/** Una celda del CSV: sin fórmulas de Excel (`= + - @`) y entre comillas si lleva comas, comillas o saltos de línea. */
export function csvCell(value: string): string {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** `NNNN-<boleto con 3 dígitos>-<primeros 8 del id>.jpg`: ordena bien por posición. */
export function zipEntryName(position: number, ticket: number, photoId: string): string {
    return `${String(position).padStart(4, '0')}-${String(ticket).padStart(3, '0')}-${photoId.slice(0, 8)}.jpg`;
}

/**
 * Arma el plan del ZIP: las fotos **visibles** del evento de la más vieja a la más nueva, el nombre de cada archivo,
 * si el archivo está en el disco y el `fotos.csv`. 404 si el evento no existe; 409 si no hay fotos visibles.
 */
export async function planZip(eventoId: string): Promise<ZipPlan> {
    const event = await requireEvent(eventoId);
    const rows = await listAllVisibleAscending(eventoId);
    if (rows.length === 0) {
        throw conflict({
            title: 'No hay fotos para descargar',
            message: 'El álbum todavía no tiene fotos visibles.'
        });
    }
    const authors = await getParticipantAuthorsWithTicket(rows.map((row) => row.eventParticipantId));

    const entries: ZipEntry[] = [];
    for (const [index, photo] of rows.entries()) {
        const author = authors.get(photo.eventParticipantId);
        const name = zipEntryName(index + 1, author?.boleto ?? 0, photo.id);
        const file = absolutePath(photo.imagePath);
        const present = await stat(file).then(
            (info) => info.isFile(),
            () => false
        );
        entries.push({
            name,
            path: file,
            present,
            row: [
                name,
                author?.nombre ?? '',
                String(author?.boleto ?? ''),
                photo.description ?? '',
                photo.createdAt.toISOString(),
                present ? '' : 'falta el archivo'
            ]
        });
    }
    const csv = [CSV_HEADER, ...entries.map((entry) => entry.row)]
        .map((line) => line.map(csvCell).join(','))
        .join('\r\n');
    return { slug: event.slug, entries, csv: `${BOM}${csv}\r\n` };
}

/**
 * Manda el ZIP en streaming y **sin recomprimir** (`store`: ya son JPEG). Un archivo que falta se saltea (ya está
 * anotado en el CSV). Si el cliente corta, se aborta el `archiver` y se liberan los archivos abiertos.
 */
export async function streamZip(res: Response, plan: ZipPlan): Promise<void> {
    const archive = new ZipArchive({ store: true });
    archive.on('warning', (error: Error) => logger.warn({ err: error }, 'Aviso al armar el ZIP del álbum'));
    res.status(200).set({
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${plan.slug}-fotos.zip"`,
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no'
    });
    // En el apagado: aborta el `archiver` (libera los archivos abiertos) y corta la respuesta.
    const untrack = trackLongResponse('zip', () => {
        archive.abort();
        res.destroy();
    });
    res.on('close', () => {
        untrack();
        if (!res.writableFinished) archive.abort();
    });

    archive.append(Buffer.from(plan.csv, 'utf8'), { name: 'fotos.csv' });
    for (const entry of plan.entries) {
        if (entry.present) archive.file(entry.path, { name: entry.name });
    }
    const finalized = archive.finalize();
    try {
        await pipeline(archive, res);
    } catch (error) {
        // El cliente cortó o falló el armado: no hay forma de mandar JSON a mitad del ZIP.
        logger.warn({ err: error }, 'La descarga del ZIP del álbum terminó antes de tiempo');
        res.destroy();
    }
    await finalized.catch(() => undefined);
}
