import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { inArray, sql } from 'drizzle-orm';
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { createImportManager, finMessage, type ImportEvent } from '../src/modules/core/contact-import.js';
import { contacts } from '../src/modules/core/schema.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type {
    ContactoData,
    ImportacionData,
    ImportacionIniciadaData,
    ListarContactosData
} from '../src/modules/core/validators.js';
import { bodyOf } from './helpers.js';

/**
 * Contactos del Admin (fase 5). Comparte la tabla `contacts` con las pruebas del registro (que corren en paralelo):
 * por eso los contactos de acá llevan un prefijo único en el nombre, las búsquedas lo usan, y el resumen
 * (que cuenta toda la lista) se prueba con comparaciones que no se rompen si otro archivo inserta a la vez.
 */

const RUN = randomUUID().slice(0, 8).replace(/\d/g, 'q');
const PREFIX = `Zz${RUN}`;
const usedIdentidades = new Set<string>();
const tempTables: string[] = [];

function withDashes(digits: string): string {
    return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
}

/** Identidad nueva al azar: `[sinGuiones, conGuiones]`. Empieza en 9. */
function newIdentidad(): [string, string] {
    let digits = '9';
    for (let i = 0; i < 12; i += 1) digits += String(randomInt(10));
    usedIdentidades.add(withDashes(digits));
    return [digits, withDashes(digits)];
}

/** La sesión del Admin es una cookie firmada: no hace falta que exista en `admin_users`. */
const adminCookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: randomUUID(), username: 'admin' }).token}`;

function newApp(importOptions?: { batchSize?: number }): Express {
    return createApp(importOptions === undefined ? {} : { importOptions });
}

function api(app: Express) {
    return {
        get: (url: string) => request(app).get(url).set('Cookie', adminCookie),
        post: (url: string, body?: object) => {
            const req = request(app).post(url).set('Cookie', adminCookie);
            return body === undefined ? req : req.send(body);
        },
        patch: (url: string, body?: object) =>
            request(app)
                .patch(url)
                .set('Cookie', adminCookie)
                .send(body ?? {}),
        del: (url: string) => request(app).delete(url).set('Cookie', adminCookie)
    };
}

async function createContact(
    app: Express,
    name: string,
    digits = newIdentidad()[0]
): Promise<ContactoData['contacto']> {
    const res = await api(app).post('/api/contactos', { name, identidad: digits });
    expect(res.status).toBe(201);
    return bodyOf<ContactoData>(res).data.contacto;
}

afterAll(async () => {
    // Primero las tablas temporales (referencian contactos con RESTRICT) y después los contactos.
    for (const table of tempTables) await db.execute(sql.raw(`drop table if exists ${table}`));
    if (usedIdentidades.size > 0) {
        await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
    }
    await closeDb();
});

describe('sin sesión', () => {
    const app = newApp();
    const id = randomUUID();
    const routes: ['get' | 'post' | 'patch' | 'delete', string][] = [
        ['get', '/api/contactos'],
        ['post', '/api/contactos'],
        ['patch', `/api/contactos/${id}`],
        ['post', `/api/contactos/${id}/desactivar`],
        ['post', `/api/contactos/${id}/reactivar`],
        ['delete', `/api/contactos/${id}`],
        ['post', '/api/contactos/importaciones'],
        ['get', `/api/contactos/importaciones/${id}`],
        ['get', `/api/contactos/importaciones/${id}/eventos`]
    ];

    it.each(routes)('%s %s responde 401', async (method, url) => {
        const res = await request(app)[method](url);
        expect(res.status).toBe(401);
        expect(bodyOf(res).title).toBe('Sesión expirada');
    });
});

describe('GET /api/contactos', () => {
    it('pagina, ordena sin tildes y de forma estable, y calcula totalPaginas', async () => {
        const app = newApp();
        for (const name of ['Beto', 'Álvaro', 'alberto', 'Carla', 'Álvaro']) {
            await createContact(app, `${PREFIX} ${name}`); // dos "Álvaro": desempata el id
        }

        const page = async (pagina: number) =>
            bodyOf<ListarContactosData>(
                await api(app).get(`/api/contactos?buscar=${PREFIX}&pagina=${pagina}&porPagina=2`)
            ).data;
        const p1 = await page(1);
        const p2 = await page(2);
        const p3 = await page(3);
        const p4 = await page(4);

        expect(p1.paginacion).toEqual({ pagina: 1, porPagina: 2, total: 5, totalPaginas: 3 });
        const order = [...p1.contactos, ...p2.contactos, ...p3.contactos].map((c) => c.name.replace(`${PREFIX} `, ''));
        expect(order).toEqual(['alberto', 'Álvaro', 'Álvaro', 'Beto', 'Carla']);
        const alvaros = [...p1.contactos, ...p2.contactos].filter((c) => c.name.endsWith('Álvaro')).map((c) => c.id);
        expect(alvaros).toEqual([...alvaros].sort());
        expect(p3.contactos).toHaveLength(1);
        expect(p4.contactos).toEqual([]);
        expect(p4.paginacion.totalPaginas).toBe(3);
    });

    it('serializa el contacto con todos los campos', async () => {
        const app = newApp();
        const contacto = await createContact(app, `${PREFIX} Forma`);
        expect(Object.keys(contacto).sort()).toEqual(
            [
                'createdAt',
                'deactivatedAt',
                'deactivationKind',
                'deactivationReason',
                'id',
                'identidad',
                'name',
                'origin',
                'status'
            ].sort()
        );
        expect(contacto).toMatchObject({
            origin: 'manual',
            status: 'activo',
            deactivationKind: null,
            deactivatedAt: null
        });
        expect(new Date(contacto.createdAt).toISOString()).toBe(contacto.createdAt);
    });

    it('filtra por estado', async () => {
        const app = newApp();
        const a = await createContact(app, `${PREFIX} Estado A`);
        const b = await createContact(app, `${PREFIX} Estado B`);
        await api(app).post(`/api/contactos/${b.id}/desactivar`);

        const list = async (estado: string) =>
            bodyOf<ListarContactosData>(
                await api(app).get(`/api/contactos?buscar=${encodeURIComponent(`${PREFIX} Estado`)}&estado=${estado}`)
            ).data.contactos;
        expect((await list('todos')).map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
        expect((await list('activos')).map((c) => c.id)).toEqual([a.id]);
        expect((await list('desactivados')).map((c) => c.id)).toEqual([b.id]);
    });

    it('busca por nombre sin mayúsculas ni tildes', async () => {
        const app = newApp();
        const c = await createContact(app, `${PREFIX} José Ñandú`);
        for (const q of [`${PREFIX} jose`, `${PREFIX} JOSÉ`, `${PREFIX} jose nandu`, `${PREFIX} JOSÉ ÑANDÚ`]) {
            const res = await api(app).get(`/api/contactos?buscar=${encodeURIComponent(q)}`);
            expect(
                bodyOf<ListarContactosData>(res).data.contactos.map((x) => x.id),
                q
            ).toEqual([c.id]);
        }
    });

    it('busca por identidad parcial sin guiones y con guiones', async () => {
        const app = newApp();
        const [digits, dashed] = newIdentidad();
        const c = await createContact(app, `${PREFIX} Ident`, digits);
        const ids = async (q: string) =>
            bodyOf<ListarContactosData>(await api(app).get(`/api/contactos?buscar=${q}`)).data.contactos.map(
                (x) => x.id
            );
        expect(await ids(digits.slice(0, 7))).toContain(c.id);
        expect(await ids(digits.slice(3, 11))).toContain(c.id);
        expect(await ids(dashed)).toContain(c.id);
    });

    it('un % o _ en buscar se toma literal', async () => {
        const app = newApp();
        await createContact(app, `${PREFIX} Porcentaje`);
        for (const q of [`${PREFIX}%`, `${PREFIX}_`, '%%%', '\\']) {
            const res = await api(app).get(`/api/contactos?buscar=${encodeURIComponent(q)}`);
            expect(res.status, q).toBe(200);
            expect(
                bodyOf<ListarContactosData>(res).data.contactos.filter((c) => c.name.startsWith(PREFIX)),
                q
            ).toEqual([]);
        }
    });

    it('el resumen es de toda la lista y cuenta los desactivados por premio', async () => {
        const app = newApp();
        const before = bodyOf<ListarContactosData>(await api(app).get('/api/contactos?porPagina=1')).data.resumen;
        await createContact(app, `${PREFIX} Resumen activo`);
        const [, premioIdentidad] = newIdentidad();
        await db.insert(contacts).values({
            name: `${PREFIX} Resumen premio`,
            identidad: premioIdentidad,
            origin: 'manual',
            status: 'desactivado',
            deactivationKind: 'premio',
            deactivationReason: 'Ganó "TV" en la rifa de prueba',
            deactivatedAt: new Date()
        });

        const filtered = bodyOf<ListarContactosData>(
            await api(app).get(
                `/api/contactos?buscar=${encodeURIComponent(`${PREFIX} Resumen premio`)}&estado=desactivados`
            )
        ).data;
        expect(filtered.paginacion.total).toBe(1);
        expect(filtered.contactos[0]).toMatchObject({ deactivationKind: 'premio', status: 'desactivado' });
        expect(filtered.resumen.total).toBeGreaterThanOrEqual(before.total + 2);
        expect(filtered.resumen.desactivadosPorPremio).toBeGreaterThanOrEqual(1);
        expect(filtered.resumen.total).toBe(filtered.resumen.activos + filtered.resumen.desactivados);
        expect(filtered.resumen.desactivadosPorPremio).toBeLessThanOrEqual(filtered.resumen.desactivados);
    });

    it('400 con parámetros inválidos', async () => {
        const app = newApp();
        for (const q of [
            'estado=otro',
            'pagina=0',
            'porPagina=101',
            'porPagina=0',
            'pagina=abc',
            `buscar=${'a'.repeat(101)}`
        ]) {
            const res = await api(app).get(`/api/contactos?${q}`);
            expect(res.status, q).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe(q.split('=')[0]);
        }
    });
});

describe('POST /api/contactos', () => {
    it('crea con origin manual y normaliza la identidad', async () => {
        const app = newApp();
        const [digits, dashed] = newIdentidad();
        const res = await api(app).post('/api/contactos', { name: `  ${PREFIX} Alta  `, identidad: ` ${digits} ` });
        expect(res.status).toBe(201);
        expect(bodyOf<ContactoData>(res)).toMatchObject({
            title: 'Contacto agregado',
            data: { contacto: { name: `${PREFIX} Alta`, identidad: dashed, origin: 'manual', status: 'activo' } }
        });
    });

    it('409 con path si la identidad ya existe (en otro formato)', async () => {
        const app = newApp();
        const [digits, dashed] = newIdentidad();
        await createContact(app, `${PREFIX} Original`, digits);
        const res = await api(app).post('/api/contactos', { name: `${PREFIX} Copia`, identidad: dashed });
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'Identidad repetida',
            message: `Ya hay un contacto con esa identidad: ${PREFIX} Original.`,
            data: { path: ['identidad'] }
        });
    });

    it('altas simultáneas con la misma identidad: una 201 y el resto 409 (nunca 500)', async () => {
        const app = newApp();
        const [digits] = newIdentidad();
        const results = await Promise.all(
            [1, 2, 3].map((n) => api(app).post('/api/contactos', { name: `${PREFIX} Carrera ${n}`, identidad: digits }))
        );
        expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    });

    it('400 con datos inválidos', async () => {
        const app = newApp();
        const res = await api(app).post('/api/contactos', { name: 'A', identidad: '123' });
        expect(res.status).toBe(400);
        expect(
            bodyOf<{ path: string }[]>(res)
                .data.map((e) => e.path)
                .sort()
        ).toEqual(['identidad', 'name']);
        const empty = await request(app).post('/api/contactos').set('Cookie', adminCookie);
        expect(empty.status).toBe(400);
    });
});

describe('PATCH /api/contactos/:id', () => {
    it('edita nombre e identidad', async () => {
        const app = newApp();
        const c = await createContact(app, `${PREFIX} Editar`);
        const [newDigits, newDashed] = newIdentidad();

        const r1 = await api(app).patch(`/api/contactos/${c.id}`, { name: `${PREFIX} Editado` });
        expect(r1.status).toBe(200);
        expect(bodyOf<ContactoData>(r1).data.contacto).toMatchObject({
            name: `${PREFIX} Editado`,
            identidad: c.identidad
        });

        const r2 = await api(app).patch(`/api/contactos/${c.id}`, { identidad: newDigits });
        expect(bodyOf<ContactoData>(r2).data.contacto).toMatchObject({
            name: `${PREFIX} Editado`,
            identidad: newDashed
        });

        // La propia identidad no es un conflicto.
        const r3 = await api(app).patch(`/api/contactos/${c.id}`, { identidad: newDashed });
        expect(r3.status).toBe(200);
    });

    it('409 con la identidad de otro contacto', async () => {
        const app = newApp();
        const a = await createContact(app, `${PREFIX} Uno`);
        const b = await createContact(app, `${PREFIX} Dos`);
        const res = await api(app).patch(`/api/contactos/${b.id}`, { identidad: a.identidad });
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'Identidad repetida',
            message: `Ya hay un contacto con esa identidad: ${PREFIX} Uno.`,
            data: { path: ['identidad'] }
        });
    });

    it('404 si no existe, 400 con body vacío o id inválido', async () => {
        const app = newApp();
        const missing = await api(app).patch(`/api/contactos/${randomUUID()}`, { name: 'Nombre válido' });
        expect(missing.status).toBe(404);
        expect(bodyOf(missing)).toMatchObject({
            title: 'Contacto no encontrado',
            message: 'Puede que lo hayan eliminado. Actualizá la lista.'
        });
        const c = await createContact(app, `${PREFIX} Vacio`);
        expect((await api(app).patch(`/api/contactos/${c.id}`, {})).status).toBe(400);
        expect((await api(app).patch('/api/contactos/no-es-uuid', { name: 'Nombre válido' })).status).toBe(400);
    });
});

describe('desactivar y reactivar', () => {
    it('desactiva con motivo y fecha, y no permite desactivar dos veces', async () => {
        const app = newApp();
        const c = await createContact(app, `${PREFIX} Desactivar`);
        const res = await api(app).post(`/api/contactos/${c.id}/desactivar`);
        expect(res.status).toBe(200);
        const contacto = bodyOf<ContactoData>(res).data.contacto;
        expect(contacto).toMatchObject({
            status: 'desactivado',
            deactivationKind: 'manual',
            deactivationReason: 'Desactivado manualmente'
        });
        expect(contacto.deactivatedAt).not.toBeNull();

        const again = await api(app).post(`/api/contactos/${c.id}/desactivar`);
        expect(again.status).toBe(409);
        expect(bodyOf(again).title).toBe('Ya está desactivado');
        expect((await api(app).post(`/api/contactos/${randomUUID()}/desactivar`)).status).toBe(404);
    });

    it('reactiva (sin confirmar si fue manual) y deja los tres campos en null', async () => {
        const app = newApp();
        const c = await createContact(app, `${PREFIX} Reactivar`);
        await api(app).post(`/api/contactos/${c.id}/desactivar`);
        const res = await api(app).post(`/api/contactos/${c.id}/reactivar`);
        expect(res.status).toBe(200);
        expect(bodyOf<ContactoData>(res).data.contacto).toMatchObject({
            status: 'activo',
            deactivationKind: null,
            deactivationReason: null,
            deactivatedAt: null
        });
        const again = await api(app).post(`/api/contactos/${c.id}/reactivar`);
        expect(again.status).toBe(409);
        expect(bodyOf(again).title).toBe('Ya está activo');
        expect((await api(app).post(`/api/contactos/${randomUUID()}/reactivar`)).status).toBe(404);
    });

    it('un contacto de premio pide confirmación y con confirmar: true se reactiva', async () => {
        const app = newApp();
        const [, identidad] = newIdentidad();
        const [premio] = await db
            .insert(contacts)
            .values({
                name: `${PREFIX} Ganador`,
                identidad,
                origin: 'registro',
                status: 'desactivado',
                deactivationKind: 'premio',
                deactivationReason: 'Ganó "TV" en la rifa X',
                deactivatedAt: new Date()
            })
            .returning();
        const id = premio!.id;

        const no = await api(app).post(`/api/contactos/${id}/reactivar`);
        expect(no.status).toBe(409);
        expect(bodyOf(no)).toMatchObject({
            title: 'Confirmación necesaria',
            message: `${PREFIX} Ganador ganó un premio. Si lo reactivás, vuelve a entrar en los sorteos.`,
            data: { requiereConfirmacion: true, motivo: 'Ganó "TV" en la rifa X' }
        });
        const no2 = await api(app).post(`/api/contactos/${id}/reactivar`, { confirmar: false });
        expect(no2.status).toBe(409);
        // Tampoco se puede pisar el motivo del premio desactivando a mano.
        expect((await api(app).post(`/api/contactos/${id}/desactivar`)).status).toBe(409);

        const yes = await api(app).post(`/api/contactos/${id}/reactivar`, { confirmar: true });
        expect(yes.status).toBe(200);
        expect(bodyOf<ContactoData>(yes).data.contacto).toMatchObject({
            status: 'activo',
            deactivationKind: null,
            deactivationReason: null,
            deactivatedAt: null
        });
    });

    it('400 si confirmar no es booleano', async () => {
        const app = newApp();
        const c = await createContact(app, `${PREFIX} Confirmar`);
        const res = await api(app).post(`/api/contactos/${c.id}/reactivar`, { confirmar: 'si' });
        expect(res.status).toBe(400);
    });

    it('la base rechaza un activo con datos de desactivación', async () => {
        const [, identidad] = newIdentidad();
        await expect(
            db
                .insert(contacts)
                .values({ name: `${PREFIX} Check`, identidad, origin: 'manual', deactivationReason: 'x' })
        ).rejects.toThrow();
    });
});

describe('DELETE /api/contactos/:id', () => {
    it('elimina el contacto y sus sesiones de dispositivo', async () => {
        const app = newApp();
        const [digits, dashed] = newIdentidad();
        const reg = await request(app)
            .post('/api/participantes/registro')
            .send({ name: `${PREFIX} Borrar`, identidad: digits });
        const { token, participante } = bodyOf<{ token: string; participante: { id: string } }>(reg).data;
        expect((await request(app).get('/api/participantes/me').set('X-Device-Token', token)).status).toBe(200);

        const res = await api(app).del(`/api/contactos/${participante.id}`);
        expect(res.status).toBe(200);
        expect(bodyOf(res)).toMatchObject({ title: 'Contacto eliminado', data: null });
        expect((await request(app).get('/api/participantes/me').set('X-Device-Token', token)).status).toBe(401);
        const list = bodyOf<ListarContactosData>(await api(app).get(`/api/contactos?buscar=${dashed}`)).data;
        expect(list.contactos).toEqual([]);
        expect((await api(app).del(`/api/contactos/${participante.id}`)).status).toBe(404);
    });

    it('409 si otra tabla lo referencia con ON DELETE RESTRICT', async () => {
        const app = newApp();
        const table = `test_contact_refs_${RUN}`;
        tempTables.push(table);
        await db.execute(
            sql.raw(
                `create table ${table} (id serial primary key, contact_id uuid not null references contacts(id) on delete restrict)`
            )
        );
        const c = await createContact(app, `${PREFIX} Con premio`);
        await db.execute(sql.raw(`insert into ${table} (contact_id) values ('${c.id}')`));

        const res = await api(app).del(`/api/contactos/${c.id}`);
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'No se puede eliminar',
            message: 'Este contacto tiene un premio asignado. Desactivalo en su lugar.'
        });
        const still = await api(app).get(`/api/contactos?buscar=${c.identidad}`);
        expect(bodyOf<ListarContactosData>(still).data.contactos).toHaveLength(1);
    });
});

/* ------------------------------------------ Importación ------------------------------------------ */

type Fila = { fila: number; name: unknown; identidad: unknown };

async function waitForDone(app: Express, id: string): Promise<Response> {
    for (let i = 0; i < 800; i += 1) {
        const res = await api(app).get(`/api/contactos/importaciones/${id}`);
        if (bodyOf<ImportacionData>(res).data.importacion.estado !== 'procesando') return res;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('La importación no terminó');
}

async function startImport(app: Express, filas: Fila[], nombreArchivo = 'prueba.csv'): Promise<string> {
    const res = await api(app).post('/api/contactos/importaciones', { nombreArchivo, filas });
    expect(res.status).toBe(202);
    return bodyOf<ImportacionIniciadaData>(res).data.importacion.id;
}

type RawEvent = { event: string; id: string; body: ReturnType<typeof bodyOf> };

/** Lee un stream SSE completo por HTTP real (termina cuando el servidor lo cierra). */
async function readStream(
    app: Express,
    path: string
): Promise<{ status: number; headers: Headers; events: RawEvent[]; raw: string }> {
    const server = app.listen(0);
    try {
        const { port } = server.address() as AddressInfo;
        const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { Cookie: adminCookie } });
        const raw = await res.text();
        const events: RawEvent[] = [];
        for (const block of raw.split('\n\n')) {
            const lines = block.split('\n');
            const event = lines.find((l) => l.startsWith('event: '))?.slice(7);
            const id = lines.find((l) => l.startsWith('id: '))?.slice(4);
            const data = lines.find((l) => l.startsWith('data: '))?.slice(6);
            if (event !== undefined && id !== undefined && data !== undefined) {
                events.push({ event, id, body: JSON.parse(data) as ReturnType<typeof bodyOf> });
            }
        }
        return { status: res.status, headers: res.headers, events, raw };
    } finally {
        server.close();
    }
}

describe('importación: proceso por lotes', () => {
    it('manda un progreso por lote y un fin con los conteos exactos', async () => {
        const manager = createImportManager({ batchSize: 2 });
        const [d1] = newIdentidad();
        const [d2] = newIdentidad();
        const [d3] = newIdentidad();
        const events: ImportEvent[] = [];
        const started = manager.start({
            nombreArchivo: 'a.xlsx',
            filas: [
                { fila: 2, name: `${PREFIX} M1`, identidad: d1 },
                { fila: 3, name: `${PREFIX} M2`, identidad: d2 },
                { fila: 4, name: `${PREFIX} M3`, identidad: d3 },
                { fila: 5, name: `${PREFIX} M4`, identidad: '123' },
                { fila: 6, name: `${PREFIX} Repe`, identidad: d1 }
            ]
        });
        manager.subscribe(started.id, (event) => events.push(event));
        while (!events.some((e) => e.event === 'fin')) await new Promise((r) => setTimeout(r, 10));

        const progresos = events.filter((e) => e.event === 'progreso');
        expect(progresos.map((e) => e.importacion.procesadas)).toEqual([0, 2, 4, 5]); // el primero: estado al conectarse
        const fin = events.at(-1);
        expect(fin?.event).toBe('fin');
        expect(fin?.importacion).toMatchObject({
            estado: 'terminada',
            total: 5,
            procesadas: 5,
            creadas: 3,
            yaExistian: 0,
            invalidas: 1,
            repetidas: 1,
            avisosOmitidos: 0
        });
        expect(fin?.event === 'fin' ? fin.avisos : []).toEqual([
            { fila: 5, identidad: '123', motivo: 'Identidad inválida' },
            { fila: 6, identidad: withDashes(d1), motivo: 'Repetida en la fila 2' }
        ]);
        // Conectarse después de terminar: fin directo.
        const late: ImportEvent[] = [];
        manager.subscribe(started.id, (e) => late.push(e));
        expect(late.map((e) => e.event)).toEqual(['fin']);
    });

    it('si falla a mitad de camino emite fallo y conserva lo creado', async () => {
        const manager = createImportManager({ batchSize: 1 });
        const events: ImportEvent[] = [];
        // Un getter que lanza simula un fallo inesperado en el segundo lote.
        const filas = [
            { fila: 2, name: `${PREFIX} Fallo1`, identidad: newIdentidad()[0] },
            {
                fila: 3,
                get name(): string {
                    throw new Error('boom');
                },
                identidad: newIdentidad()[0]
            }
        ];
        const started = manager.start({ nombreArchivo: 'f.csv', filas });
        manager.subscribe(started.id, (e) => events.push(e));
        while (!events.some((e) => e.event === 'fallo')) await new Promise((r) => setTimeout(r, 10));
        expect(events.at(-1)?.importacion).toMatchObject({ estado: 'fallida', creadas: 1, procesadas: 1 });
        expect(manager.get(started.id)?.importacion.estado).toBe('fallida');
    });

    it('arma el mensaje de fin en singular/plural y sin partes en cero', () => {
        const m = (creadas: number, yaExistian: number, invalidas: number, repetidas: number) =>
            finMessage({ creadas, yaExistian, invalidas, repetidas });
        expect(m(11500, 480, 12, 8)).toBe('Se agregaron 11500 contactos. 480 ya existían y 20 filas se saltearon.');
        expect(m(1, 1, 1, 0)).toBe('Se agregó 1 contacto. 1 ya existía y 1 fila se salteó.');
        expect(m(30, 5, 0, 0)).toBe('Se agregaron 30 contactos. 5 ya existían.');
        expect(m(30, 0, 0, 2)).toBe('Se agregaron 30 contactos. 2 filas se saltearon.');
        expect(m(30, 0, 0, 0)).toBe('Se agregaron 30 contactos.');
        expect(m(0, 480, 0, 0)).toBe('No se agregó ningún contacto. 480 ya existían.');
        expect(m(0, 0, 0, 0)).toBe('No se agregó ningún contacto.');
    });
});

describe('importación: HTTP', () => {
    it('202, el stream termina con fin y el existente no se toca', async () => {
        const app = newApp({ batchSize: 2 });
        const [exDigits, exDashed] = newIdentidad();
        const existing = await createContact(app, `${PREFIX} Existente`, exDigits);
        await api(app).post(`/api/contactos/${existing.id}/desactivar`);

        const [n1] = newIdentidad();
        const [n2] = newIdentidad();
        const [n3] = newIdentidad();
        const id = await startImport(app, [
            { fila: 2, name: `${PREFIX} N1`, identidad: n1 },
            { fila: 3, name: `${PREFIX} Otro nombre`, identidad: exDashed },
            { fila: 4, name: `${PREFIX} N2`, identidad: n2 },
            { fila: 5, name: 'X', identidad: n3 },
            { fila: 6, name: null, identidad: 'abc' },
            { fila: 7, name: `${PREFIX} N1 repetido`, identidad: withDashes(n1) }
        ]);
        const stream = await readStream(app, `/api/contactos/importaciones/${id}/eventos`);

        expect(stream.status).toBe(200);
        expect(stream.headers.get('content-type')).toBe('text/event-stream');
        expect(stream.headers.get('x-accel-buffering')).toBe('no');
        expect(stream.headers.get('cache-control')).toBe('no-cache, no-transform');
        expect(stream.events.map((e) => e.id)).toEqual(stream.events.map((_, i) => String(i + 1)));
        const last = stream.events.at(-1)!;
        expect(last.event).toBe('fin');
        expect(stream.events.filter((e) => e.event !== 'progreso' && e.event !== 'fin')).toEqual([]);
        expect(last.body).toMatchObject({
            statusCode: 200,
            title: 'Importación terminada',
            message: 'Se agregaron 2 contactos. 1 ya existía y 3 filas se saltearon.',
            success: true,
            data: {
                importacion: {
                    id,
                    nombreArchivo: 'prueba.csv',
                    estado: 'terminada',
                    total: 6,
                    procesadas: 6,
                    creadas: 2,
                    yaExistian: 1,
                    invalidas: 2,
                    repetidas: 1,
                    avisosOmitidos: 0
                }
            },
            warnings: [
                { fila: 5, identidad: n3, motivo: 'Nombre vacío o muy corto' },
                { fila: 6, identidad: 'abc', motivo: 'Identidad inválida' },
                { fila: 7, identidad: withDashes(n1), motivo: 'Repetida en la fila 2' }
            ]
        });
        for (const e of stream.events.filter((x) => x.event === 'progreso')) {
            expect(e.body.title).toBe('Importando contactos');
        }

        // El contacto existente conserva nombre y estado; los nuevos tienen origin importacion.
        const list = bodyOf<ListarContactosData>(
            await api(app).get(`/api/contactos?buscar=${PREFIX}&porPagina=100`)
        ).data;
        const ex = list.contactos.find((c) => c.id === existing.id)!;
        expect(ex).toMatchObject({ name: `${PREFIX} Existente`, status: 'desactivado', origin: 'manual' });
        const imported = list.contactos.filter((c) => c.origin === 'importacion' && / N[12]$/.test(c.name));
        expect(imported.map((c) => c.identidad).sort()).toEqual([withDashes(n1), withDashes(n2)].sort());

        // Conectarse al terminar: fin directo y cierre.
        const late = await readStream(app, `/api/contactos/importaciones/${id}/eventos`);
        expect(late.events.map((e) => e.event)).toEqual(['fin']);
        // GET normal con el mismo estado.
        const get = await api(app).get(`/api/contactos/importaciones/${id}`);
        expect(get.status).toBe(200);
        expect(bodyOf<ImportacionData>(get).data.importacion).toMatchObject({ estado: 'terminada', creadas: 2 });
        expect(bodyOf(get).warnings).toHaveLength(3);
    });

    it('stream: formato crudo de un evento', async () => {
        const app = newApp();
        const id = await startImport(app, [{ fila: 2, name: `${PREFIX} Crudo`, identidad: newIdentidad()[0] }]);
        await waitForDone(app, id);
        const stream = await readStream(app, `/api/contactos/importaciones/${id}/eventos`);
        expect(stream.raw).toMatch(/^event: fin\nid: 1\ndata: \{.*\}\n\n$/);
    });

    it('más de 1.000 filas inválidas: 1.000 avisos y avisosOmitidos', async () => {
        const app = newApp();
        const filas: Fila[] = Array.from({ length: 1500 }, (_, i) => ({
            fila: i + 2,
            name: 'Nombre válido',
            identidad: 'mal'
        }));
        const id = await startImport(app, filas);
        const res = await waitForDone(app, id);
        expect(bodyOf(res).warnings).toHaveLength(1000);
        expect(bodyOf<ImportacionData>(res).data.importacion).toMatchObject({
            invalidas: 1500,
            avisosOmitidos: 500,
            creadas: 0
        });
    });

    it('una segunda importación en curso da 409 con el id de la primera', async () => {
        const app = newApp({ batchSize: 1 });
        const filas: Fila[] = Array.from({ length: 30 }, (_, i) => ({
            fila: i + 2,
            name: `${PREFIX} Lenta ${i}`,
            identidad: newIdentidad()[0]
        }));
        const first = await startImport(app, filas);
        const second = await api(app).post('/api/contactos/importaciones', {
            nombreArchivo: 'otra.csv',
            filas: [{ fila: 2, name: 'Nombre válido', identidad: newIdentidad()[0] }]
        });
        expect(second.status).toBe(409);
        expect(bodyOf(second)).toMatchObject({
            title: 'Importación en curso',
            message: 'Esperá a que termine la importación anterior.',
            data: { importacion: { id: first } }
        });
        await waitForDone(app, first);
        // Terminada la primera, ya se puede importar otra.
        const third = await startImport(app, [{ fila: 2, name: `${PREFIX} Tercera`, identidad: newIdentidad()[0] }]);
        await waitForDone(app, third);
    });

    it('id desconocido: 404 JSON (stream y GET)', async () => {
        const app = newApp();
        const stream = await api(app).get('/api/contactos/importaciones/no-existe/eventos');
        expect(stream.status).toBe(404);
        expect(stream.headers['content-type']).toMatch(/json/);
        expect(bodyOf(stream).title).toBe('Importación no encontrada');
        expect((await api(app).get('/api/contactos/importaciones/no-existe')).status).toBe(404);
    });

    it('400 con 0 o 50.001 filas, sin nombre de archivo o con fila sin número', async () => {
        const app = newApp();
        const empty = await api(app).post('/api/contactos/importaciones', { nombreArchivo: 'a.csv', filas: [] });
        expect(empty.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(empty).data[0]?.path).toBe('filas');
        const many = await api(app).post('/api/contactos/importaciones', {
            nombreArchivo: 'a.csv',
            filas: Array.from({ length: 50_001 }, (_, i) => ({ fila: i + 2, name: 'a', identidad: 'b' }))
        });
        expect(many.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(many).data[0]?.path).toBe('filas');
        expect((await api(app).post('/api/contactos/importaciones', { filas: [{ fila: 2 }] })).status).toBe(400);
        const noFila = await api(app).post('/api/contactos/importaciones', {
            nombreArchivo: 'a.csv',
            filas: [{ name: 'x' }]
        });
        expect(bodyOf<{ path: string }[]>(noFila).data[0]?.path).toBe('filas.0.fila');
    });

    it('acepta ~5 MB de JSON (el límite global de 1 MB no la corta) y en otra ruta sigue cortando', async () => {
        const app = newApp();
        const padding = 'a'.repeat(240); // nombre demasiado largo: todas las filas salen inválidas, sin tocar la base
        const filas: Fila[] = Array.from({ length: 20_000 }, (_, i) => ({
            fila: i + 2,
            name: padding,
            identidad: 'x'
        }));
        const size = Buffer.byteLength(JSON.stringify({ nombreArchivo: 'grande.csv', filas }));
        expect(size).toBeGreaterThan(4_500_000);
        const id = await startImport(app, filas, 'grande.csv');
        const done = await waitForDone(app, id);
        expect(bodyOf<ImportacionData>(done).data.importacion).toMatchObject({ total: 20_000, invalidas: 20_000 });

        const other = await api(app).post('/api/contactos', { name: 'a'.repeat(2_000_000), identidad: 'b' });
        expect(other.status).toBe(413);
        expect(bodyOf(other).title).toBe('Solicitud demasiado grande');
        // Y pasados los 10 MB, la importación también corta.
        const tooBig = await api(app).post('/api/contactos/importaciones', {
            nombreArchivo: 'x.csv',
            filas: [{ fila: 2, name: 'a'.repeat(11_000_000), identidad: 'b' }]
        });
        expect(tooBig.status).toBe(413);
    }, 30_000);
});
