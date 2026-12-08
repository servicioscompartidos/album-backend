import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { ApiError, ApiResponse } from '../../shared/http/api-response.js';
import { send } from '../../shared/http/send.js';
import { validate } from '../../shared/http/validate.js';
import { readDeviceToken } from './device-token.js';
import { participantNotFound } from './require-participant.js';
import { registerParticipante, resolveParticipante } from './service.js';
import { registroBodySchema, type ParticipanteMeData, type RegistroData } from './validators.js';

/** Registros permitidos por IP dentro de la ventana (cuentan todos los intentos). */
export const REGISTRO_MAX_ATTEMPTS = 20;
export const REGISTRO_WINDOW_MS = 60_000;

/**
 * Rutas del participante (contrato: docs/api/contratos.md#fase-4-registro-del-invitado).
 * Es una fábrica para que cada app tenga su propio contador de registros (en memoria).
 */
export function createParticipantRouter(): Router {
    const router = Router();

    /** 20 registros por minuto por IP (`req.ip`, respeta `trust proxy`). Cuentan los exitosos y los fallidos. */
    const registroLimiter = rateLimit({
        windowMs: REGISTRO_WINDOW_MS,
        limit: REGISTRO_MAX_ATTEMPTS,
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

    return router;
}
