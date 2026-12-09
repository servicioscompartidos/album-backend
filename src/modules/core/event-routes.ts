import { Router } from 'express';
import { ApiResponse } from '../../shared/http/api-response.js';
import { send } from '../../shared/http/send.js';
import { validate } from '../../shared/http/validate.js';
import { crearEvento, editarEvento, eliminarEvento, generarQr, listarEventos, obtenerEvento } from './event-service.js';
import { requireAdmin } from './require-admin.js';
import {
    crearEventoBodySchema,
    editarEventoBodySchema,
    eventoIdParamsSchema,
    qrQuerySchema,
    type EventoData,
    type ListarEventosData
} from './validators.js';

const SLUG_WARNING = 'La dirección del evento cambió: los QR impresos antes dejan de funcionar.';

/** Rutas de eventos del Admin (contrato: docs/api/contratos.md#feature-2-fase-1-eventos). */
export function createEventRouter(): Router {
    const router = Router();
    router.use('/eventos', requireAdmin);

    router.get('/eventos', async (_req, res) => {
        const eventos = await listarEventos();
        send(
            res,
            new ApiResponse<ListarEventosData>({
                statusCode: 200,
                title: 'Eventos',
                message: 'Lista de eventos.',
                data: { eventos }
            })
        );
    });

    router.post('/eventos', validate({ body: crearEventoBodySchema }), async (req, res) => {
        const evento = await crearEvento(req.body);
        send(
            res,
            new ApiResponse<EventoData>({
                statusCode: 201,
                title: 'Evento creado',
                message: 'Evento creado.',
                data: { evento }
            })
        );
    });

    router.get('/eventos/:id', validate({ params: eventoIdParamsSchema }), async (req, res) => {
        const evento = await obtenerEvento(req.params.id);
        send(
            res,
            new ApiResponse<EventoData>({
                statusCode: 200,
                title: 'Evento',
                message: 'Detalle del evento.',
                data: { evento }
            })
        );
    });

    router.patch(
        '/eventos/:id',
        validate({ params: eventoIdParamsSchema, body: editarEventoBodySchema }),
        async (req, res) => {
            const { evento, slugCambio } = await editarEvento(req.params.id, req.body);
            send(
                res,
                new ApiResponse<EventoData>({
                    statusCode: 200,
                    title: 'Evento actualizado',
                    message: 'Evento actualizado.',
                    data: { evento },
                    ...(slugCambio ? { warnings: [SLUG_WARNING] } : {})
                })
            );
        }
    );

    router.delete('/eventos/:id', validate({ params: eventoIdParamsSchema }), async (req, res) => {
        await eliminarEvento(req.params.id);
        send(res, new ApiResponse({ statusCode: 200, title: 'Evento eliminado', message: 'Evento eliminado.' }));
    });

    /** GET /api/eventos/:id/qr — única respuesta que no es `ApiResponse`: el binario. */
    router.get(
        '/eventos/:id/qr',
        validate({ params: eventoIdParamsSchema, query: qrQuerySchema }),
        async (req, res) => {
            const { body, slug } = await generarQr(req.params.id, req.query.formato);
            res.status(200)
                .setHeader('Content-Type', req.query.formato === 'svg' ? 'image/svg+xml' : 'image/png')
                .setHeader('Content-Disposition', `attachment; filename="qr-${slug}.${req.query.formato}"`)
                .setHeader('Cache-Control', 'no-store')
                .send(body);
        }
    );

    return router;
}
