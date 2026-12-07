import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Solo se acepta un id entrante corto y sin caracteres raros, para no ensuciar los logs. */
const VALID_REQUEST_ID = /^[\w.:-]{1,128}$/;

/**
 * Asigna un id a cada request: el del header `x-request-id` si viene y es válido, o uno nuevo.
 * Lo deja en `req.id` (lo usa el log) y lo devuelve en el header `x-request-id` de la respuesta.
 */
export const requestId: RequestHandler = (req, res, next) => {
    const incoming = req.get(REQUEST_ID_HEADER);
    const id = incoming !== undefined && VALID_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    req.id = id;
    res.setHeader(REQUEST_ID_HEADER, id);
    next();
};
