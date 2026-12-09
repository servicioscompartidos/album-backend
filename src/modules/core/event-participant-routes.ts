import express, { Router } from 'express';
import { ApiError, ApiResponse } from '../../shared/http/api-response.js';
import { conflict, notFound } from '../../shared/http/errors.js';
import { send } from '../../shared/http/send.js';
import { openSse } from '../../shared/http/sse.js';
import { validate } from '../../shared/http/validate.js';
import {
    createImportManager,
    finMessage,
    ImportInProgressError,
    type ImportEvent,
    type ImportManager,
    type ImportManagerOptions
} from './event-participant-import.js';
import {
    agregarParticipante,
    cambiarExclusion,
    editarParticipante,
    ensureEvent,
    listarParticipantes,
    marcarAsistencia,
    quitarParticipante
} from './event-participant-service.js';
import { requireAdmin } from './require-admin.js';
import {
    agregarParticipanteBodySchema,
    asistenciaBodySchema,
    editarParticipanteBodySchema,
    eventoParticipantesParamsSchema,
    exclusionBodySchema,
    importacionIdParamsSchema,
    importarParticipantesBodySchema,
    listarParticipantesQuerySchema,
    participanteEventoParamsSchema,
    type ImportacionData,
    type ImportacionIniciadaData,
    type ImportacionProgresoData,
    type ListarParticipantesData,
    type ParticipanteEvento,
    type ParticipanteEventoData
} from './validators.js';

/** La importación trae su propio parser (10 MB): el global la saltea (ver `src/app.ts`). */
export const IMPORT_BODY_LIMIT = '10mb';
const IMPORT_PATH_PATTERN = /^\/api\/eventos\/[^/]+\/participantes\/importaciones\/?$/;

/** ¿Es el `POST` de la importación? (el parser global de 1 MB no debe tocarlo). */
export function isImportRequest(method: string, path: string): boolean {
    return method === 'POST' && IMPORT_PATH_PATTERN.test(path);
}

function importNotFound(): ApiError<null> {
    return notFound({
        title: 'Importación no encontrada',
        message: 'Puede que haya vencido o que el servidor se haya reiniciado.'
    });
}

function participanteResponse(
    statusCode: number,
    title: string,
    participante: ParticipanteEvento,
    warnings: string[] = []
): ApiResponse<ParticipanteEventoData> {
    return new ApiResponse<ParticipanteEventoData>({
        statusCode,
        title,
        message: `${title}.`,
        data: { participante },
        ...(warnings.length > 0 ? { warnings } : {})
    });
}

/** El cuerpo que viaja en el `data:` de cada evento SSE (siempre `ApiResponse` / `ApiError`). */
function eventBody(
    event: ImportEvent
): ApiResponse<ImportacionProgresoData | ImportacionData> | ReturnType<ApiError<ImportacionData>['getResponse']> {
    if (event.event === 'progreso') {
        const { importacion } = event;
        return new ApiResponse<ImportacionProgresoData>({
            statusCode: 200,
            title: 'Importando participantes',
            message: `Procesadas ${importacion.procesadas} de ${importacion.total} filas.`,
            data: { importacion }
        });
    }
    if (event.event === 'fin') {
        return new ApiResponse<ImportacionData>({
            statusCode: 200,
            title: 'Importación terminada',
            message: finMessage(event.importacion),
            data: { importacion: event.importacion },
            warnings: event.avisos
        });
    }
    return new ApiError<ImportacionData>({
        statusCode: 500,
        title: 'La importación se interrumpió',
        message: event.mensaje,
        data: { importacion: event.importacion }
    }).getResponse();
}

/**
 * Rutas de los participantes del evento (contrato: docs/api/contratos.md#feature-2-fase-2-participantes-del-evento).
 * Fábrica: cada app tiene su propio gestor de importaciones (estado en memoria).
 */
export function createEventParticipantRouter(importOptions: ImportManagerOptions = {}): Router {
    const router = Router();
    const imports: ImportManager = createImportManager(importOptions);

    router.use('/eventos/:eventoId/participantes', requireAdmin);
    router.use('/participantes/importaciones', requireAdmin);

    /* ------------------------------------------ Importación ------------------------------------------ */

    /** POST /api/eventos/:eventoId/participantes/importaciones — 202; procesa en segundo plano. */
    router.post(
        '/eventos/:eventoId/participantes/importaciones',
        express.json({ limit: IMPORT_BODY_LIMIT }),
        validate({ params: eventoParticipantesParamsSchema, body: importarParticipantesBodySchema }),
        async (req, res) => {
            await ensureEvent(req.params.eventoId);
            try {
                const started = imports.start(req.params.eventoId, req.body);
                req.log.info(
                    { importacionId: started.id, eventoId: started.eventoId, total: started.total },
                    'Importación de participantes iniciada'
                );
                send(
                    res,
                    new ApiResponse<ImportacionIniciadaData>({
                        statusCode: 202,
                        title: 'Importación iniciada',
                        message: 'Importación iniciada.',
                        data: { importacion: started }
                    })
                );
            } catch (error) {
                if (error instanceof ImportInProgressError) {
                    throw conflict({
                        title: 'Importación en curso',
                        message: 'Esperá a que termine la importación anterior.',
                        data: { importacion: { id: error.importacionId, eventoId: error.eventoId } }
                    });
                }
                throw error;
            }
        }
    );

    /** GET /api/participantes/importaciones/:id/eventos — SSE: `progreso`, `fin` y `fallo`. */
    router.get(
        '/participantes/importaciones/:id/eventos',
        validate({ params: importacionIdParamsSchema }),
        (req, res) => {
            if (imports.get(req.params.id) === null) throw importNotFound();

            let unsubscribe: (() => void) | null = null;
            const stream = openSse(res, { onClose: () => unsubscribe?.() });
            unsubscribe = imports.subscribe(req.params.id, (event) => {
                stream.send(event.event, eventBody(event));
                if (event.event !== 'progreso') stream.close();
            });
            if (unsubscribe === null) stream.close();
        }
    );

    /** GET /api/participantes/importaciones/:id — el mismo estado como respuesta normal. */
    router.get('/participantes/importaciones/:id', validate({ params: importacionIdParamsSchema }), (req, res) => {
        const state = imports.get(req.params.id);
        if (state === null) throw importNotFound();
        const { importacion, avisos } = state;
        send(
            res,
            new ApiResponse<ImportacionData>({
                statusCode: 200,
                title: 'Importación',
                message: `Procesadas ${importacion.procesadas} de ${importacion.total} filas.`,
                data: { importacion },
                warnings: avisos
            })
        );
    });

    /* ---------------------------------------- Lista del evento ---------------------------------------- */

    /** GET /api/eventos/:eventoId/participantes */
    router.get(
        '/eventos/:eventoId/participantes',
        validate({ params: eventoParticipantesParamsSchema, query: listarParticipantesQuerySchema }),
        async (req, res) => {
            const data = await listarParticipantes(req.params.eventoId, req.query);
            send(
                res,
                new ApiResponse<ListarParticipantesData>({
                    statusCode: 200,
                    title: 'Participantes',
                    message: 'Lista de participantes del evento.',
                    data
                })
            );
        }
    );

    /** POST /api/eventos/:eventoId/participantes — alta manual. */
    router.post(
        '/eventos/:eventoId/participantes',
        validate({ params: eventoParticipantesParamsSchema, body: agregarParticipanteBodySchema }),
        async (req, res) => {
            const { participante, warnings } = await agregarParticipante(req.params.eventoId, req.body);
            send(res, participanteResponse(201, 'Participante agregado', participante, warnings));
        }
    );

    /** PATCH /api/eventos/:eventoId/participantes/:participanteId — edita a la persona. */
    router.patch(
        '/eventos/:eventoId/participantes/:participanteId',
        validate({ params: participanteEventoParamsSchema, body: editarParticipanteBodySchema }),
        async (req, res) => {
            const { participante, warnings } = await editarParticipante(
                req.params.eventoId,
                req.params.participanteId,
                req.body
            );
            send(res, participanteResponse(200, 'Participante actualizado', participante, warnings));
        }
    );

    /** PUT /api/eventos/:eventoId/participantes/:participanteId/asistencia */
    router.put(
        '/eventos/:eventoId/participantes/:participanteId/asistencia',
        validate({ params: participanteEventoParamsSchema, body: asistenciaBodySchema }),
        async (req, res) => {
            const participante = await marcarAsistencia(req.params.eventoId, req.params.participanteId, req.body);
            send(
                res,
                participanteResponse(
                    200,
                    req.body.presente ? 'Marcado como presente' : 'Marcado como invitado',
                    participante
                )
            );
        }
    );

    /** PUT /api/eventos/:eventoId/participantes/:participanteId/exclusion */
    router.put(
        '/eventos/:eventoId/participantes/:participanteId/exclusion',
        validate({ params: participanteEventoParamsSchema, body: exclusionBodySchema }),
        async (req, res) => {
            const participante = await cambiarExclusion(req.params.eventoId, req.params.participanteId, req.body);
            send(
                res,
                participanteResponse(
                    200,
                    req.body.excluido ? 'Excluido del sorteo' : 'Incluido en el sorteo',
                    participante
                )
            );
        }
    );

    /** DELETE /api/eventos/:eventoId/participantes/:participanteId — quita de la lista (la persona queda). */
    router.delete(
        '/eventos/:eventoId/participantes/:participanteId',
        validate({ params: participanteEventoParamsSchema }),
        async (req, res) => {
            await quitarParticipante(req.params.eventoId, req.params.participanteId);
            send(
                res,
                new ApiResponse({
                    statusCode: 200,
                    title: 'Participante quitado de la lista',
                    message: 'Participante quitado de la lista.'
                })
            );
        }
    );

    return router;
}
