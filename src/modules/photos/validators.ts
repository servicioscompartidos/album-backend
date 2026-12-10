import { z } from 'zod';

export const MAX_MB_PER_PHOTO = 15;
export const MAX_PHOTO_BYTES = MAX_MB_PER_PHOTO * 1024 * 1024;
export const PHOTO_FORMATS = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const UPLOAD_ID_MESSAGE = 'El ID de subida no es válido.';
export const DESCRIPTION_MESSAGE = 'La descripción admite hasta 300 caracteres.';
export const PHOTO_FILE_MESSAGE = 'Elegí una foto para subir.';

/** Descripción: sin espacios en los extremos, hasta 300 caracteres; vacía se guarda `null`. */
export const descripcionSchema = z
    .string({ message: DESCRIPTION_MESSAGE })
    .trim()
    .max(300, { message: DESCRIPTION_MESSAGE })
    .transform((value) => (value === '' ? null : value));

/** Foto en las respuestas (un solo serializador). `autor.nombre` es el nombre, nunca la identidad. */
export const fotoSchema = z.object({
    id: z.uuid(),
    descripcion: z.string().nullable(),
    ancho: z.number().int(),
    alto: z.number().int(),
    autor: z.object({ nombre: z.string() }),
    createdAt: z.iso.datetime(),
    urls: z.object({ imagen: z.string(), miniatura: z.string() })
});
export type Foto = z.infer<typeof fotoSchema>;

export const fotoDataSchema = z.object({ foto: fotoSchema });
export type FotoData = z.infer<typeof fotoDataSchema>;

/** `data` de GET /api/album/config */
export const albumConfigDataSchema = z.object({
    maxFotosPorSubida: z.number().int().min(1),
    maxMbPorFoto: z.number().int().min(1),
    formatos: z.array(z.string())
});
export type AlbumConfigData = z.infer<typeof albumConfigDataSchema>;

/** Campos de texto del multipart de POST /api/album/:slug/fotos (el archivo `foto` se valida aparte). */
export const subirFotoBodySchema = z.object({
    uploadId: z.uuid({ message: UPLOAD_ID_MESSAGE }),
    descripcion: descripcionSchema.optional()
});
export type SubirFotoBody = z.infer<typeof subirFotoBodySchema>;

/** Body de PATCH /api/album/:slug/fotos/:fotoId */
export const editarFotoBodySchema = z.object(
    { descripcion: descripcionSchema.nullable() },
    { message: DESCRIPTION_MESSAGE }
);
export type EditarFotoBody = z.infer<typeof editarFotoBodySchema>;

/** Params de DELETE /api/fotos/:fotoId (Admin). */
export const fotoIdParamsSchema = z.object({ fotoId: z.uuid({ message: 'El id de la foto no es válido.' }) });
