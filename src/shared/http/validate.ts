import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { validationError } from './errors.js';

type Schemas = {
    body?: z.ZodType;
    params?: z.ZodType;
    query?: z.ZodType;
};

type Output<S> = S extends z.ZodType ? z.output<S> : unknown;

/**
 * Valida `body`, `params` y `query` con zod. Si algo falla responde 400 "Datos inválidos" con
 * `data: [{ path, message }]` (un elemento por campo, de las tres partes juntas).
 * Si pasa, reemplaza cada parte por su versión parseada (con defaults y coerciones aplicados).
 */
export function validate<S extends Schemas>(
    schemas: S
): RequestHandler<Output<S['params']>, unknown, Output<S['body']>, Output<S['query']>> {
    return (req, _res, next) => {
        const issues: z.core.$ZodIssue[] = [];
        const parsed: Partial<Record<keyof Schemas, unknown>> = {};

        for (const part of ['params', 'query', 'body'] as const) {
            const schema = schemas[part];
            if (schema === undefined) continue;
            const result = schema.safeParse(req[part]);
            if (result.success) {
                parsed[part] = result.data;
            } else {
                issues.push(...result.error.issues);
            }
        }

        if (issues.length > 0) {
            next(validationError(issues));
            return;
        }

        // En Express 5 `req.query` es un getter: se redefine como propiedad para dejar el valor parseado.
        for (const [part, value] of Object.entries(parsed)) {
            Object.defineProperty(req, part, { value, writable: true, configurable: true, enumerable: true });
        }
        next();
    };
}
