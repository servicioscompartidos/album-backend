import request from 'supertest';
import { bodyOf } from './helpers.js';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb } from '../src/db/client.js';
import { healthDataSchema, healthLiveDataSchema } from '../src/modules/core/validators.js';

const app = createApp();

afterAll(async () => {
    await closeDb();
});

describe('GET /api/health/live', () => {
    it('responde 200 con status "live" y uptimeSeconds entero', async () => {
        const res = await request(app).get('/api/health/live');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            statusCode: 200,
            title: 'Servicio activo',
            message: expect.any(String) as string,
            success: true,
            data: { status: 'live', uptimeSeconds: expect.any(Number) as number }
        });
        expect(healthLiveDataSchema.parse(bodyOf(res).data)).toBeTruthy();
        // El deploy busca este texto literal en el JSON.
        expect(res.text).toMatch(/"uptimeSeconds":\d+[,}]/);
    });
});

describe('GET /api/health', () => {
    it('responde 200 con la base arriba', async () => {
        const res = await request(app).get('/api/health');

        expect(res.status).toBe(200);
        expect(bodyOf(res).data).toEqual({ status: 'ok', db: 'ok', appEnv: 'local' });
    });

    it('la respuesta es un ApiResponse', async () => {
        const res = await request(app).get('/api/health');

        expect(res.body).toEqual({
            statusCode: 200,
            title: 'Servicio operativo',
            message: 'El servicio y la base de datos responden correctamente.',
            success: true,
            data: { status: 'ok', db: 'ok', appEnv: 'local' }
        });
        expect(healthDataSchema.parse(bodyOf(res).data)).toEqual({ status: 'ok', db: 'ok', appEnv: 'local' });
    });
});

describe('x-request-id', () => {
    it('genera un id si el request no trae uno', async () => {
        const res = await request(app).get('/api/health/live');

        expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
        expect(res.body).not.toHaveProperty('requestId');
    });

    it('devuelve el id que trae el request', async () => {
        const res = await request(app).get('/api/health').set('x-request-id', 'prueba-123');

        expect(res.headers['x-request-id']).toBe('prueba-123');
    });

    it('ignora un id entrante inválido y genera uno nuevo', async () => {
        const res = await request(app).get('/api/health/live').set('x-request-id', 'con espacios y\tcosas raras');

        expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
});
