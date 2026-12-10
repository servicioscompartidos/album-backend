import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer, { MulterError } from 'multer';
import { z } from 'zod';
import { ApiError, ApiResponse } from '../../shared/http/api-response.js';
import { validationError } from '../../shared/http/errors.js';
import { send } from '../../shared/http/send.js';
import { validate } from '../../shared/http/validate.js';
import {
    participantNotFound,
    requireAdmin,
    requireParticipant,
    resolveEventEntry,
    type EventEntry,
    type Participante
} from '../core/index.js';
import { UnsupportedImageError } from './image-processing.js';
import { findVisiblePhoto } from './repository.js';
import { editarDescripcion, eliminarFoto, getAlbumConfig, isUuid, photoNotFound, subirFoto } from './service.js';
import { absolutePath } from './storage.js';
import {
    DESCRIPTION_MESSAGE,
    MAX_PHOTO_BYTES,
    PHOTO_FILE_MESSAGE,
    editarFotoBodySchema,
    fotoIdParamsSchema,
    subirFotoBodySchema,
    type AlbumConfigData,
    type FotoData
} from './validators.js';

/** Subidas permitidas por teléfono (por el hash del token, no por IP) dentro de la ventana. */
export const UPLOAD_MAX_PER_WINDOW = 60;
export const UPLOAD_WINDOW_MS = 60_000;

/** Lo que `resolveEntry` deja para los handlers siguientes. */
type Locals = { participante: Participante; entry: EventEntry };

function participanteDe(req: Request): Participante {
    if (req.participante === undefined) throw participantNotFound();
    return req.participante;
}

/** Traduce los errores de multer a `ApiError`. */
function multerError(error: unknown): unknown {
    if (!(error instanceof MulterError)) return error;
    switch (error.code) {
        case 'LIMIT_FILE_SIZE':
            return new ApiError({ statusCode: 413, title: 'Foto muy pesada', message: 'La foto supera los 15 MB.' });
        case 'LIMIT_UNEXPECTED_FILE':
            return validationError([{ code: 'custom', path: ['foto'], message: PHOTO_FILE_MESSAGE }]);
        case 'LIMIT_FIELD_VALUE':
        case 'LIMIT_FIELD_KEY':
        case 'LIMIT_FIELD_COUNT':
        case 'LIMIT_PART_COUNT':
        case 'LIMIT_FILE_COUNT':
            return validationError([
                { code: 'custom', path: [error.field ?? 'descripcion'], message: DESCRIPTION_MESSAGE }
            ]);
        default:
            return validationError([{ code: 'custom', path: ['foto'], message: PHOTO_FILE_MESSAGE }]);
    }
}

const uploader = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 4, fieldSize: 4 * 1024, parts: 6 }
}).single('foto');

const readMultipart: RequestHandler = (req, res, next) => {
    uploader(req, res, (error: unknown) => {
        next(error === undefined || error === null ? undefined : multerError(error));
    });
};

/** Pone el archivo dentro del body para validarlo junto con los campos (un solo 400 con todos los problemas). */
const attachFile: RequestHandler = (req, _res, next) => {
    req.body = { ...(req.body as Record<string, unknown> | undefined), foto: req.file?.buffer ?? null };
    next();
};

const uploadBodySchema = subirFotoBodySchema.extend({
    foto: z.instanceof(Buffer, { message: PHOTO_FILE_MESSAGE })
});

/** Envía un archivo JPEG de la foto visible: 404 JSON si no existe, está oculta o falta el archivo. */
async function sendImage(req: Request, res: Response, next: NextFunction, kind: 'imagen' | 'miniatura'): Promise<void> {
    try {
        const fotoId = String(req.params['fotoId']);
        const photo = isUuid(fotoId) ? await findVisiblePhoto(fotoId) : null;
        if (photo === null) throw photoNotFound();

        const file = absolutePath(kind === 'imagen' ? photo.imagePath : photo.thumbPath);
        const info = await stat(file).catch(() => null);
        if (info === null || !info.isFile()) throw photoNotFound();

        res.status(200).set({
            'Content-Type': 'image/jpeg',
            'Content-Length': String(info.size),
            'Cache-Control': 'private, max-age=3600',
            'X-Content-Type-Options': 'nosniff'
        });
        await pipeline(createReadStream(file), res);
    } catch (error) {
        if (res.headersSent) {
            res.destroy();
            return;
        }
        next(error);
    }
}

/**
 * Rutas del módulo Fotos (contrato: docs/api/contratos.md#feature-3-fase-1-subida-de-fotos).
 * Fábrica: cada app tiene su propio contador de subidas (en memoria).
 */
export function createPhotosRouter(): Router {
    const router = Router();

    /** 60 subidas por minuto por teléfono (hash del token). Va después de `requireParticipant`: el token ya es válido. */
    const uploadLimiter = rateLimit({
        windowMs: UPLOAD_WINDOW_MS,
        limit: UPLOAD_MAX_PER_WINDOW,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        keyGenerator: (req) =>
            createHash('sha256')
                .update(req.get('x-device-token') ?? '', 'utf8')
                .digest('hex'),
        handler: (_req, _res, next) => {
            next(
                new ApiError({
                    statusCode: 429,
                    title: 'Demasiadas fotos',
                    message: 'Esperá un minuto y volvé a probar.'
                })
            );
        }
    });

    /** Resuelve el evento por slug y la lista: 404 / 403 como en la entrada al evento. */
    const resolveEntry: RequestHandler = (req, res, next) => {
        const participante = participanteDe(req);
        resolveEventEntry(participante.id, String(req.params['slug'])).then((entry) => {
            (res.locals as Partial<Locals>).entry = entry;
            next();
        }, next);
    };
    const entryOf = (res: Response): EventEntry => {
        const entry = (res.locals as Partial<Locals>).entry;
        if (entry === undefined) throw new Error('Falta resolveEntry en la ruta');
        return entry;
    };

    /** GET /api/album/config — límites de la subida (público). */
    router.get('/album/config', (_req, res) => {
        send(
            res,
            new ApiResponse<AlbumConfigData>({
                statusCode: 200,
                title: 'Configuración del álbum',
                message: 'Límites de la subida de fotos.',
                data: getAlbumConfig()
            })
        );
    });

    /** POST /api/album/:slug/fotos — una foto por request, idempotente por `uploadId`. */
    router.post(
        '/album/:slug/fotos',
        requireParticipant,
        uploadLimiter,
        resolveEntry,
        readMultipart,
        attachFile,
        validate({ body: uploadBodySchema }),
        async (req, res) => {
            const participante = participanteDe(req);
            const { foto, created } = await subirFoto({
                contactId: participante.id,
                slug: String(req.params['slug']),
                entry: entryOf(res),
                uploadId: req.body.uploadId,
                descripcion: req.body.descripcion ?? null,
                file: req.body.foto
            }).catch((error: unknown) => {
                if (error instanceof UnsupportedImageError) {
                    throw new ApiError({
                        statusCode: 415,
                        title: 'Formato no soportado',
                        message: 'Solo se pueden subir fotos JPEG, PNG o WebP.'
                    });
                }
                throw error;
            });
            req.log.info({ fotoId: foto.id, created }, 'Foto subida');
            send(
                res,
                new ApiResponse<FotoData>({
                    statusCode: created ? 201 : 200,
                    title: 'Foto compartida',
                    message: 'Tu foto ya está en el álbum.',
                    data: { foto }
                })
            );
        }
    );

    /** PATCH /api/album/:slug/fotos/:fotoId — la descripción, solo el autor. */
    router.patch(
        '/album/:slug/fotos/:fotoId',
        requireParticipant,
        resolveEntry,
        validate({ body: editarFotoBodySchema }),
        async (req, res) => {
            const foto = await editarDescripcion(entryOf(res), String(req.params['fotoId']), req.body.descripcion);
            send(
                res,
                new ApiResponse<FotoData>({
                    statusCode: 200,
                    title: 'Descripción guardada',
                    message: 'Guardamos la descripción de tu foto.',
                    data: { foto }
                })
            );
        }
    );

    /** GET /api/fotos/:fotoId/imagen y /miniatura — públicos por id (un `<img>` no manda el token). */
    router.get('/fotos/:fotoId/imagen', (req, res, next) => void sendImage(req, res, next, 'imagen'));
    router.get('/fotos/:fotoId/miniatura', (req, res, next) => void sendImage(req, res, next, 'miniatura'));

    /** DELETE /api/fotos/:fotoId — borra la foto y sus archivos (Admin). */
    router.delete('/fotos/:fotoId', requireAdmin, validate({ params: fotoIdParamsSchema }), async (req, res) => {
        await eliminarFoto(req.params.fotoId);
        send(
            res,
            new ApiResponse<null>({
                statusCode: 200,
                title: 'Foto eliminada',
                message: 'La foto se eliminó del álbum.',
                data: null
            })
        );
    });

    return router;
}
