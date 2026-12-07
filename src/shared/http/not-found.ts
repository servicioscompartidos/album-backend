import type { RequestHandler } from 'express';
import { notFound as notFoundError } from './errors.js';

/** Va después de todos los routers: cualquier ruta que llegue hasta acá no existe. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
    next(notFoundError({ message: `No existe la ruta ${req.method} ${req.path}.` }));
};
