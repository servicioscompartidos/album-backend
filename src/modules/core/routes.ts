import { Router } from 'express';
import { ApiResponse } from '../../shared/http/api-response.js';
import { send } from '../../shared/http/send.js';
import { createAuthRouter } from './auth-routes.js';
import { getHealth, getLiveness } from './service.js';

/** Router del módulo Core: health y autenticación. Una instancia nueva por app (el login tiene su propio contador). */
export function createCoreRouter(): Router {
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

    return coreRouter;
}
