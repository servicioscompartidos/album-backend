import type { Express } from 'express';
import request from 'supertest';
import { bodyOf } from './helpers.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Base caída de verdad: la app se arma con una DATABASE_URL que apunta a un puerto donde no escucha nadie.
 * (Cada archivo de prueba tiene sus propios módulos, así que el pool de este archivo es otro.)
 */
let app: Express;
let closeDb: () => Promise<void>;

beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://album:album@127.0.0.1:1/album_test');
    app = (await import('../src/app.js')).createApp();
    ({ closeDb } = await import('../src/db/client.js'));
});

afterAll(async () => {
    await closeDb();
    vi.unstubAllEnvs();
});

describe('con la base caída', () => {
    it('GET /api/health/live sigue respondiendo 200 con uptimeSeconds entero', async () => {
        const res = await request(app).get('/api/health/live');

        expect(res.status).toBe(200);
        expect(bodyOf(res).success).toBe(true);
        expect(Number.isInteger(bodyOf<{ uptimeSeconds: number }>(res).data.uptimeSeconds)).toBe(true);
        expect(res.headers['x-request-id']).toBeTruthy();
    });

    it('GET /api/health responde 503 degradado con success: false', async () => {
        const res = await request(app).get('/api/health');

        expect(res.status).toBe(503);
        expect(res.body).toEqual({
            statusCode: 503,
            title: 'Servicio degradado',
            message: 'La base de datos no responde. Algunas funciones no están disponibles.',
            success: false,
            data: { status: 'degraded', db: 'down', appEnv: 'local' }
        });
        expect(res.headers['x-request-id']).toBeTruthy();
    });
});
