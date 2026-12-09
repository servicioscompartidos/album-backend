import { Router } from 'express';
import { ApiResponse } from '../../shared/http/api-response.js';
import { send } from '../../shared/http/send.js';
import { createAuthRouter } from './auth-routes.js';
import { createEventParticipantRouter } from './event-participant-routes.js';
import type { ImportManagerOptions } from './event-participant-import.js';
import { createEventRouter } from './event-routes.js';
import { createParticipantRouter } from './participant-routes.js';
import { getHealth, getLiveness } from './service.js';

/**
 * Router del módulo Core: health, autenticación del Admin, registro del participante, eventos y sus participantes.
 * Una instancia nueva por app (el login y el registro tienen su propio contador).
 */
export function createCoreRouter(options: { import?: ImportManagerOptions } = {}): Router {
    const coreRouter = Router();

    /** GET /api/health/live — liveness puro (contrato: docs/api/contratos.md#fase-1-health). */
    coreRouter.get('/health/live', (_req, res) => {
        send(
            res,
            new ApiResponse({
                statusCode: 200,
                title: 'Servicio activo',
                message: 'El servicio está en funcionamiento.',
                data: getLiveness()
            })
        );
    });

    /** GET /api/health — diagnóstico con la base (contrato: docs/api/contratos.md#fase-1-health). */
    coreRouter.get('/health', async (req, res) => {
        const health = await getHealth();

        if (health.status === 'ok') {
            send(
                res,
                new ApiResponse({
                    statusCode: 200,
                    title: 'Servicio operativo',
                    message: 'El servicio y la base de datos responden correctamente.',
                    data: health
                })
            );
            return;
        }

        req.log.warn({ health }, 'Healthcheck degradado: la base de datos no responde');
        send(
            res,
            new ApiResponse({
                statusCode: 503,
                title: 'Servicio degradado',
                message: 'La base de datos no responde. Algunas funciones no están disponibles.',
                success: false,
                data: health
            })
        );
    });

    /** /api/auth/* — login, logout y me (contrato: docs/api/contratos.md#fase-3-autenticación). */
    coreRouter.use(createAuthRouter());

    /** /api/participantes/* — registro y me (contrato: docs/api/contratos.md#fase-4-registro-del-invitado). */
    coreRouter.use(createParticipantRouter());

    /** /api/eventos/:eventoId/participantes/* y /api/participantes/importaciones/* — la lista de cada evento (contrato: docs/api/contratos.md#feature-2-fase-2-participantes-del-evento). */
    coreRouter.use(createEventParticipantRouter(options.import));

    /** /api/eventos/* — eventos del Admin y su QR (contrato: docs/api/contratos.md#feature-2-fase-1-eventos). */
    coreRouter.use(createEventRouter());

    return coreRouter;
}
