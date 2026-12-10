import sharp from 'sharp';

export const MAX_IMAGE_SIDE = 2560;
export const MAX_THUMB_SIDE = 640;
/** Tope de megapíxeles de entrada: una imagen gigante comprimida no tiene que tumbar el servidor. */
export const MAX_INPUT_PIXELS = 60_000_000;
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);

/** El archivo no es una foto JPEG, PNG o WebP legible. */
export class UnsupportedImageError extends Error {
    constructor(cause?: unknown) {
        super('Formato de imagen no soportado', { cause });
    }
}

export type ProcessedImage = {
    image: Buffer;
    thumb: Buffer;
    width: number;
    height: number;
};

/**
 * Detecta el formato por el contenido y vuelve a codificar: orientación EXIF aplicada, lado mayor de 2560 px
 * (sin agrandar), JPEG calidad 85, fondo blanco si había transparencia y **sin metadatos** (sharp no los copia).
 * La miniatura sale de la imagen ya procesada: lado mayor de 640 px, JPEG calidad 75.
 */
export async function processPhoto(input: Buffer): Promise<ProcessedImage> {
    try {
        const metadata = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
        if (metadata.format === undefined || !ACCEPTED_FORMATS.has(metadata.format)) {
            throw new UnsupportedImageError();
        }

        const main = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
            .rotate()
            .flatten({ background: '#ffffff' })
            .resize({ width: MAX_IMAGE_SIDE, height: MAX_IMAGE_SIDE, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 85 })
            .toBuffer({ resolveWithObject: true });

        const thumb = await sharp(main.data)
            .resize({ width: MAX_THUMB_SIDE, height: MAX_THUMB_SIDE, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 75 })
            .toBuffer();

        return { image: main.data, thumb, width: main.info.width, height: main.info.height };
    } catch (error) {
        throw error instanceof UnsupportedImageError ? error : new UnsupportedImageError(error);
    }
}
