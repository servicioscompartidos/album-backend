import { Router } from 'express';
import request from 'supertest';
import { bodyOf } from './helpers.js';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { closeDb } from '../src/db/client.js';
import { ApiResponse } from '../src/shared/http/api-response.js';
import { conflict } from '../src/shared/http/errors.js';
import { send } from '../src/shared/http/send.js';
import { validate } from '../src/shared/http/validate.js';

/** Rutas que existen solo dentro de esta prueba (no en la app). */
const testRouter = Router();

testRouter.post(
    '/__test/validacion/:id',
    validate({
        params: z.object({ id: z.coerce.number().int().positive() }),
        query: z.object({ pagina: z.coerce.number().int().min(1).default(1) }),
        body: z.object({
            nombre: z.string().min(1),
            contacto: z.object({ correo: z.email() })
        })
    }),
    (req, res) => {
        send(
            res,
            new ApiResponse({
                statusCode: 200,
                title: 'Ok',
                message: 'Datos válidos.',
                data: { id: req.params.id, pagina: req.query.pagina, nombre: req.body.nombre }
            })
        );
    }
);

testRouter.get('/__test/explota', () => {
    throw new Error('detalle interno secreto: password=1234 en db.ts:42');
});

testRouter.get('/__test/explota-async', async () => {
    await Promise.resolve();
    throw new TypeError('fallo asíncrono con detalles internos');
});

testRouter.get('/__test/conflicto', () => {
    throw conflict({ message: 'Ya existe.' });
});

const app = createApp({ extraRouters: [testRouter] });

afterAll(async () => {
    await closeDb();
});

const apiErrorShape = (statusCode: number, title: string) => ({
    statusCode,
    title,
    message: expect.any(String) as string,
    success: false,
    data: null
});

describe('ruta inexistente', () => {
    it('responde 404 con la forma de ApiError y nombra el método y la ruta', async () => {
        const res = await request(app).get('/api/no-existe?x=1');

        expect(res.status).toBe(404);
        expect(res.body).toEqual(apiErrorShape(404, 'No encontrado'));
        expect(bodyOf(res).message).toBe('No existe la ruta GET /api/no-existe.');
        expect(Object.keys(res.body as object).sort()).toEqual(['data', 'message', 'statusCode', 'success', 'title']);
        expect(res.headers['x-request-id']).toBeTruthy();
    });

    it('también fuera de /api', async () => {
        const res = await request(app).delete('/cualquier/cosa');

        expect(res.status).toBe(404);
        expect(bodyOf(res).message).toBe('No existe la ruta DELETE /cualquier/cosa.');
    });
});

describe('error de validación', () => {
    it('responde 400 con data como lista de { path, message }', async () => {
        const res = await request(app)
            .post('/api/__test/validacion/abc?pagina=0')
            .send({ nombre: '', contacto: { correo: 'no-es-correo' } });

        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ statusCode: 400, title: 'Datos inválidos', success: false });
        expect(res.headers['x-request-id']).toBeTruthy();

        const data = bodyOf<{ path: string; message: string }[]>(res).data;
        expect(data.map((issue) => issue.path).sort()).toEqual(['contacto.correo', 'id', 'nombre', 'pagina']);
        for (const issue of data) {
            expect(Object.keys(issue).sort()).toEqual(['message', 'path']);
            expect(typeof issue.message).toBe('string');
        }
    });

    it('si los datos son válidos, el handler recibe los valores parseados', async () => {
        const res = await request(app)
            .post('/api/__test/validacion/7')
            .send({ nombre: 'Ana', contacto: { correo: 'ana@example.com' } });

        expect(res.status).toBe(200);
        expect(bodyOf(res).data).toEqual({ id: 7, pagina: 1, nombre: 'Ana' });
    });
});

describe('error inesperado', () => {
    it.each(['/api/__test/explota', '/api/__test/explota-async'])(
        '%s responde 500 sin stack ni detalles internos',
        async (path) => {
            const res = await request(app).get(path);

            expect(res.status).toBe(500);
            expect(res.body).toEqual({
                statusCode: 500,
                title: 'Error interno',
                message: 'Ocurrió un error inesperado. Intenta de nuevo en unos minutos.',
                success: false,
                data: null
            });
            expect(res.text).not.toMatch(/secreto|password|asíncrono|stack|at \w|\.ts/);
            expect(res.headers['x-request-id']).toBeTruthy();
        }
    );
});

describe('ApiError lanzado', () => {
    it('responde con su status, título y mensaje', async () => {
        const res = await request(app).get('/api/__test/conflicto');

        expect(res.status).toBe(409);
        expect(res.body).toEqual({
            statusCode: 409,
            title: 'Conflicto',
            message: 'Ya existe.',
            success: false,
            data: null
        });
    });
});

describe('JSON mal formado', () => {
    it('responde 400 con el formato de ApiError, no el HTML de Express', async () => {
        const res = await request(app)
            .post('/api/__test/validacion/1')
            .set('content-type', 'application/json')
            .send('{"nombre": "Ana",');

        expect(res.status).toBe(400);
        expect(res.headers['content-type']).toMatch(/application\/json/);
        expect(res.body).toEqual(apiErrorShape(400, 'Solicitud inválida'));
        expect(bodyOf(res).message).toBe('El cuerpo de la solicitud no es un JSON válido.');
        expect(res.headers['x-request-id']).toBeTruthy();
    });

    it('un body de más de 1 MB responde 413 con el formato de ApiError', async () => {
        const res = await request(app)
            .post('/api/__test/validacion/1')
            .set('content-type', 'application/json')
            .send(JSON.stringify({ nombre: 'x'.repeat(1024 * 1024 + 10) }));

        expect(res.status).toBe(413);
        expect(res.body).toEqual(apiErrorShape(413, 'Solicitud demasiado grande'));
    });
});
