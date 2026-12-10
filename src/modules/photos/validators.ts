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

/* ------------------------------- Fase 2: álbum en tiempo real ------------------------------- */

export const ALBUM_PAGE_DEFAULT = 30;
export const ALBUM_PAGE_MAX = 60;
export const CURSOR_MESSAGE = 'El cursor no es válido.';
export const LIMIT_MESSAGE = 'El límite tiene que ser un número entre 1 y 60.';
export const SINCE_MESSAGE = 'El parámetro desde tiene que ser un número entero.';

const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;
const CURSOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lo que lleva el cursor: la fecha de creación (con microsegundos, como la guarda PostgreSQL) y el id de la última foto. */
export type AlbumCursor = { createdAt: string; id: string };

export function encodeCursor(cursor: AlbumCursor): string {
    return Buffer.from(`${cursor.createdAt}|${cursor.id}`, 'utf8').toString('base64url');
}

/** `null` si el texto no es un cursor que emitió este servidor. */
export function decodeCursor(value: string): AlbumCursor | null {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(value)) return null;
    const [createdAt, id, ...rest] = Buffer.from(value, 'base64url').toString('utf8').split('|');
    if (createdAt === undefined || id === undefined || rest.length > 0) return null;
    if (!CURSOR_TIMESTAMP.test(createdAt) || !CURSOR_UUID.test(id)) return null;
    return { createdAt, id: id.toLowerCase() };
}

/** Query de GET /api/album/:slug/fotos */
export const listarFotosQuerySchema = z.object({
    cursor: z
        .string({ message: CURSOR_MESSAGE })
        .transform((value, ctx) => {
            const decoded = decodeCursor(value);
            if (decoded === null) {
                ctx.addIssue({ code: 'custom', message: CURSOR_MESSAGE });
                return z.NEVER;
            }
            return decoded;
        })
        .optional(),
    limite: z.coerce
        .number({ message: LIMIT_MESSAGE })
        .int({ message: LIMIT_MESSAGE })
        .min(1, { message: LIMIT_MESSAGE })
        .max(ALBUM_PAGE_MAX, { message: LIMIT_MESSAGE })
        .default(ALBUM_PAGE_DEFAULT)
});
export type ListarFotosQuery = z.output<typeof listarFotosQuerySchema>;

/** `data` de GET /api/album/:slug/fotos */
export const listarFotosDataSchema = z.object({
    fotos: z.array(fotoSchema),
    siguienteCursor: z.string().nullable(),
    total: z.number().int().min(0),
    ultimoCambio: z.number().int().min(0)
});
export type ListarFotosData = z.infer<typeof listarFotosDataSchema>;

/** Query de GET /api/album/:slug/eventos (el `Last-Event-ID` va en el header). */
export const albumStreamQuerySchema = z.object({
    desde: z.coerce
        .number({ message: SINCE_MESSAGE })
        .int({ message: SINCE_MESSAGE })
        .min(0, { message: SINCE_MESSAGE })
        .optional()
});

/** `data` de GET /api/fotos/:fotoId */
export const detalleFotoDataSchema = z.object({
    foto: fotoSchema,
    evento: z.object({ slug: z.string(), name: z.string(), eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    anteriorId: z.uuid().nullable(),
    siguienteId: z.uuid().nullable(),
    esMia: z.boolean()
});
export type DetalleFotoData = z.infer<typeof detalleFotoDataSchema>;

/** Eventos SSE del álbum: `foto-nueva`, `foto-actualizada` y `foto-visible` traen la foto; `foto-oculta` y `foto-eliminada`, el id. */
export const ALBUM_CHANGE_TYPES = [
    'foto-nueva',
    'foto-actualizada',
    'foto-oculta',
    'foto-visible',
    'foto-eliminada'
] as const;
export type AlbumChangeType = (typeof ALBUM_CHANGE_TYPES)[number];

export const albumEventoFotoSchema = z.object({ foto: fotoSchema, total: z.number().int().min(0) });
export type AlbumEventoFoto = z.infer<typeof albumEventoFotoSchema>;
export const albumEventoIdSchema = z.object({ id: z.uuid(), total: z.number().int().min(0) });
export type AlbumEventoId = z.infer<typeof albumEventoIdSchema>;
export const albumResetSchema = z.object({ ultimoCambio: z.number().int().min(0) });
export type AlbumReset = z.infer<typeof albumResetSchema>;

/** Query de GET /api/fotos/:fotoId/qr */
export const fotoQrQuerySchema = z.object({
    formato: z.enum(['png', 'svg'], { message: 'El formato debe ser png o svg.' }).default('png')
});
export type FotoQrQuery = z.infer<typeof fotoQrQuerySchema>;

/** Params con el id de la foto (cualquier texto: uno que no es UUID es un 404). */
export const fotoParamsSchema = z.object({ fotoId: z.string() });
