import type { Express } from 'express';
import request from 'supertest';
import { bodyOf } from './helpers.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * APP_ENV distinto del default: la app se arma con APP_ENV=pruebas.
 * (Cada archivo de prueba tiene sus propios módulos, así que `env` y el logger de este archivo son otros.)
 */
let app: Express;
let closeDb: () => Promise<void>;
let logBindings: () => Record<string, unknown>;

beforeAll(async () => {
    vi.stubEnv('APP_ENV', 'pruebas');
    app = (await import('../src/app.js')).createApp();
    ({ closeDb } = await import('../src/db/client.js'));
    const { logger } = await import('../src/shared/logger.js');
    logBindings = () => logger.bindings();
});

afterAll(async () => {
    await closeDb();
    vi.unstubAllEnvs();
});

describe('APP_ENV=pruebas', () => {
    it('GET /api/health informa el ambiente en data.appEnv', async () => {
        const res = await request(app).get('/api/health');

        expect(res.status).toBe(200);
        expect(bodyOf(res).data).toEqual({ status: 'ok', db: 'ok', appEnv: 'pruebas' });
    });

    it('cada línea de log lleva appEnv', () => {
        expect(logBindings()).toMatchObject({ appEnv: 'pruebas' });
    });
});
