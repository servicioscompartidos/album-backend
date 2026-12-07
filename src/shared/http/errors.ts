import type { z } from 'zod';
import { ApiError } from './api-response.js';

/** Un campo con problemas en un error de validación. */
export type FieldError = { path: string; message: string };

/** Lo que se puede sobrescribir de cada atajo. */
type Overrides<T> = { title?: string; message?: string; data?: T };

function build<T>(statusCode: number, title: string, message: string, overrides: Overrides<T>): ApiError<T> {
    return new ApiError<T>({
        statusCode,
        title: overrides.title ?? title,
        message: overrides.message ?? message,
        data: overrides.data
    });
}

export const badRequest = <T = null>(overrides: Overrides<T> = {}) =>
    build(400, 'Solicitud inválida', 'La solicitud no se pudo procesar.', overrides);

/** Convierte los issues de zod en `[{ path: "campo.sub", message }]`, uno por campo. */
export function toFieldErrors(issues: readonly z.core.$ZodIssue[]): FieldError[] {
    return issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }));
}

export const validationError = (
    issues: readonly z.core.$ZodIssue[],
    overrides: Omit<Overrides<FieldError[]>, 'data'> = {}
) =>
    build<FieldError[]>(400, 'Datos inválidos', 'Revisa los campos marcados.', {
        ...overrides,
        data: toFieldErrors(issues)
    });

export const unauthorized = <T = null>(overrides: Overrides<T> = {}) =>
    build(401, 'No autenticado', 'Inicia sesión para continuar.', overrides);

export const forbidden = <T = null>(overrides: Overrides<T> = {}) =>
    build(403, 'Sin permiso', 'No tienes permiso para realizar esta acción.', overrides);

export const notFound = <T = null>(overrides: Overrides<T> = {}) =>
    build(404, 'No encontrado', 'El recurso solicitado no existe.', overrides);

export const conflict = <T = null>(overrides: Overrides<T> = {}) =>
    build(409, 'Conflicto', 'La operación entra en conflicto con el estado actual.', overrides);

export const internalError = <T = null>(overrides: Overrides<T> = {}) =>
    build(500, 'Error interno', 'Ocurrió un error inesperado. Intenta de nuevo en unos minutos.', overrides);
