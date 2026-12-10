import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';

/** Ruta absoluta de un archivo guardado (las rutas de la base son relativas a `UPLOADS_DIR`). */
export function absolutePath(relativePath: string): string {
    return path.resolve(env.UPLOADS_DIR, relativePath);
}

/** Rutas relativas (con `/`) de la imagen y la miniatura de una foto. */
export function photoPaths(eventId: string, photoId: string): { imagePath: string; thumbPath: string } {
    return { imagePath: `fotos/${eventId}/${photoId}.jpg`, thumbPath: `fotos/${eventId}/${photoId}-mini.jpg` };
}

/** Escribe a un archivo temporal y lo renombra: nunca queda un archivo a medias. */
export async function writeFileAtomic(relativePath: string, data: Buffer): Promise<void> {
    const target = absolutePath(relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
        await writeFile(temp, data);
        await rename(temp, target);
    } catch (error) {
        await rm(temp, { force: true });
        throw error;
    }
}

/** Borra archivos; los que ya no están no son error. */
export async function removeFiles(relativePaths: string[]): Promise<void> {
    await Promise.all(relativePaths.map((relativePath) => rm(absolutePath(relativePath), { force: true })));
}
