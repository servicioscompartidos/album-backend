import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { ApiError, ApiResponse } from '../../shared/http/api-response.js';
import { send } from '../../shared/http/send.js';
import { validate } from '../../shared/http/validate.js';
import { readDeviceToken } from './device-token.js';
import { entrarAEvento, listEventosDeParticipante } from './event-participant-service.js';
import { participantNotFound, requireParticipant } from './require-participant.js';
import { registerParticipante, resolveParticipante } from './service.js';
import {
    registroBodySchema,
    type EventoParticipanteData,
    type EventosParticipanteData,
    type Participante,
    type ParticipanteMeData,
    type RegistroData
} from './validators.js';

/** El participante que dejó `requireParticipant` (si falta, el 401 de siempre). */
function participanteDe(req: Request): Participante {
    if (req.participante === undefined) throw participantNotFound();
    return req.participante;
}

/** Ventana del límite de registros por IP (cuentan todos los intentos). El máximo es `env.REGISTRO_MAX_POR_MINUTO`. */
export const REGISTRO_WINDOW_MS = 60_000;

/**
 * Rutas del participante (contrato: docs/api/contratos.md#fase-4-registro-del-invitado).
 * Es una fábrica para que cada app tenga su propio contador de registros (en memoria).
 */
export function createParticipantRouter(options: { registroMax?: number } = {}): Router {
    const router = Router();

    /** `REGISTRO_MAX_POR_MINUTO` registros por minuto por IP (`req.ip`, respeta `trust proxy`). Cuentan los exitosos y los fallidos. */
    const registroLimiter = rateLimit({
        windowMs: REGISTRO_WINDOW_MS,
        limit: options.registroMax ?? env.REGISTRO_MAX_POR_MINUTO,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        handler: (_req, _res, next) => {
            next(
                new ApiError({
                    statusCode: 429,
                    title: 'Demasiados intentos',
                    message: 'Esperá un minuto y volvé a probar.'
                })
            );
        }
    });

    /** POST /api/participantes/registro — 201 contacto nuevo, 200 contacto existente. */
    router.post(
        '/participantes/registro',
        registroLimiter,
        validate({ body: registroBodySchema }),
        async (req, res) => {
            const { participante, token, created } = await registerParticipante(req.body);
            req.log.info({ contactId: participante.id, created }, 'Registro del participante');
            send(
                res,
                new ApiResponse<RegistroData>({
                    statusCode: created ? 201 : 200,
                    title: 'Registro listo',
                    message: created ? 'Te registraste correctamente.' : 'Recuperamos tu registro.',
                    data: { participante, token }
                })
            );
        }
    );

    /** GET /api/participantes/me — de quién es el token; actualiza `last_seen_at`. */
    router.get('/participantes/me', async (req, res) => {
        const participante = await resolveParticipante(readDeviceToken(req), { touch: true });
        if (participante === null) throw participantNotFound();

        send(
            res,
            new ApiResponse<ParticipanteMeData>({
                statusCode: 200,
                title: 'Registro activo',
                message: 'Este teléfono está registrado.',
                data: { participante }
            })
        );
    });

    /** GET /api/participantes/me/eventos — los eventos en cuya lista está la persona. */
    router.get('/participantes/me/eventos', requireParticipant, async (req, res) => {
        const eventos = await listEventosDeParticipante(participanteDe(req).id);
        send(
            res,
            new ApiResponse<EventosParticipanteData>({
                statusCode: 200,
                title: 'Tus eventos',
                message: 'Eventos en los que estás en la lista.',
                data: { eventos }
            })
        );
    });

    /** GET /api/participantes/me/eventos/:slug — entrar a un evento (solo lectura; no marca presente). */
    router.get('/participantes/me/eventos/:slug', requireParticipant, async (req, res) => {
        const evento = await entrarAEvento(participanteDe(req).id, String(req.params['slug']));
        send(
            res,
            new ApiResponse<EventoParticipanteData>({
                statusCode: 200,
                title: 'Evento',
                message: 'Estás en la lista de este evento.',
                data: { evento }
            })
        );
    });

    return router;
}
