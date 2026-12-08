import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Router, type Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { requireAdmin, ensureInitialAdmin } from '../src/modules/core/index.js';
import { hashPassword, verifyPassword } from '../src/modules/core/password.js';
import { adminUsers } from '../src/modules/core/schema.js';
import { encodeSession, SESSION_TTL_SECONDS, verifySessionToken } from '../src/modules/core/session.js';
import { authSessionDataSchema, type AuthSessionData } from '../src/modules/core/validators.js';
import { ApiResponse } from '../src/shared/http/api-response.js';
import { send } from '../src/shared/http/send.js';
import { bodyOf } from './helpers.js';

/**
 * Login del Admin (fase 3). Es el único archivo de pruebas que toca `admin_users`,
 * así que no choca con los otros archivos que vitest corre en paralelo.
 * Admin de `.env.test`: admin / clave-de-pruebas.
 */
const USERNAME = 'admin';
const PASSWORD = 'clave-de-pruebas';
const COOKIE = 'album_admin';

/** Ruta protegida que existe solo en esta prueba. */
const protectedRouter = Router();
protectedRouter.get('/__test/protegida', requireAdmin, (req, res) => {
    send(res, new ApiResponse({ statusCode: 200, title: 'Ok', message: 'Pasó.', data: req.admin ?? null }));
});

/** Una app nueva por prueba: cada una tiene su propio contador de intentos de login. */
function newApp(): Express {
    return createApp({ extraRouters: [protectedRouter] });
}

/** El `Set-Cookie` de la sesión (o `undefined` si la respuesta no lo trae). */
function sessionSetCookie(res: Response): string | undefined {
    const header: unknown = res.headers['set-cookie'];
    const cookies = Array.isArray(header) ? header.filter((value): value is string => typeof value === 'string') : [];
    return cookies.find((cookie) => cookie.startsWith(`${COOKIE}=`));
}

/** `album_admin=<valor>`, listo para mandar en el header `Cookie`. */
function cookiePair(res: Response): string {
    const setCookie = sessionSetCookie(res);
    if (setCookie === undefined) throw new Error('La respuesta no trae la cookie de sesión');
    return setCookie.split(';')[0] ?? '';
}

function attributes(setCookie: string): string[] {
    return setCookie
        .split(';')
        .slice(1)
        .map((part) => part.trim());
}

async function login(app: Express, username = USERNAME, password = PASSWORD): Promise<Response> {
    return request(app).post('/api/auth/login').send({ username, password });
}

async function resetAdmins(): Promise<void> {
    await db.delete(adminUsers);
}

async function countRows(): Promise<number> {
    return (await db.select().from(adminUsers)).length;
}

const wrongCredentials = {
    statusCode: 401,
    title: 'Credenciales incorrectas',
    message: 'El usuario o la contraseña no son correctos.',
    success: false,
    data: null
};

const noSession = {
    statusCode: 401,
    title: 'Sesión no iniciada',
    message: 'Iniciá sesión para continuar.',
    success: false,
    data: null
};

const sessionExpired = {
    statusCode: 401,
    title: 'Sesión expirada',
    message: 'Tu sesión terminó. Iniciá sesión nuevamente.',
    success: false,
    data: null
};

afterAll(async () => {
    await closeDb();
});

describe('hash de contraseñas', () => {
    it('usa argon2id y verifica la clave correcta', async () => {
        const hash = await hashPassword('una-clave');

        expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
        expect(await verifyPassword(hash, 'una-clave')).toBe(true);
        expect(await verifyPassword(hash, 'otra-clave')).toBe(false);
    });

    it('un hash mal formado no coincide (no lanza)', async () => {
        expect(await verifyPassword('no-es-un-hash', 'una-clave')).toBe(false);
    });
});

describe('admin inicial', () => {
    beforeEach(resetAdmins);

    it('con la tabla vacía crea el admin de ADMIN_INITIAL_*', async () => {
        expect(await ensureInitialAdmin()).toBe(true);

        const rows = await db.select().from(adminUsers);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.username).toBe(USERNAME);
        expect(rows[0]?.lastLoginAt).toBeNull();
        expect(await verifyPassword(rows[0]?.passwordHash ?? '', PASSWORD)).toBe(true);
    });

    it('con un admin existente no crea otro ni cambia su clave', async () => {
        const passwordHash = await hashPassword('clave-propia');
        await db.insert(adminUsers).values({ username: 'otro', passwordHash });

        expect(await ensureInitialAdmin()).toBe(false);

        const rows = await db.select().from(adminUsers);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.username).toBe('otro');
        expect(rows[0]?.passwordHash).toBe(passwordHash);
    });

    it('llamarlo dos veces (o a la vez) no falla ni duplica', async () => {
        expect(await ensureInitialAdmin()).toBe(true);
        expect(await ensureInitialAdmin()).toBe(false);
        expect(await countRows()).toBe(1);

        await resetAdmins();
        const results = await Promise.all([ensureInitialAdmin(), ensureInitialAdmin()]);
        expect(results.filter(Boolean)).toHaveLength(1);
        expect(await countRows()).toBe(1);
    });
});

describe('con el admin inicial creado', () => {
    beforeAll(async () => {
        await resetAdmins();
        await ensureInitialAdmin();
    });

    describe('POST /api/auth/login', () => {
        it('responde 200 con el admin y el vencimiento, pone la cookie y registra el acceso', async () => {
            const before = Date.now();
            const res = await login(newApp());

            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ statusCode: 200, title: 'Sesión iniciada', success: true });
            const data = authSessionDataSchema.parse(bodyOf(res).data);
            expect(data.admin.username).toBe(USERNAME);

            const expiresAt = new Date(data.expiresAt).getTime();
            expect(expiresAt).toBeGreaterThanOrEqual(before + SESSION_TTL_SECONDS * 1000 - 1000);
            expect(expiresAt).toBeLessThanOrEqual(Date.now() + SESSION_TTL_SECONDS * 1000);

            const setCookie = sessionSetCookie(res);
            expect(setCookie).toBeDefined();
            const attrs = attributes(setCookie ?? '');
            expect(attrs).toContain('HttpOnly');
            expect(attrs).toContain('SameSite=Lax');
            expect(attrs).toContain('Path=/api');
            expect(attrs).toContain('Max-Age=43200');
            expect(attrs).not.toContain('Secure');

            const [row] = await db.select().from(adminUsers).where(eq(adminUsers.id, data.admin.id));
            expect(row?.lastLoginAt).toBeInstanceOf(Date);
            expect(row?.lastLoginAt?.getTime()).toBeGreaterThanOrEqual(before - 1000);
        });

        it('con X-Forwarded-Proto: https y trust proxy, la cookie sale Secure', async () => {
            const app = newApp();
            app.set('trust proxy', 1);

            const res = await request(app)
                .post('/api/auth/login')
                .set('X-Forwarded-Proto', 'https')
                .send({ username: USERNAME, password: PASSWORD });

            expect(res.status).toBe(200);
            expect(attributes(sessionSetCookie(res) ?? '')).toContain('Secure');
        });

        it('un usuario con mayúsculas o espacios entra igual', async () => {
            const res = await login(newApp(), '  ADMIN ');

            expect(res.status).toBe(200);
            expect(bodyOf<AuthSessionData>(res).data.admin.username).toBe(USERNAME);
        });

        it('usuario inexistente y clave incorrecta responden el mismo 401', async () => {
            const app = newApp();
            const unknownUser = await login(app, 'no-existe');
            const wrongPassword = await login(app, USERNAME, 'clave-mala');

            expect(unknownUser.status).toBe(401);
            expect(unknownUser.body).toEqual(wrongCredentials);
            expect(wrongPassword.status).toBe(401);
            expect(wrongPassword.body).toEqual(wrongCredentials);
            expect(sessionSetCookie(unknownUser)).toBeUndefined();
            expect(sessionSetCookie(wrongPassword)).toBeUndefined();
        });

        it('la contraseña no se recorta: con espacios de más es incorrecta', async () => {
            const res = await login(newApp(), USERNAME, ` ${PASSWORD} `);

            expect(res.status).toBe(401);
        });

        it('body inválido: 400 con el path de cada campo', async () => {
            const res = await request(newApp()).post('/api/auth/login').send({ username: '   ', password: '' });

            expect(res.status).toBe(400);
            expect(res.body).toEqual({
                statusCode: 400,
                title: 'Datos inválidos',
                message: 'Revisa los campos marcados.',
                success: false,
                data: [
                    { path: 'username', message: 'Escribí tu usuario' },
                    { path: 'password', message: 'Escribí tu contraseña' }
                ]
            });
        });

        it('campos faltantes o que no son texto: 400 con su path', async () => {
            const res = await request(newApp()).post('/api/auth/login').send({ username: 123 });

            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data.map((issue) => issue.path)).toEqual(['username', 'password']);
        });

        it('sin body: 400 con path ""', async () => {
            const res = await request(newApp()).post('/api/auth/login');

            expect(res.status).toBe(400);
            expect(bodyOf(res).data).toEqual([{ path: '', message: 'Enviá el usuario y la contraseña' }]);
        });
    });

    describe('límite de intentos de login', () => {
        it('el 6.º intento fallido dentro del minuto responde 429', async () => {
            const app = newApp();
            for (let attempt = 1; attempt <= 5; attempt++) {
                expect((await login(app, USERNAME, 'clave-mala')).status).toBe(401);
            }

            const res = await login(app, USERNAME, 'clave-mala');
            expect(res.status).toBe(429);
            expect(res.body).toEqual({
                statusCode: 429,
                title: 'Demasiados intentos',
                message: 'Esperá un minuto y volvé a probar.',
                success: false,
                data: null
            });
            expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);

            // Bloqueado aunque ahora traiga la clave correcta.
            expect((await login(app)).status).toBe(429);
        });

        it('un login correcto no cuenta como intento', async () => {
            const app = newApp();
            for (let attempt = 1; attempt <= 4; attempt++) {
                expect((await login(app, USERNAME, 'clave-mala')).status).toBe(401);
            }
            expect((await login(app)).status).toBe(200);
            expect((await login(app, USERNAME, 'clave-mala')).status).toBe(401);
            expect((await login(app, USERNAME, 'clave-mala')).status).toBe(429);
        });

        it('el contador es por IP (req.ip, con trust proxy sale de X-Forwarded-For)', async () => {
            const app = newApp();
            app.set('trust proxy', 1);
            const fromIp = (ip: string) =>
                request(app)
                    .post('/api/auth/login')
                    .set('X-Forwarded-For', ip)
                    .send({ username: USERNAME, password: 'clave-mala' });

            for (let attempt = 1; attempt <= 5; attempt++) {
                expect((await fromIp('10.0.0.1')).status).toBe(401);
            }
            expect((await fromIp('10.0.0.1')).status).toBe(429);
            expect((await fromIp('10.0.0.2')).status).toBe(401);
        });
    });

    describe('GET /api/auth/me', () => {
        it('con una cookie válida responde 200 con el admin y el mismo vencimiento del login', async () => {
            const app = newApp();
            const loginRes = await login(app);

            const res = await request(app).get('/api/auth/me').set('Cookie', cookiePair(loginRes));

            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ statusCode: 200, title: 'Sesión activa', success: true });
            expect(bodyOf(res).data).toEqual(bodyOf(loginRes).data);
        });

        it('sin cookie responde 401', async () => {
            const res = await request(newApp()).get('/api/auth/me');

            expect(res.status).toBe(401);
            expect(res.body).toEqual(noSession);
        });

        it('con la firma alterada responde 401', async () => {
            const app = newApp();
            const pair = cookiePair(await login(app));
            const tampered = `${pair.slice(0, -2)}${pair.endsWith('AA') ? 'BB' : 'AA'}`;

            const res = await request(app).get('/api/auth/me').set('Cookie', tampered);

            expect(res.status).toBe(401);
            expect(res.body).toEqual(noSession);
        });

        it('con el payload cambiado (otro usuario, misma firma) responde 401', async () => {
            const app = newApp();
            const [payload, signature] = cookiePair(await login(app))
                .slice(COOKIE.length + 1)
                .split('.');
            const decoded = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString('utf8')) as Record<
                string,
                unknown
            >;
            const forged = Buffer.from(JSON.stringify({ ...decoded, exp: Number(decoded.exp) + 86_400 })).toString(
                'base64url'
            );

            const res = await request(app).get('/api/auth/me').set('Cookie', `${COOKIE}=${forged}.${signature}`);

            expect(res.status).toBe(401);
        });

        it('con la sesión vencida responde 401', async () => {
            const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.username, USERNAME));
            const expired = encodeSession({
                sub: admin?.id ?? '',
                username: USERNAME,
                exp: Math.floor(Date.now() / 1000) - 1
            });

            const res = await request(newApp()).get('/api/auth/me').set('Cookie', `${COOKIE}=${expired}`);

            expect(res.status).toBe(401);
            expect(res.body).toEqual(noSession);
        });

        it('con un valor firmado que no es JSON responde 401', async () => {
            const payload = Buffer.from('esto no es json').toString('base64url');
            const signature = createHmac('sha256', process.env.SESSION_SECRET ?? '')
                .update(payload)
                .digest('base64url');

            const res = await request(newApp()).get('/api/auth/me').set('Cookie', `${COOKIE}=${payload}.${signature}`);

            expect(res.status).toBe(401);
        });

        it('si el admin de la cookie ya no existe responde 401', async () => {
            const [deleted] = await db
                .insert(adminUsers)
                .values({ username: 'borrado', passwordHash: await hashPassword('clave-borrada') })
                .returning();
            const app = newApp();
            const pair = cookiePair(await login(app, 'borrado', 'clave-borrada'));
            await db.delete(adminUsers).where(eq(adminUsers.id, deleted?.id ?? ''));

            const res = await request(app).get('/api/auth/me').set('Cookie', pair);

            expect(res.status).toBe(401);
            expect(res.body).toEqual(noSession);
        });
    });

    describe('POST /api/auth/logout', () => {
        it('responde 200, borra la cookie (Max-Age=0) y después me da 401', async () => {
            const agent = request.agent(newApp());
            expect((await agent.post('/api/auth/login').send({ username: USERNAME, password: PASSWORD })).status).toBe(
                200
            );
            expect((await agent.get('/api/auth/me')).status).toBe(200);

            const res = await agent.post('/api/auth/logout');

            expect(res.status).toBe(200);
            expect(res.body).toEqual({
                statusCode: 200,
                title: 'Sesión cerrada',
                message: 'Cerraste sesión.',
                success: true,
                data: null
            });
            const setCookie = sessionSetCookie(res) ?? '';
            expect(setCookie.startsWith(`${COOKIE}=;`)).toBe(true);
            const attrs = attributes(setCookie);
            expect(attrs).toEqual(expect.arrayContaining(['Max-Age=0', 'Path=/api', 'HttpOnly', 'SameSite=Lax']));

            expect((await agent.get('/api/auth/me')).status).toBe(401);
        });

        it('sin sesión también responde 200', async () => {
            const res = await request(newApp()).post('/api/auth/logout');

            expect(res.status).toBe(200);
            expect(sessionSetCookie(res)).toContain('Max-Age=0');
        });
    });

    describe('requireAdmin', () => {
        it('sin sesión responde 401 "Sesión expirada" sin llegar al handler', async () => {
            const res = await request(newApp()).get('/api/__test/protegida');

            expect(res.status).toBe(401);
            expect(res.body).toEqual(sessionExpired);
        });

        it('con una cookie inválida o vencida responde 401', async () => {
            const expired = encodeSession({
                sub: '0b8f6a52-3c1e-4d7a-9f2b-6e5d4c3b2a10',
                username: USERNAME,
                exp: Math.floor(Date.now() / 1000) - 1
            });
            const app = newApp();

            for (const value of ['basura', 'a.b', expired]) {
                const res = await request(app).get('/api/__test/protegida').set('Cookie', `${COOKIE}=${value}`);
                expect(res.status).toBe(401);
                expect(res.body).toEqual(sessionExpired);
            }
        });

        it('con sesión responde 200 y deja req.admin', async () => {
            const app = newApp();
            const loginRes = await login(app);

            const res = await request(app).get('/api/__test/protegida').set('Cookie', cookiePair(loginRes));

            expect(res.status).toBe(200);
            expect(bodyOf(res).data).toEqual(bodyOf<AuthSessionData>(loginRes).data.admin);
        });
    });
});

describe('verifySessionToken', () => {
    const admin = { id: '0b8f6a52-3c1e-4d7a-9f2b-6e5d4c3b2a10', username: 'admin' };
    const exp = Math.floor(Date.now() / 1000) + 60;

    it('devuelve el admin y el vencimiento de un valor bien firmado', () => {
        expect(verifySessionToken(encodeSession({ sub: admin.id, username: admin.username, exp }))).toEqual({
            admin,
            expiresAt: new Date(exp * 1000)
        });
    });

    it.each(['', '.', 'sin-punto', 'a.b.c', 'eyJ9.firma'])('rechaza %j', (token) => {
        expect(verifySessionToken(token)).toBeNull();
    });

    it('rechaza un payload firmado que no tiene la forma esperada', () => {
        expect(verifySessionToken(encodeSession({ sub: 'no-es-uuid', username: 'admin', exp }))).toBeNull();
    });
});
