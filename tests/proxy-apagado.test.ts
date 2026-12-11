import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { contacts } from '../src/modules/core/schema.js';
import { createSessionToken, setSessionCookie } from '../src/modules/core/session.js';
import { inArray } from 'drizzle-orm';
import { streamZip, type ZipPlan } from '../src/modules/photos/zip.js';
import { openLongResponseCount } from '../src/shared/http/long-responses.js';
import { gracefulShutdown } from '../src/shared/http/shutdown.js';
import { openSse } from '../src/shared/http/sse.js';

/** Detrás del proxy de TI (cookie Secure, IP real por X-Forwarded-For) y apagado ordenado (feature 3, fase 5). */

/**
 * Estas pruebas no dependen del admin de la base: `auth.test.ts` borra y recrea `admin_users` en paralelo. El login
 * correcto se reemplaza por una ruta de prueba que usa el mismo `setSessionCookie` que el login real, y los intentos
 * fallidos fallan igual exista o no el admin.
 */
const USERNAME = 'admin';
const WRONG_PASSWORD = 'clave-que-no-es';
const sessionRouter = Router();
sessionRouter.post('/__test/sesion', (req, res) => {
    setSessionCookie(req, res, createSessionToken({ id: randomUUID(), username: USERNAME }).token);
    res.status(200).json({ ok: true });
});
const usedIdentidades: string[] = [];

const setCookies = (res: request.Response): string[] => {
    const header: unknown = res.headers['set-cookie'];
    return Array.isArray(header) ? header.filter((v): v is string => typeof v === 'string') : [];
};

afterAll(async () => {
    if (usedIdentidades.length > 0) await db.delete(contacts).where(inArray(contacts.identidad, usedIdentidades));
    await closeDb();
});

describe('detrás del proxy (trust proxy = 1)', () => {
    const proxied = (limits?: { registroMax?: number; loginMaxFailed?: number }) =>
        createApp({ trustProxy: 1, limits, extraRouters: [sessionRouter] });

    const loginFallido = (app: ReturnType<typeof createApp>, headers: Record<string, string>) => {
        const req = request(app).post('/api/auth/login');
        for (const [key, value] of Object.entries(headers)) req.set(key, value);
        return req.send({ username: USERNAME, password: WRONG_PASSWORD });
    };

    const sesion = (app: ReturnType<typeof createApp>, headers: Record<string, string>) => {
        const req = request(app).post('/api/__test/sesion');
        for (const [key, value] of Object.entries(headers)) req.set(key, value);
        return req.send();
    };

    it('la cookie de sesión del Admin lleva Secure solo con X-Forwarded-Proto: https', async () => {
        const app = proxied();
        const https = await sesion(app, { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.10' });
        expect(https.status).toBe(200);
        expect(setCookies(https)[0]).toMatch(/;\s*Secure/i);

        const http = await sesion(app, { 'X-Forwarded-Proto': 'http', 'X-Forwarded-For': '203.0.113.10' });
        expect(setCookies(http)[0]).toMatch(/album_admin=/);
        expect(setCookies(http)[0]).not.toMatch(/Secure/i);

        const none = await sesion(app, {});
        expect(setCookies(none)[0]).not.toMatch(/Secure/i);

        // El logout real usa las mismas opciones de cookie.
        const out = await request(app).post('/api/auth/logout').set('X-Forwarded-Proto', 'https');
        expect(setCookies(out)[0]).toMatch(/;\s*Secure/i);
        const outHttp = await request(app).post('/api/auth/logout');
        expect(setCookies(outHttp)[0]).not.toMatch(/Secure/i);
    });

    const registro = (app: ReturnType<typeof createApp>, ip: string) => {
        const digits = `9${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`;
        usedIdentidades.push(`${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`);
        return request(app)
            .post('/api/participantes/registro')
            .set('X-Forwarded-For', ip)
            .send({ name: `Zz Proxy ${randomUUID().slice(0, 4)}`, identidad: digits });
    };

    it('el límite de registros cuenta por la IP de X-Forwarded-For', async () => {
        const app = proxied({ registroMax: 2 });
        expect([(await registro(app, '198.51.100.1')).status, (await registro(app, '198.51.100.1')).status]).toEqual([
            201, 201
        ]);
        const blocked = await registro(app, '198.51.100.1');
        expect(blocked.status).toBe(429);
        // Otra IP tiene su propio cupo.
        expect((await registro(app, '198.51.100.2')).status).toBe(201);
    });

    it('el límite de logins fallidos cuenta por la IP de X-Forwarded-For', async () => {
        const app = proxied({ loginMaxFailed: 2 });
        const ip = { 'X-Forwarded-For': '198.51.100.20' };
        expect((await loginFallido(app, ip)).status).toBe(401);
        expect((await loginFallido(app, ip)).status).toBe(401);
        expect((await loginFallido(app, ip)).status).toBe(429);
        // Otra IP tiene su propio cupo.
        expect((await loginFallido(app, { 'X-Forwarded-For': '198.51.100.21' })).status).toBe(401);
    });

    it('sin trust proxy, X-Forwarded-For se ignora (todos comparten la IP del socket)', async () => {
        const app = createApp({ trustProxy: false, limits: { registroMax: 1 } });
        expect((await registro(app, '198.51.100.30')).status).toBe(201);
        expect((await registro(app, '198.51.100.31')).status).toBe(429);
    });
});

describe('apagado ordenado', () => {
    async function listen(router: Router): Promise<{ server: Server; port: number }> {
        const server = createServer(createApp({ extraRouters: [router] }));
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        return { server, port: (server.address() as AddressInfo).port };
    }

    it('cierra los SSE abiertos: el cliente recibe el fin del stream', async () => {
        const router = Router();
        router.get('/__test/sse', (_req, res) => {
            const stream = openSse(res);
            stream.send('hola', { ok: true });
        });
        const { server, port } = await listen(router);
        const before = openLongResponseCount();
        const controller = new AbortController();
        const res = await fetch(`http://127.0.0.1:${port}/api/__test/sse`, { signal: controller.signal });
        expect(res.status).toBe(200);
        const reader = (res.body as ReadableStream<Uint8Array>).getReader();
        await reader.read();
        expect(openLongResponseCount()).toBe(before + 1);

        const done = gracefulShutdown(server, { closeResources: () => Promise.resolve() });
        let ended = false;
        const until = Date.now() + 3000;
        while (!ended && Date.now() < until) {
            const chunk = await reader.read();
            ended = chunk.done;
        }
        expect(ended).toBe(true);
        expect(await done).toBe(true);
        expect(openLongResponseCount()).toBe(before);
        expect(server.listening).toBe(false);
    });

    it('aborta un ZIP en curso y libera el servidor', async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'album-zip-'));
        try {
            const big = path.join(dir, 'grande.bin');
            await new Promise<void>((resolve, reject) => {
                const out = createWriteStream(big);
                out.on('error', reject).on('finish', resolve);
                out.end(Buffer.alloc(64 * 1024 * 1024, 1));
            });
            const plan: ZipPlan = {
                slug: 'demo',
                csv: 'a\r\n',
                entries: [{ name: '0001.jpg', path: big, present: true, row: [] }]
            };
            const router = Router();
            router.get('/__test/zip', (_req, res) => void streamZip(res, plan));
            const { server, port } = await listen(router);
            const before = openLongResponseCount();

            // Cliente que no lee: la contrapresión mantiene el ZIP abierto.
            const outcome = new Promise<string>((resolve) => {
                const req = httpRequest({ host: '127.0.0.1', port, path: '/api/__test/zip' }, (res) => {
                    res.pause();
                    res.on('aborted', () => resolve('aborted'));
                    res.on('error', () => resolve('error'));
                    res.on('close', () => resolve('closed'));
                    setTimeout(() => res.resume(), 500).unref();
                });
                req.on('error', () => resolve('error'));
                req.end();
            });
            const until = Date.now() + 3000;
            while (openLongResponseCount() <= before && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
            expect(openLongResponseCount()).toBe(before + 1);

            expect(await gracefulShutdown(server, { closeResources: () => Promise.resolve() })).toBe(true);
            expect(['aborted', 'error', 'closed']).toContain(await outcome);
            expect(openLongResponseCount()).toBe(before);
            expect(server.listening).toBe(false);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('cierra los recursos y avisa si fallan', async () => {
        const { server } = await listen(Router());
        let closed = false;
        const ok = await gracefulShutdown(server, {
            closeResources: () => {
                closed = true;
                return Promise.reject(new Error('falla'));
            }
        });
        expect(closed).toBe(true);
        expect(ok).toBe(false);
    });
});
