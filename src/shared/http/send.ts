import type { Response } from 'express';
import type { ApiResponse } from './api-response.js';

/** Única forma de responder con éxito (o con un estado informado): el status HTTP sale del `ApiResponse`. */
export function send<T>(res: Response, response: ApiResponse<T>): void {
    res.status(response.statusCode).json(response);
}
