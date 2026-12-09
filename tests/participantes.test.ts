import { createHash, randomBytes, randomInt } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { Router, type Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { requireParticipant } from '../src/modules/core/index.js';
import { REGISTRO_MAX_ATTEMPTS } from '../src/modules/core/participant-routes.js';
import { contacts, deviceSessions } from '../src/modules/core/schema.js';
import {
    identidadSchema,
    participanteMeDataSchema,
    registroDataSchema,
    type ParticipanteMeData,
    type RegistroData
} from '../src/modules/core/validators.js';
import { ApiResponse } from '../src/shared/http/api-response.js';
import { send } from '../src/shared/http/send.js';
import { bodyOf } from './helpers.js';

/**
 * Registro del invitado (fase 4). Es el único archivo de pruebas que toca `contacts` y `device_sessions`.
 * Cada prueba usa identidades nuevas (al azar) y al final se borran todos los contactos que se crearon.
 */

/** Ruta protegida por `requireParticipant` que existe solo en esta prueba. */
const protectedRouter = Router();
protectedRouter.get('/__test/participante', requireParticipant, (req, res) => {
    send(res, new ApiResponse({ statusCode: 200, title: 'Ok', message: 'Pasó.', data: req.participante ?? null }));
});

/** Una app nueva por prueba: cada una tiene su propio contador de registros. */
function newApp(): Express {
    return createApp({ extraRouters: [protectedRouter] });
}

/** Identidades usadas en este archivo (con guiones), para limpiarlas al final. */
const usedIdentidades = new Set<string>();

/** 13 dígitos al azar, sin guiones. Empieza en 9 para no parecerse a una identidad real de desarrollo. */
function newDigits(): string {
    let digits = '9';
    for (let i = 0; i < 12; i += 1) digits += String(randomInt(10));
    usedIdentidades.add(withDashes(digits));
    return digits;
}

function withDashes(digits: string): string {
    return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
}

async function registrar(app: Express, body: unknown): Promise<Response> {
    return request(app)
        .post('/api/participantes/registro')
        .send(body as object);
}

async function me(app: Express, token?: string): Promise<Response> {
    const req = request(app).get('/api/participantes/me');
    return token === undefined ? req : req.set('X-Device-Token', token);
}

function registroData(res: Response): RegistroData {
    return registroDataSchema.parse(bodyOf(res).data);
}

async function findContact(identidad: string) {
    return db.select().from(contacts).where(eq(contacts.identidad, identidad));
}

const notRegistered = {
    statusCode: 401,
    title: 'Registro no encontrado',
    message: 'Registrate para continuar.',
    success: false,
    data: null
};

afterAll(async () => {
    // Las sesiones se borran en cascada con el contacto.
    await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
    await closeDb();
});

describe('identidadSchema', () => {
    it('normaliza los 13 dígitos con o sin guiones (y con espacios alrededor) a la forma con guiones', () => {
        expect(identidadSchema.parse('0801199704643')).toBe('0801-1997-04643');
        expect(identidadSchema.parse('0801-1997-04643')).toBe('0801-1997-04643');
        expect(identidadSchema.parse(' 0801-1997-04643 ')).toBe('0801-1997-04643');
    });

    it.each([
        '080119970464',
        '08011997046431',
        '0801-1997-0464A',
        'abcd-efgh-ijklm',
        '080-11997-04643',
        '0801 1997 04643',
        ''
    ])('rechaza %j', (value) => {
        expect(identidadSchema.safeParse(value).success).toBe(false);
    });
});

describe('POST /api/participantes/registro', () => {
    it('registro nuevo: 201, contacto con origin registro y status activo, y solo el hash del token en la base', async () => {
        const digits = newDigits();
        const res = await registrar(newApp(), { name: '  María López  ', identidad: digits });

        expect(res.status).toBe(201);
        expect(bodyOf(res)).toMatchObject({
            statusCode: 201,
            title: 'Registro listo',
            message: 'Te registraste correctamente.',
            success: true
        });
        const data = registroData(res);
        expect(data.participante).toMatchObject({ name: 'María López', identidad: withDashes(digits) });
        expect(data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

        const [contact] = await findContact(withDashes(digits));
        expect(contact).toMatchObject({
            id: data.participante.id,
            name: 'María López',
            origin: 'registro',
            status: 'activo',
            deactivationReason: null,
            deactivatedAt: null
        });

        const sessions = await db
            .select()
            .from(deviceSessions)
            .where(eq(deviceSessions.contactId, data.participante.id));
        expect(sessions).toHaveLength(1);
        expect(sessions[0]?.tokenHash).toBe(createHash('sha256').update(data.token).digest('hex'));
        expect(sessions[0]?.tokenHash).not.toBe(data.token);
    });

    it('"0801199704643", "0801-1997-04643" y " 0801-1997-04643 " son el mismo contacto', async () => {
        const app = newApp();
        const digits = newDigits();
        const first = await registrar(app, { name: 'Ana', identidad: digits });
        const second = await registrar(app, { name: 'Ana', identidad: withDashes(digits) });
        const third = await registrar(app, { name: 'Ana', identidad: ` ${withDashes(digits)} ` });

        expect([first.status, second.status, third.status]).toEqual([201, 200, 200]);
        const ids = [first, second, third].map((res) => registroData(res).participante.id);
        expect(new Set(ids).size).toBe(1);
        expect(await findContact(withDashes(digits))).toHaveLength(1);
    });

    it('misma identidad con otro formato y otro nombre: 200, mismo id, nombre original, token nuevo y los dos tokens sirven', async () => {
        const app = newApp();
        const digits = newDigits();
        const first = registroData(await registrar(app, { name: 'Nombre Original', identidad: withDashes(digits) }));

        const res = await registrar(app, { name: 'Otro Nombre', identidad: digits });
        expect(res.status).toBe(200);
        expect(bodyOf(res)).toMatchObject({ title: 'Registro listo', message: 'Recuperamos tu registro.' });
        const second = registroData(res);
        expect(second.participante).toEqual(first.participante);
        expect(second.participante.name).toBe('Nombre Original');
        expect(second.token).not.toBe(first.token);

        for (const token of [first.token, second.token]) {
            const meRes = await me(app, token);
            expect(meRes.status).toBe(200);
            expect(participanteMeDataSchema.parse(bodyOf(meRes).data).participante).toEqual(first.participante);
        }
    });

    it('un contacto desactivado se registra igual', async () => {
        const app = newApp();
        const digits = newDigits();
        const first = registroData(await registrar(app, { name: 'Desactivado', identidad: digits }));
        await db
            .update(contacts)
            .set({
                status: 'desactivado',
                deactivationKind: 'manual',
                deactivationReason: 'desactivado manualmente',
                deactivatedAt: new Date()
            })
            .where(eq(contacts.id, first.participante.id));

        const res = await registrar(app, { name: 'Desactivado', identidad: digits });
        expect(res.status).toBe(200);
        expect(registroData(res).participante.id).toBe(first.participante.id);
    });

    it('dos registros en paralelo con la misma identidad nueva: un solo contacto y ninguno da 500', async () => {
        const app = newApp();
        const digits = newDigits();
        const responses = await Promise.all(
            Array.from({ length: 5 }, (_, i) =>
                registrar(app, { name: `Paralelo ${i}`, identidad: i % 2 === 0 ? digits : withDashes(digits) })
            )
        );

        const statuses = responses.map((res) => res.status);
        expect(statuses.filter((status) => status === 201)).toHaveLength(1);
        expect(statuses.filter((status) => status === 200)).toHaveLength(4);

        const rows = await findContact(withDashes(digits));
        expect(rows).toHaveLength(1);
        const ids = new Set(responses.map((res) => registroData(res).participante.id));
        expect([...ids]).toEqual([rows[0]?.id]);
        const sessions = await db
            .select()
            .from(deviceSessions)
            .where(eq(deviceSessions.contactId, rows[0]?.id ?? ''));
        expect(sessions).toHaveLength(5);
    });

    describe('400 de validación', () => {
        it.each([
            ['12 dígitos', '080119970464'],
            ['14 dígitos', '08011997046431'],
            ['letras', '0801-1997-0464A'],
            ['guiones en otro lugar', '080-11997-04643'],
            ['vacía', ''],
            ['no es texto', 801199704643]
        ])('identidad inválida (%s): path identidad', async (_label, identidad) => {
            const res = await registrar(newApp(), { name: 'María López', identidad });
            expect(res.status).toBe(400);
            expect(bodyOf(res)).toEqual({
                statusCode: 400,
                title: 'Datos inválidos',
                message: 'Revisa los campos marcados.',
                success: false,
                data: [{ path: 'identidad', message: 'Escribí una identidad válida (0000-0000-00000).' }]
            });
        });

        it.each([
            ['vacío', ''],
            ['solo espacios', '   '],
            ['de 1 letra', 'M'],
            ['de más de 100 caracteres', 'a'.repeat(101)]
        ])('nombre %s: path name', async (_label, name) => {
            const res = await registrar(newApp(), { name, identidad: newDigits() });
            expect(res.status).toBe(400);
            expect(bodyOf(res).data).toEqual([{ path: 'name', message: 'Escribí tu nombre.' }]);
        });

        it('los dos campos mal: un elemento por campo', async () => {
            const res = await registrar(newApp(), { name: 'M', identidad: '080119970464' });
            expect(res.status).toBe(400);
            expect(bodyOf(res).data).toEqual([
                { path: 'name', message: 'Escribí tu nombre.' },
                { path: 'identidad', message: 'Escribí una identidad válida (0000-0000-00000).' }
            ]);
        });

        it('sin body: path ""', async () => {
            const res = await request(newApp()).post('/api/participantes/registro');
            expect(res.status).toBe(400);
            expect(bodyOf(res).data).toEqual([{ path: '', message: 'Enviá tu nombre y tu identidad.' }]);
        });

        it('no crea el contacto', async () => {
            const digits = newDigits();
            await registrar(newApp(), { name: 'M', identidad: digits });
            expect(await findContact(withDashes(digits))).toHaveLength(0);
        });
    });

    it(`el registro ${REGISTRO_MAX_ATTEMPTS + 1}.º del minuto responde 429 (cuentan todos los intentos)`, async () => {
        const app = newApp();
        // Mitad exitosos, mitad fallidos: todos cuentan.
        for (let i = 0; i < REGISTRO_MAX_ATTEMPTS; i += 1) {
            const body = i % 2 === 0 ? { name: 'Límite', identidad: newDigits() } : { name: 'L', identidad: 'x' };
            const res = await registrar(app, body);
            expect(res.status).toBe(i % 2 === 0 ? 201 : 400);
        }

        const digits = newDigits();
        const res = await registrar(app, { name: 'Límite', identidad: digits });
        expect(res.status).toBe(429);
        expect(bodyOf(res)).toEqual({
            statusCode: 429,
            title: 'Demasiados intentos',
            message: 'Esperá un minuto y volvé a probar.',
            success: false,
            data: null
        });
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        expect(await findContact(withDashes(digits))).toHaveLength(0);

        // Otra app (contador nuevo) no está limitada.
        expect((await registrar(newApp(), { name: 'Límite', identidad: digits })).status).toBe(201);
    });
});

describe('GET /api/participantes/me', () => {
    it('con token válido: 200 con el participante y actualiza last_seen_at', async () => {
        const app = newApp();
        const { participante, token } = registroData(await registrar(app, { name: 'Me', identidad: newDigits() }));
        const old = new Date('2020-01-01T00:00:00.000Z');
        await db.update(deviceSessions).set({ lastSeenAt: old }).where(eq(deviceSessions.contactId, participante.id));

        const res = await me(app, token);
        expect(res.status).toBe(200);
        expect(bodyOf<ParticipanteMeData>(res)).toEqual({
            statusCode: 200,
            title: 'Registro activo',
            message: 'Este teléfono está registrado.',
            success: true,
            data: { participante }
        });

        const [session] = await db.select().from(deviceSessions).where(eq(deviceSessions.contactId, participante.id));
        expect(session?.lastSeenAt.getTime()).toBeGreaterThan(old.getTime());
    });

    it('sin header: 401', async () => {
        const res = await me(newApp());
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });

    it.each([
        ['inventado con forma de token', randomBytes(32).toString('base64url')],
        ['inventado cualquiera', 'inventado'],
        ['vacío', '']
    ])('con token %s: 401', async (_label, token) => {
        const res = await me(newApp(), token);
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });

    it('con el contacto borrado: 401 (sus sesiones se borran en cascada)', async () => {
        const app = newApp();
        const { participante, token } = registroData(await registrar(app, { name: 'Borrado', identidad: newDigits() }));
        expect((await me(app, token)).status).toBe(200);

        await db.delete(contacts).where(eq(contacts.id, participante.id));
        expect(
            await db.select().from(deviceSessions).where(eq(deviceSessions.contactId, participante.id))
        ).toHaveLength(0);

        const res = await me(app, token);
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });
});

describe('requireParticipant', () => {
    it('sin token: 401 sin llegar al handler', async () => {
        const res = await request(newApp()).get('/api/__test/participante');
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });

    it('con token inventado: 401', async () => {
        const res = await request(newApp())
            .get('/api/__test/participante')
            .set('X-Device-Token', randomBytes(32).toString('base64url'));
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });

    it('con token: 200 y deja req.participante', async () => {
        const app = newApp();
        const { participante, token } = registroData(
            await registrar(app, { name: 'Protegido', identidad: newDigits() })
        );

        const res = await request(app).get('/api/__test/participante').set('X-Device-Token', token);
        expect(res.status).toBe(200);
        expect(bodyOf(res).data).toEqual(participante);
    });
});
