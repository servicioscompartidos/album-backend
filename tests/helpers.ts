import type { Response } from 'supertest';

/** Cuerpo JSON de una respuesta de la API (ApiResponse o ApiError.getResponse()). */
export type ApiBody<T = unknown> = {
    statusCode: number;
    title: string;
    message: string;
    success: boolean;
    data: T;
    warnings?: unknown[];
};

/** `res.body` de supertest viene como `any`: esto lo tipa para las aserciones. */
export function bodyOf<T = unknown>(res: Response): ApiBody<T> {
    return res.body as ApiBody<T>;
}
