import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { ApiError } from './api-response.js';
import { badRequest, internalError, validationError } from './errors.js';

/** Errores que lanza el parser de body de Express (body-parser). */
type BodyParserError = { type: string; status: number };

function isBodyParserError(error: unknown): error is BodyParserError {
    return (
        typeof error === 'object' &&
        error !== null &&
        'type' in error &&
        typeof error.type === 'string' &&
        'status' in error &&
        typeof error.status === 'number'
    );
}

/** Traduce cualquier error a un `ApiError`. Lo que no se reconoce es un 500 genérico. */
export function toApiError(error: unknown): ApiError<unknown> {
    if (error instanceof ApiError) {
        return error as ApiError<unknown>;
    }
    if (error instanceof ZodError) {
        return validationError(error.issues);
    }
    if (isBodyParserError(error) && error.status >= 400 && error.status < 500) {
        if (error.type === 'entity.parse.failed') {
            return badRequest({ message: 'El cuerpo de la solicitud no es un JSON válido.' });
        }
        if (error.type === 'entity.too.large') {
            return new ApiError({
                statusCode: 413,
                title: 'Solicitud demasiado grande',
                message: 'El cuerpo de la solicitud supera el tamaño permitido.'
            });
        }
        return badRequest();
    }
    return internalError();
}

/**
 * Último middleware: responde con `ApiError.getResponse()`.
 * Los errores inesperados van completos al log (con el requestId); al cliente solo le llega un mensaje genérico.
 */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
    if (res.headersSent) {
        next(error);
        return;
    }

    const apiError = toApiError(error);
    if (apiError.statusCode >= 500) {
        req.log.error({ err: error }, 'Error inesperado');
    }
    res.status(apiError.statusCode).json(apiError.getResponse());
};
