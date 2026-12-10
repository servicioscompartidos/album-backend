import type { Request, RequestHandler } from 'express';
import { unauthorized } from '../../shared/http/errors.js';
import { readSession } from './session.js';

/**
 * Protege las rutas de gestión: verifica la cookie de sesión (firma y vencimiento) y deja
 * `req.admin = { id, username }`. No consulta la base en cada request: la cookie firmada alcanza.
 * Sin sesión válida responde 401 "Sesión expirada" (contrato: docs/api/contratos.md#fase-3-autenticación).
 */
export const requireAdmin: RequestHandler = (req, _res, next) => {
    const session = readSession(req);
    if (session === null) {
        next(unauthorized({ title: 'Sesión expirada', message: 'Tu sesión terminó. Iniciá sesión nuevamente.' }));
        return;
    }
    req.admin = session.admin;
    next();
};

/** ¿El request trae la cookie de sesión del Admin vigente? Para rutas públicas que dan más al Admin (no responde 401). */
export function isAdminRequest(req: Request): boolean {
    return readSession(req) !== null;
}
