import type { RequestHandler } from 'express';
import type { ApiError } from '../../shared/http/api-response.js';
import { unauthorized } from '../../shared/http/errors.js';
import { readDeviceToken } from './device-token.js';
import { resolveParticipante } from './service.js';

/** 401 de las rutas del participante sin registro válido en el teléfono. */
export function participantNotFound(): ApiError<null> {
    return unauthorized({ title: 'Registro no encontrado', message: 'Registrate para continuar.' });
}

/**
 * Protege las rutas del participante: busca la sesión por el hash del `X-Device-Token` (el token no está
 * firmado, así que siempre consulta la base) y deja `req.participante = { id, name, identidad }`.
 * Sin token válido responde 401 "Registro no encontrado" (contrato: docs/api/contratos.md#fase-4-registro-del-invitado).
 */
export const requireParticipant: RequestHandler = (req, _res, next) => {
    resolveParticipante(readDeviceToken(req)).then((participante) => {
        if (participante === null) {
            next(participantNotFound());
            return;
        }
        req.participante = participante;
        next();
    }, next);
};
