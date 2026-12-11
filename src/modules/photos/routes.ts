import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer, { MulterError } from 'multer';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ApiError, ApiResponse } from '../../shared/http/api-response.js';
import { validationError } from '../../shared/http/errors.js';
import { send } from '../../shared/http/send.js';
import { validate } from '../../shared/http/validate.js';
import {
    isAdminRequest,
    participantNotFound,
    requireAdmin,
    requireEvent,
    requireParticipant,
    renderQr,
    resolveEventEntry,
    type EventEntry,
    type Participante
} from '../core/index.js';
import { streamAlbum } from './album-stream.js';
import { planZip, streamZip } from './zip.js';
import { UnsupportedImageError } from './image-processing.js';
import { findAnyPhoto } from './repository.js';
import type { PhotoRow } from './schema.js';
import {
    detalleFoto,
    cambiarVisibilidad,
    editarDescripcion,
    eliminarFoto,
    getAlbumConfig,
    isUuid,
    listarFotos,
    listarFotosAdmin,
    nombreDeDescarga,
    photoNotFound,
    presentacionAdmin,
    presentacionParticipante,
    subirFoto
} from './service.js';
import { absolutePath } from './storage.js';
import {
    DESCRIPTION_MESSAGE,
    MAX_PHOTO_BYTES,
    PHOTO_FILE_MESSAGE,
    albumStreamQuerySchema,
    eventoFotosParamsSchema,
    listarFotosAdminQuerySchema,
    visibilidadBodySchema,
    visibilidadParamsSchema,
    editarFotoBodySchema,
    fotoIdParamsSchema,
    fotoParamsSchema,
    fotoQrQuerySchema,
    listarFotosQuerySchema,
    subirFotoBodySchema,
    type AlbumConfigData,
    type DetalleFotoData,
    type FotoAdminData,
    type ListarFotosAdminData,
    type FotoData,
    type ListarFotosData,
    type PresentacionData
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

/** `validate` de la query tipado para encadenarlo con los middlewares del participante (el valor sale con `parsedQuery`). */
const validateQuery = (schema: z.ZodType): RequestHandler => validate({ query: schema });
const parsedQuery = <S extends z.ZodType>(req: Request, _schema: S): z.output<S> => req.query as unknown as z.output<S>;

const uploadBodySchema = subirFotoBodySchema.extend({
    foto: z.instanceof(Buffer, { message: PHOTO_FILE_MESSAGE })
});

/**
 * La foto que se puede servir a este request: las visibles son públicas por id; una oculta solo la sirve el Admin
 * (con `Cache-Control: private, no-store`). `null` si no existe, o está oculta y no es el Admin.
 */
async function findServablePhoto(req: Request, fotoId: string): Promise<{ photo: PhotoRow; cache: string } | null> {
    if (!isUuid(fotoId)) return null;
    const photo = await findAnyPhoto(fotoId);
    if (photo === null) return null;
    if (photo.hiddenAt === null) return { photo, cache: 'private, max-age=3600' };
    return isAdminRequest(req) ? { photo, cache: 'private, no-store' } : null;
}

/** Envía un archivo JPEG de la foto: 404 JSON si no existe, está oculta (y no es el Admin) o falta el archivo. */
async function sendImage(req: Request, res: Response, next: NextFunction, kind: 'imagen' | 'miniatura'): Promise<void> {
    try {
        const fotoId = String(req.params['fotoId']);
        const servable = await findServablePhoto(req, fotoId);
        if (servable === null) throw photoNotFound();
        const { photo, cache } = servable;

        const file = absolutePath(kind === 'imagen' ? photo.imagePath : photo.thumbPath);
        const info = await stat(file).catch(() => null);
        if (info === null || !info.isFile()) throw photoNotFound();

        res.status(200).set({
            'Content-Type': 'image/jpeg',
            'Content-Length': String(info.size),
            'Cache-Control': cache,
            'X-Content-Type-Options': 'nosniff'
        });
        if (kind === 'imagen' && req.query['descargar'] === '1') {
            const filename = await nombreDeDescarga(photo);
            if (filename !== null) res.set('Content-Disposition', `attachment; filename="${filename}"`);
        }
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

    /** GET /api/album/:slug/fotos — fotos visibles del evento, con cursor (el más reciente primero). */
    router.get(
        '/album/:slug/fotos',
        requireParticipant,
        resolveEntry,
        validateQuery(listarFotosQuerySchema),
        async (req, res) => {
            const data = await listarFotos(entryOf(res), parsedQuery(req, listarFotosQuerySchema));
            send(
                res,
                new ApiResponse<ListarFotosData>({
                    statusCode: 200,
                    title: 'Fotos del álbum',
                    message: 'Fotos del evento, de la más reciente a la más vieja.',
                    data
                })
            );
        }
    );

    /** GET /api/album/:slug/presentacion — todas las fotos visibles, de la más vieja a la más nueva (participante). */
    router.get('/album/:slug/presentacion', requireParticipant, resolveEntry, async (_req, res) => {
        const data = await presentacionParticipante(entryOf(res));
        send(
            res,
            new ApiResponse<PresentacionData>({
                statusCode: 200,
                title: 'Presentación',
                message: 'Fotos del evento para la presentación.',
                data
            })
        );
    });

    /** GET /api/eventos/:eventoId/presentacion — la misma respuesta para el Admin (sin registrar la computadora). */
    router.get(
        '/eventos/:eventoId/presentacion',
        requireAdmin,
        validate({ params: eventoFotosParamsSchema }),
        async (req, res) => {
            const data = await presentacionAdmin(req.params.eventoId);
            send(
                res,
                new ApiResponse<PresentacionData>({
                    statusCode: 200,
                    title: 'Presentación',
                    message: 'Fotos del evento para la presentación.',
                    data
                })
            );
        }
    );

    /** GET /api/album/:slug/eventos — SSE con los cambios del álbum (el token va en el header, nunca en la URL). */
    router.get(
        '/album/:slug/eventos',
        requireParticipant,
        resolveEntry,
        validateQuery(albumStreamQuerySchema),
        async (req, res) => {
            const header = req.get('last-event-id')?.trim();
            const fromHeader = header !== undefined && /^\d{1,15}$/.test(header) ? Number(header) : undefined;
            await streamAlbum(res, entryOf(res).eventId, fromHeader ?? parsedQuery(req, albumStreamQuerySchema).desde);
        }
    );

    /** GET /api/fotos/:fotoId — el detalle con las vecinas (participante en la lista del evento de la foto). */
    router.get('/fotos/:fotoId', requireParticipant, async (req, res) => {
        const data = await detalleFoto(participanteDe(req).id, String(req.params['fotoId']));
        send(
            res,
            new ApiResponse<DetalleFotoData>({
                statusCode: 200,
                title: 'Foto',
                message: 'Detalle de la foto.',
                data
            })
        );
    });

    /** GET /api/fotos/:fotoId/qr — QR de la página de la foto (público por id; una oculta da 404, salvo para el Admin). */
    router.get(
        '/fotos/:fotoId/qr',
        validate({ params: fotoParamsSchema, query: fotoQrQuerySchema }),
        async (req, res) => {
            const servable = await findServablePhoto(req, String(req.params['fotoId']));
            if (servable === null) throw photoNotFound();
            const { photo, cache } = servable;
            const url = `${env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/f/${photo.id}`;
            res.status(200)
                .set({
                    'Content-Type': req.query.formato === 'svg' ? 'image/svg+xml' : 'image/png',
                    'Content-Disposition': 'inline',
                    'Cache-Control': cache,
                    'X-Content-Type-Options': 'nosniff'
                })
                .send(await renderQr(url, req.query.formato));
        }
    );

    /** GET /api/fotos/:fotoId/imagen y /miniatura — públicos por id (un `<img>` no manda el token). */
    router.get('/fotos/:fotoId/imagen', (req, res, next) => void sendImage(req, res, next, 'imagen'));
    router.get('/fotos/:fotoId/miniatura', (req, res, next) => void sendImage(req, res, next, 'miniatura'));

    /** PUT /api/fotos/:fotoId/visibilidad — oculta o muestra una foto y publica el cambio (Admin). */
    router.put(
        '/fotos/:fotoId/visibilidad',
        requireAdmin,
        validate({ params: visibilidadParamsSchema, body: visibilidadBodySchema }),
        async (req, res) => {
            const foto = await cambiarVisibilidad(req.params.fotoId, req.body.oculta);
            send(
                res,
                new ApiResponse<FotoAdminData>({
                    statusCode: 200,
                    title: req.body.oculta ? 'Foto oculta' : 'Foto visible',
                    message: req.body.oculta
                        ? 'La foto ya no se ve en el álbum.'
                        : 'La foto vuelve a verse en el álbum.',
                    data: { foto }
                })
            );
        }
    );

    /** GET /api/eventos/:eventoId/fotos — todas las fotos del evento para el Admin, con cursor. */
    router.get(
        '/eventos/:eventoId/fotos',
        requireAdmin,
        validate({ params: eventoFotosParamsSchema }),
        validateQuery(listarFotosAdminQuerySchema),
        async (req, res) => {
            const data = await listarFotosAdmin(req.params.eventoId, parsedQuery(req, listarFotosAdminQuerySchema));
            send(
                res,
                new ApiResponse<ListarFotosAdminData>({
                    statusCode: 200,
                    title: 'Fotos del evento',
                    message: 'Fotos del evento, visibles y ocultas.',
                    data
                })
            );
        }
    );

    /** GET /api/eventos/:eventoId/fotos/eventos — SSE del Admin (cookie): los cambios con `FotoAdmin`. */
    router.get(
        '/eventos/:eventoId/fotos/eventos',
        requireAdmin,
        validate({ params: eventoFotosParamsSchema }),
        validateQuery(albumStreamQuerySchema),
        async (req, res) => {
            await requireEvent(req.params.eventoId);
            const header = req.get('last-event-id')?.trim();
            const fromHeader = header !== undefined && /^\d{1,15}$/.test(header) ? Number(header) : undefined;
            await streamAlbum(
                res,
                req.params.eventoId,
                fromHeader ?? parsedQuery(req, albumStreamQuerySchema).desde,
                'admin'
            );
        }
    );

    /** GET /api/eventos/:eventoId/fotos/zip — el álbum (solo visibles) en un ZIP en streaming. */
    router.get(
        '/eventos/:eventoId/fotos/zip',
        requireAdmin,
        validate({ params: eventoFotosParamsSchema }),
        async (req, res) => {
            await streamZip(res, await planZip(req.params.eventoId));
        }
    );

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
