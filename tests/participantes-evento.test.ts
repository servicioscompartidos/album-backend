import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { eq, inArray, like, sql } from 'drizzle-orm';
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { createImportManager, finMessage, type ImportEvent } from '../src/modules/core/event-participant-import.js';
import { contacts, eventParticipants, events } from '../src/modules/core/schema.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type {
    EventoData,
    ImportacionData,
    ImportacionIniciadaData,
    ListarParticipantesData,
    ParticipanteEvento,
    ParticipanteEventoData
} from '../src/modules/core/validators.js';
import { bodyOf } from './helpers.js';

/**
 * Participantes del evento (feature 2, fase 2). Cada prueba crea su evento y sus identidades únicas
 * (la tabla `contacts` se comparte con las pruebas del registro, que corren en paralelo).
 */

const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
const SLUG_PREFIX = `zzp-${RUN}`;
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
        put: (url: string, body?: object) =>
            request(app)
                .put(url)
                .set('Cookie', adminCookie)
                .send(body ?? {}),
        del: (url: string) => request(app).delete(url).set('Cookie', adminCookie)
    };
}

let eventCounter = 0;

/** Crea un evento por la API. */
async function newEvent(app: Express): Promise<string> {
    eventCounter += 1;
    const res = await api(app).post('/api/eventos', {
        name: `${PREFIX} Evento ${eventCounter}`,
        eventDate: '2027-01-15',
        slug: `${SLUG_PREFIX}-${eventCounter}`
    });
    expect(res.status).toBe(201);
    return bodyOf<EventoData>(res).data.evento.id;
}

const base = (eventoId: string) => `/api/eventos/${eventoId}/participantes`;

async function addP(
    app: Express,
    eventoId: string,
    name: string,
    digits = newIdentidad()[0]
): Promise<ParticipanteEvento> {
    const res = await api(app).post(base(eventoId), { name, identidad: digits });
    expect(res.status).toBe(201);
    return bodyOf<ParticipanteEventoData>(res).data.participante;
}

async function list(app: Express, eventoId: string, query = ''): Promise<ListarParticipantesData> {
    const res = await api(app).get(`${base(eventoId)}${query === '' ? '' : `?${query}`}`);
    expect(res.status).toBe(200);
    return bodyOf<ListarParticipantesData>(res).data;
}

afterAll(async () => {
    // Primero las tablas temporales (referencian participantes con RESTRICT), luego participantes, eventos y personas.
    for (const table of tempTables) await db.execute(sql.raw(`drop table if exists ${table}`));
    const mine = await db
        .select({ id: events.id })
        .from(events)
        .where(like(events.slug, `${SLUG_PREFIX}-%`));
    const ids = mine.map((row) => row.id);
    if (ids.length > 0) {
        await db.delete(eventParticipants).where(inArray(eventParticipants.eventId, ids));
        await db.delete(events).where(inArray(events.id, ids));
    }
    if (usedIdentidades.size > 0) {
        await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
    }
    await closeDb();
});

describe('sin sesión', () => {
    const app = newApp();
    const e = randomUUID();
    const p = randomUUID();
    const routes: ['get' | 'post' | 'patch' | 'put' | 'delete', string][] = [
        ['get', base(e)],
        ['post', base(e)],
        ['patch', `${base(e)}/${p}`],
        ['put', `${base(e)}/${p}/asistencia`],
        ['put', `${base(e)}/${p}/exclusion`],
        ['delete', `${base(e)}/${p}`],
        ['post', `${base(e)}/importaciones`],
        ['get', `/api/participantes/importaciones/${p}`],
        ['get', `/api/participantes/importaciones/${p}/eventos`]
    ];

    it.each(routes)('%s %s responde 401', async (method, url) => {
        const res = await request(app)[method](url);
        expect(res.status).toBe(401);
        expect(bodyOf(res).title).toBe('Sesión expirada');
    });
});

describe('evento y participante inexistentes', () => {
    it('evento inexistente: 404 en todas las rutas', async () => {
        const app = newApp();
        const e = randomUUID();
        const p = randomUUID();
        const [digits] = newIdentidad();
        const responses = [
            await api(app).get(base(e)),
            await api(app).post(base(e), { name: `${PREFIX} X`, identidad: digits }),
            await api(app).patch(`${base(e)}/${p}`, { name: 'Otro nombre' }),
            await api(app).put(`${base(e)}/${p}/asistencia`, { presente: true }),
            await api(app).put(`${base(e)}/${p}/exclusion`, { excluido: false }),
            await api(app).del(`${base(e)}/${p}`),
            await api(app).post(`${base(e)}/importaciones`, { filas: [{ fila: 2, name: 'Ana', identidad: digits }] })
        ];
        for (const res of responses) {
            expect(res.status).toBe(404);
            expect(bodyOf(res)).toMatchObject({
                title: 'Evento no encontrado',
                message: 'Puede que lo hayan eliminado. Actualizá la lista.'
            });
        }
    });

    it('participante inexistente o de otro evento: 404', async () => {
        const app = newApp();
        const a = await newEvent(app);
        const b = await newEvent(app);
        const inA = await addP(app, a, `${PREFIX} De A`);
        const responses = [
            await api(app).patch(`${base(b)}/${inA.id}`, { name: 'Otro nombre' }),
            await api(app).put(`${base(b)}/${inA.id}/asistencia`, { presente: true }),
            await api(app).put(`${base(b)}/${inA.id}/exclusion`, { excluido: false }),
            await api(app).del(`${base(b)}/${inA.id}`),
            await api(app).del(`${base(a)}/${randomUUID()}`)
        ];
        for (const res of responses) {
            expect(res.status).toBe(404);
            expect(bodyOf(res)).toMatchObject({
                title: 'Participante no encontrado',
                message: 'Puede que lo hayan quitado de la lista. Actualizá la lista.'
            });
        }
        // Nada cambió en A.
        expect((await list(app, a)).participantes[0]).toMatchObject({ asistencia: 'invitado', excluido: false });
    });

    it('400 con ids que no son uuid', async () => {
        const app = newApp();
        const res = await api(app).get('/api/eventos/no-es-uuid/participantes');
        expect(res.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('eventoId');
        const e = await newEvent(app);
        const res2 = await api(app).del(`${base(e)}/no-es-uuid`);
        expect(bodyOf<{ path: string }[]>(res2).data[0]?.path).toBe('participanteId');
    });
});

describe('POST /api/eventos/:eventoId/participantes', () => {
    it('persona nueva: 201, boleto 1 y luego 2, origen manual, invitado', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const [digits, dashed] = newIdentidad();
        const res = await api(app).post(base(e), { name: `  ${PREFIX} Ana  `, identidad: digits });
        expect(res.status).toBe(201);
        expect(bodyOf(res)).toMatchObject({
            statusCode: 201,
            title: 'Participante agregado',
            message: 'Participante agregado.',
            success: true
        });
        expect(bodyOf(res).warnings).toBeUndefined();
        const p = bodyOf<ParticipanteEventoData>(res).data.participante;
        expect(p).toMatchObject({
            boleto: 1,
            persona: { name: `${PREFIX} Ana`, identidad: dashed },
            asistencia: 'invitado',
            presenteEn: null,
            presentePor: null,
            excluido: false,
            exclusion: null,
            agregadoPor: 'manual'
        });
        expect(p.createdAt).toMatch(/Z$/);
        const [row] = await db.select().from(contacts).where(eq(contacts.identidad, dashed));
        expect(row?.origin).toBe('manual');

        expect((await addP(app, e, `${PREFIX} Beto`)).boleto).toBe(2);
    });

    it('persona existente con otro nombre: conserva el nombre y avisa', async () => {
        const app = newApp();
        const e1 = await newEvent(app);
        const e2 = await newEvent(app);
        const [digits, dashed] = newIdentidad();
        await addP(app, e1, `${PREFIX} Original`, digits);

        const res = await api(app).post(base(e2), { name: `${PREFIX} Distinto`, identidad: dashed });
        expect(res.status).toBe(201);
        expect(bodyOf<ParticipanteEventoData>(res).data.participante).toMatchObject({
            boleto: 1,
            persona: { name: `${PREFIX} Original` }
        });
        expect(bodyOf(res).warnings).toEqual([
            `Esa identidad ya estaba registrada como «${PREFIX} Original»; se conservó ese nombre.`
        ]);

        // Con el mismo nombre no hay aviso.
        const e3 = await newEvent(app);
        const same = await api(app).post(base(e3), { name: `${PREFIX} Original`, identidad: digits });
        expect(same.status).toBe(201);
        expect(bodyOf(same).warnings).toBeUndefined();
    });

    it('ya está en la lista: 409 con path y el boleto con tres dígitos', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const [digits, dashed] = newIdentidad();
        await addP(app, e, `${PREFIX} Repetida`, digits);
        const res = await api(app).post(base(e), { name: 'Otro nombre', identidad: dashed });
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'Ya está en la lista',
            message: `${PREFIX} Repetida ya tiene el boleto #001 en este evento.`,
            data: { path: ['identidad'] }
        });
        expect((await list(app, e)).resumen.total).toBe(1);
    });

    it('400 con datos inválidos', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const res = await api(app).post(base(e), { name: 'A', identidad: '123' });
        expect(res.status).toBe(400);
        const paths = bodyOf<{ path: string }[]>(res).data.map((x) => x.path);
        expect(paths).toEqual(expect.arrayContaining(['name', 'identidad']));
        expect((await api(app).post(base(e), {})).status).toBe(400);
        expect((await list(app, e)).resumen.total).toBe(0);
    });
});

describe('boletos', () => {
    it('quitar a alguien y agregar a otro no reutiliza el número', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const [d1] = newIdentidad();
        const a = await addP(app, e, `${PREFIX} A`, d1);
        await addP(app, e, `${PREFIX} B`);
        expect((await api(app).del(`${base(e)}/${a.id}`)).status).toBe(200);
        expect((await addP(app, e, `${PREFIX} C`)).boleto).toBe(3);
        // Y quien vuelve a entrar recibe un boleto nuevo.
        expect((await addP(app, e, `${PREFIX} A`, d1)).boleto).toBe(4);
        expect((await list(app, e)).participantes.map((p) => p.boleto)).toEqual([2, 3, 4]);
    });

    it('altas en paralelo en el mismo evento: boletos distintos y ninguna 500', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const responses = await Promise.all(
            Array.from({ length: 8 }, (_, i) =>
                api(app).post(base(e), { name: `${PREFIX} Par ${i}`, identidad: newIdentidad()[0] })
            )
        );
        expect(responses.map((r) => r.status)).toEqual(Array(8).fill(201));
        const tickets = responses.map((r) => bodyOf<ParticipanteEventoData>(r).data.participante.boleto);
        expect([...tickets].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('altas simultáneas de la misma persona: una 201 y el resto 409 (nunca 500)', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const [digits] = newIdentidad();
        const responses = await Promise.all(
            Array.from({ length: 5 }, () => api(app).post(base(e), { name: `${PREFIX} Misma`, identidad: digits }))
        );
        const statuses = responses.map((r) => r.status).sort();
        expect(statuses).toEqual([201, 409, 409, 409, 409]);
        const data = await list(app, e);
        expect(data.resumen.total).toBe(1);
        expect(data.participantes[0]?.boleto).toBe(1);
    });

    it('cada evento tiene su propia numeración', async () => {
        const app = newApp();
        const a = await newEvent(app);
        const b = await newEvent(app);
        await addP(app, a, `${PREFIX} A1`);
        await addP(app, a, `${PREFIX} A2`);
        expect((await addP(app, b, `${PREFIX} B1`)).boleto).toBe(1);
        expect((await addP(app, a, `${PREFIX} A3`)).boleto).toBe(3);
    });
});

describe('GET /api/eventos/:eventoId/participantes', () => {
    it('lista vacía', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const res = await api(app).get(base(e));
        expect(bodyOf(res)).toMatchObject({
            statusCode: 200,
            title: 'Participantes',
            message: 'Lista de participantes del evento.',
            data: {
                participantes: [],
                resumen: { total: 0, invitados: 0, presentes: 0, excluidos: 0 },
                paginacion: { pagina: 1, porPagina: 50, total: 0, totalPaginas: 0 }
            }
        });
    });

    it('busca por nombre sin tildes ni mayúsculas, por identidad sin guiones y parcial', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const [d1, dashed1] = newIdentidad();
        await addP(app, e, `${PREFIX} José Ángel Peña`, d1);
        await addP(app, e, `${PREFIX} Otra`);

        const byName = await list(app, e, `buscar=${encodeURIComponent('JOSE angel PENA')}`);
        expect(byName.participantes.map((p) => p.persona.name)).toEqual([`${PREFIX} José Ángel Peña`]);
        const byDigits = await list(app, e, `buscar=${d1}`);
        expect(byDigits.participantes.map((p) => p.persona.identidad)).toEqual([dashed1]);
        const byDashed = await list(app, e, `buscar=${dashed1}`);
        expect(byDashed.participantes).toHaveLength(1);
        const partial = await list(app, e, `buscar=${d1.slice(3, 11)}`);
        expect(partial.participantes.map((p) => p.persona.identidad)).toContain(dashed1);
        // % y _ se toman literales.
        expect((await list(app, e, 'buscar=%25')).participantes).toEqual([]);
        expect((await list(app, e, 'buscar=_')).participantes).toEqual([]);
        // Solo busca en este evento.
        const other = await newEvent(app);
        expect((await list(app, other, `buscar=${d1}`)).participantes).toEqual([]);
    });

    it('busca por boleto (12, 012, #012) y ese participante va primero', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const created: ParticipanteEvento[] = [];
        for (let i = 1; i <= 13; i += 1) created.push(await addP(app, e, `${PREFIX} Boleto ${i}`));
        const twelve = created[11];
        for (const q of ['12', '012', '%23012']) {
            const data = await list(app, e, `buscar=${q}`);
            expect(data.participantes[0]?.id).toBe(twelve?.id);
            expect(data.participantes[0]?.boleto).toBe(12);
        }
        // Con # se busca solo por boleto: #1 encuentra únicamente el boleto 1.
        const one = await list(app, e, 'buscar=%231');
        expect(one.participantes.map((p) => p.boleto)).toEqual([1]);
        // Sin #, el boleto exacto va primero y los demás siguen en orden por boleto.
        const plain = await list(app, e, 'buscar=1');
        expect(plain.participantes[0]?.boleto).toBe(1);
        const tickets = plain.participantes.map((p) => p.boleto);
        expect(tickets.slice(1)).toEqual([...tickets.slice(1)].sort((x, y) => x - y));
        // Un boleto inexistente o un # sin número no encuentra nada.
        expect((await list(app, e, 'buscar=%23999')).participantes).toEqual([]);
        expect((await list(app, e, 'buscar=%23abc')).participantes).toEqual([]);
    });

    it('#999 busca solo por boleto: una identidad que contiene 999 no aparece, y sin # sí', async () => {
        const app = newApp();
        const e = await newEvent(app);
        // Identidad determinista que contiene "999" (los últimos 5 dígitos son al azar para no chocar entre corridas).
        let digits: string;
        do {
            digits = `08011999${String(randomInt(100000)).padStart(5, '0')}`;
        } while (usedIdentidades.has(withDashes(digits)));
        usedIdentidades.add(withDashes(digits));
        const p = await addP(app, e, `${PREFIX} Con novecientos`, digits);
        expect(p.boleto).toBe(1);

        expect((await list(app, e, 'buscar=%23999')).participantes).toEqual([]);
        expect((await list(app, e, 'buscar=999')).participantes.map((x) => x.id)).toEqual([p.id]);
        // Y #1 la encuentra por su boleto.
        expect((await list(app, e, 'buscar=%231')).participantes.map((x) => x.id)).toEqual([p.id]);
    });

    it('filtra por estado, ordena por boleto y el resumen no depende del filtro ni de la búsqueda', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const p1 = await addP(app, e, `${PREFIX} Uno`);
        const p2 = await addP(app, e, `${PREFIX} Dos`);
        const p3 = await addP(app, e, `${PREFIX} Tres`);
        await addP(app, e, `${PREFIX} Cuatro`);
        await api(app).put(`${base(e)}/${p2.id}/asistencia`, { presente: true });
        await api(app).put(`${base(e)}/${p3.id}/asistencia`, { presente: true });
        await api(app).put(`${base(e)}/${p3.id}/exclusion`, { excluido: true, motivo: 'Comité' });
        await api(app).put(`${base(e)}/${p1.id}/exclusion`, { excluido: true, motivo: 'Proveedor' });

        const todos = await list(app, e);
        expect(todos.participantes.map((p) => p.boleto)).toEqual([1, 2, 3, 4]);
        expect(todos.resumen).toEqual({ total: 4, invitados: 2, presentes: 2, excluidos: 2 });

        const invitados = await list(app, e, 'estado=invitados');
        expect(invitados.participantes.map((p) => p.boleto)).toEqual([1, 4]); // incluye al excluido
        const presentes = await list(app, e, 'estado=presentes');
        expect(presentes.participantes.map((p) => p.boleto)).toEqual([2, 3]);
        const excluidos = await list(app, e, 'estado=excluidos');
        expect(excluidos.participantes.map((p) => p.boleto)).toEqual([1, 3]); // uno invitado y uno presente
        for (const data of [invitados, presentes, excluidos]) {
            expect(data.resumen).toEqual(todos.resumen);
        }
        const buscado = await list(app, e, 'estado=presentes&buscar=Tres');
        expect(buscado.participantes.map((p) => p.boleto)).toEqual([3]);
        expect(buscado.resumen).toEqual(todos.resumen);
        expect(buscado.paginacion.total).toBe(1);
    });

    it('pagina y calcula totalPaginas', async () => {
        const app = newApp();
        const e = await newEvent(app);
        for (let i = 1; i <= 5; i += 1) await addP(app, e, `${PREFIX} Pag ${i}`);
        const page2 = await list(app, e, 'pagina=2&porPagina=2');
        expect(page2.participantes.map((p) => p.boleto)).toEqual([3, 4]);
        expect(page2.paginacion).toEqual({ pagina: 2, porPagina: 2, total: 5, totalPaginas: 3 });
        expect((await list(app, e, 'pagina=4&porPagina=2')).participantes).toEqual([]);
    });

    it('400 con parámetros inválidos', async () => {
        const app = newApp();
        const e = await newEvent(app);
        for (const [query, path] of [
            ['estado=raros', 'estado'],
            ['pagina=0', 'pagina'],
            ['porPagina=101', 'porPagina'],
            ['porPagina=abc', 'porPagina'],
            [`buscar=${'a'.repeat(101)}`, 'buscar']
        ] as const) {
            const res = await api(app).get(`${base(e)}?${query}`);
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe(path);
        }
    });
});

describe('PUT asistencia', () => {
    it('marca como presente (admin, con fecha), es idempotente y desmarca', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const p = await addP(app, e, `${PREFIX} Asistente`);

        const first = await api(app).put(`${base(e)}/${p.id}/asistencia`, { presente: true });
        expect(first.status).toBe(200);
        expect(bodyOf(first)).toMatchObject({ title: 'Marcado como presente', message: 'Marcado como presente.' });
        const marked = bodyOf<ParticipanteEventoData>(first).data.participante;
        expect(marked).toMatchObject({ asistencia: 'presente', presentePor: 'admin' });
        expect(marked.presenteEn).toMatch(/Z$/);

        await new Promise((r) => setTimeout(r, 15));
        const again = bodyOf<ParticipanteEventoData>(
            await api(app).put(`${base(e)}/${p.id}/asistencia`, { presente: true })
        ).data.participante;
        expect(again.presenteEn).toBe(marked.presenteEn);
        expect(again.presentePor).toBe('admin');

        // Quien entró por el QR conserva su origen y su hora.
        await db.update(eventParticipants).set({ presentBy: 'qr' }).where(eq(eventParticipants.id, p.id));
        const viaQr = bodyOf<ParticipanteEventoData>(
            await api(app).put(`${base(e)}/${p.id}/asistencia`, { presente: true })
        ).data.participante;
        expect(viaQr).toMatchObject({ presentePor: 'qr', presenteEn: marked.presenteEn });

        const off = await api(app).put(`${base(e)}/${p.id}/asistencia`, { presente: false });
        expect(bodyOf(off)).toMatchObject({ title: 'Marcado como invitado' });
        expect(bodyOf<ParticipanteEventoData>(off).data.participante).toMatchObject({
            asistencia: 'invitado',
            presenteEn: null,
            presentePor: null
        });
    });

    it('400 si presente no es booleano', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const p = await addP(app, e, `${PREFIX} Mal`);
        const res = await api(app).put(`${base(e)}/${p.id}/asistencia`, { presente: 'si' });
        expect(res.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('presente');
    });
});

describe('PUT exclusion', () => {
    it('excluye con motivo, actualiza el motivo y la fecha al volver a excluir, e incluye limpiando todo', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const p = await addP(app, e, `${PREFIX} Excluible`);

        const sinMotivo = await api(app).put(`${base(e)}/${p.id}/exclusion`, { excluido: true });
        expect(sinMotivo.status).toBe(400);
        expect(bodyOf<{ path: string; message: string }[]>(sinMotivo).data[0]).toMatchObject({
            path: 'motivo',
            message: 'Escribí el motivo (3 a 200 caracteres).'
        });
        for (const motivo of ['  ab  ', '   ', 'a'.repeat(201)]) {
            expect((await api(app).put(`${base(e)}/${p.id}/exclusion`, { excluido: true, motivo })).status).toBe(400);
        }
        expect((await api(app).put(`${base(e)}/${p.id}/exclusion`, {})).status).toBe(400);
        expect((await list(app, e)).participantes[0]?.excluido).toBe(false);

        const ok = await api(app).put(`${base(e)}/${p.id}/exclusion`, { excluido: true, motivo: '  Es del comité  ' });
        expect(ok.status).toBe(200);
        expect(bodyOf(ok)).toMatchObject({ title: 'Excluido del sorteo', message: 'Excluido del sorteo.' });
        const excluded = bodyOf<ParticipanteEventoData>(ok).data.participante;
        expect(excluded.excluido).toBe(true);
        expect(excluded.exclusion).toMatchObject({ motivo: 'Es del comité' });
        expect(excluded.exclusion?.fecha).toMatch(/Z$/);
        expect(excluded.asistencia).toBe('invitado');

        await new Promise((r) => setTimeout(r, 15));
        const again = bodyOf<ParticipanteEventoData>(
            await api(app).put(`${base(e)}/${p.id}/exclusion`, { excluido: true, motivo: 'Otro motivo' })
        ).data.participante;
        expect(again.exclusion?.motivo).toBe('Otro motivo');
        expect(again.exclusion?.fecha).not.toBe(excluded.exclusion?.fecha);

        const back = await api(app).put(`${base(e)}/${p.id}/exclusion`, { excluido: false });
        expect(bodyOf(back)).toMatchObject({ title: 'Incluido en el sorteo' });
        expect(bodyOf<ParticipanteEventoData>(back).data.participante).toMatchObject({
            excluido: false,
            exclusion: null
        });
        const [row] = await db.select().from(eventParticipants).where(eq(eventParticipants.id, p.id));
        expect(row).toMatchObject({ excludedAt: null, excludedReason: null });
    });

    it('la base rechaza datos de presencia o exclusión incompletos', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const p = await addP(app, e, `${PREFIX} Check`);
        await expect(
            db.update(eventParticipants).set({ attendance: 'presente' }).where(eq(eventParticipants.id, p.id))
        ).rejects.toThrow();
        await expect(
            db.update(eventParticipants).set({ presentAt: new Date() }).where(eq(eventParticipants.id, p.id))
        ).rejects.toThrow();
        await expect(
            db.update(eventParticipants).set({ excludedAt: new Date() }).where(eq(eventParticipants.id, p.id))
        ).rejects.toThrow();
    });
});

describe('PATCH participante (edita a la persona)', () => {
    it('edita nombre e identidad', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const p = await addP(app, e, `${PREFIX} Vieja`);
        const [newDigits, newDashed] = newIdentidad();

        const res = await api(app).patch(`${base(e)}/${p.id}`, { name: `${PREFIX} Nueva`, identidad: newDigits });
        expect(res.status).toBe(200);
        expect(bodyOf(res)).toMatchObject({ title: 'Participante actualizado', message: 'Participante actualizado.' });
        expect(bodyOf(res).warnings).toBeUndefined();
        expect(bodyOf<ParticipanteEventoData>(res).data.participante).toMatchObject({
            id: p.id,
            boleto: p.boleto,
            persona: { id: p.persona.id, name: `${PREFIX} Nueva`, identidad: newDashed }
        });
        expect((await list(app, e)).participantes[0]?.persona.name).toBe(`${PREFIX} Nueva`);
    });

    it('409 con la identidad de otra persona', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const [d2] = newIdentidad();
        const other = await addP(app, e, `${PREFIX} Ya existe`, d2);
        const p = await addP(app, e, `${PREFIX} Editable`);
        const res = await api(app).patch(`${base(e)}/${p.id}`, { identidad: d2 });
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'Identidad repetida',
            message: `Ya hay una persona con esa identidad: ${other.persona.name}.`,
            data: { path: ['identidad'] }
        });
    });

    it('warnings cuando la persona está en más de un evento', async () => {
        const app = newApp();
        const e1 = await newEvent(app);
        const e2 = await newEvent(app);
        const e3 = await newEvent(app);
        const [digits] = newIdentidad();
        const p1 = await addP(app, e1, `${PREFIX} Viajera`, digits);
        await addP(app, e2, `${PREFIX} Viajera`, digits);
        const two = await api(app).patch(`${base(e1)}/${p1.id}`, { name: `${PREFIX} Viajera 2` });
        expect(bodyOf(two).warnings).toEqual(['El cambio se ve en los 2 eventos de esta persona.']);
        await addP(app, e3, `${PREFIX} Viajera`, digits);
        const three = await api(app).patch(`${base(e1)}/${p1.id}`, { name: `${PREFIX} Viajera 3` });
        expect(bodyOf(three).warnings).toEqual(['El cambio se ve en los 3 eventos de esta persona.']);
        // El cambio se ve en el otro evento.
        expect((await list(app, e2)).participantes[0]?.persona.name).toBe(`${PREFIX} Viajera 3`);
    });

    it('400 con body vacío o datos inválidos', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const p = await addP(app, e, `${PREFIX} Valida`);
        expect((await api(app).patch(`${base(e)}/${p.id}`, {})).status).toBe(400);
        expect((await api(app).patch(`${base(e)}/${p.id}`, { identidad: '12' })).status).toBe(400);
    });
});

describe('DELETE participante', () => {
    it('quita de la lista, la persona sigue existiendo y se puede volver a agregar con boleto nuevo', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const [digits, dashed] = newIdentidad();
        const p = await addP(app, e, `${PREFIX} Quitable`, digits);
        const res = await api(app).del(`${base(e)}/${p.id}`);
        expect(res.status).toBe(200);
        expect(bodyOf(res)).toMatchObject({
            title: 'Participante quitado de la lista',
            message: 'Participante quitado de la lista.',
            data: null
        });
        expect((await list(app, e)).participantes).toEqual([]);
        const [person] = await db.select().from(contacts).where(eq(contacts.identidad, dashed));
        expect(person?.id).toBe(p.persona.id);
        expect((await api(app).del(`${base(e)}/${p.id}`)).status).toBe(404);

        const again = await addP(app, e, `${PREFIX} Quitable`, digits);
        expect(again.boleto).toBe(2);
        expect(again.persona.id).toBe(p.persona.id);
    });

    it('409 si otra tabla lo referencia con ON DELETE RESTRICT', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const table = `test_participant_refs_${RUN}`;
        tempTables.push(table);
        await db.execute(
            sql.raw(
                `create table ${table} (id serial primary key, participant_id uuid not null references event_participants(id) on delete restrict)`
            )
        );
        const p = await addP(app, e, `${PREFIX} Ganador`);
        await db.execute(sql.raw(`insert into ${table} (participant_id) values ('${p.id}')`));

        const res = await api(app).del(`${base(e)}/${p.id}`);
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'No se puede quitar de la lista',
            message: 'Tiene fotos o ganó un premio en este evento.'
        });
        expect((await list(app, e)).participantes).toHaveLength(1);
    });
});

describe('eventos y /api/contactos', () => {
    it('borrar un evento con participantes da 409', async () => {
        const app = newApp();
        const e = await newEvent(app);
        await addP(app, e, `${PREFIX} Dentro`);
        const res = await api(app).del(`/api/eventos/${e}`);
        expect(res.status).toBe(409);
        expect(bodyOf(res).title).toBe('No se puede eliminar');
    });

    it('/api/contactos ya no existe: 404', async () => {
        const app = newApp();
        const id = randomUUID();
        for (const [method, url] of [
            ['get', '/api/contactos'],
            ['post', '/api/contactos'],
            ['patch', `/api/contactos/${id}`],
            ['post', `/api/contactos/${id}/desactivar`],
            ['delete', `/api/contactos/${id}`],
            ['post', '/api/contactos/importaciones'],
            ['get', `/api/contactos/importaciones/${id}`]
        ] as const) {
            const res = await request(app)[method](url).set('Cookie', adminCookie);
            expect(res.status).toBe(404);
            expect(bodyOf(res).title).toBe('No encontrado');
        }
    });
});

/* ------------------------------------------ Importación ------------------------------------------ */

type Fila = { fila: number; name: unknown; identidad: unknown };

async function waitForDone(app: Express, id: string): Promise<Response> {
    for (let i = 0; i < 800; i += 1) {
        const res = await api(app).get(`/api/participantes/importaciones/${id}`);
        if (bodyOf<ImportacionData>(res).data.importacion.estado !== 'procesando') return res;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('La importación no terminó');
}

async function startImport(app: Express, eventoId: string, filas: Fila[]): Promise<string> {
    const res = await api(app).post(`${base(eventoId)}/importaciones`, { filas });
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
        const parsed: RawEvent[] = [];
        for (const block of raw.split('\n\n')) {
            const lines = block.split('\n');
            const event = lines.find((l) => l.startsWith('event: '))?.slice(7);
            const id = lines.find((l) => l.startsWith('id: '))?.slice(4);
            const data = lines.find((l) => l.startsWith('data: '))?.slice(6);
            if (event !== undefined && id !== undefined && data !== undefined) {
                parsed.push({ event, id, body: JSON.parse(data) as ReturnType<typeof bodyOf> });
            }
        }
        return { status: res.status, headers: res.headers, events: parsed, raw };
    } finally {
        server.close();
    }
}

describe('importación: proceso por lotes', () => {
    it('manda un progreso por lote y un fin con los conteos exactos', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const manager = createImportManager({ batchSize: 2 });
        const [d1] = newIdentidad();
        const [d2] = newIdentidad();
        const [d3] = newIdentidad();
        const seen: ImportEvent[] = [];
        const started = manager.start(e, {
            filas: [
                { fila: 2, name: `${PREFIX} M1`, identidad: d1 },
                { fila: 3, name: `${PREFIX} M2`, identidad: d2 },
                { fila: 4, name: `${PREFIX} M3`, identidad: d3 },
                { fila: 5, name: `${PREFIX} M4`, identidad: '123' },
                { fila: 6, name: `${PREFIX} Repe`, identidad: d1 }
            ]
        });
        manager.subscribe(started.id, (event) => seen.push(event));
        while (!seen.some((x) => x.event === 'fin')) await new Promise((r) => setTimeout(r, 10));

        const progresos = seen.filter((x) => x.event === 'progreso');
        expect(progresos.map((x) => x.importacion.procesadas)).toEqual([0, 2, 4, 5]); // el primero: estado al conectarse
        const fin = seen.at(-1);
        expect(fin?.event).toBe('fin');
        expect(fin?.importacion).toMatchObject({
            eventoId: e,
            estado: 'terminada',
            total: 5,
            procesadas: 5,
            agregados: 3,
            personasNuevas: 3,
            yaEnLista: 0,
            invalidas: 1,
            repetidas: 1,
            avisosOmitidos: 0
        });
        expect(fin?.event === 'fin' ? fin.avisos : []).toEqual([
            { fila: 5, identidad: '123', motivo: 'Identidad inválida' },
            { fila: 6, identidad: withDashes(d1), motivo: 'Repetida en la fila 2' }
        ]);
        const late: ImportEvent[] = [];
        manager.subscribe(started.id, (x) => late.push(x));
        expect(late.map((x) => x.event)).toEqual(['fin']);
    });

    it('si falla a mitad de camino emite fallo y conserva lo agregado', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const manager = createImportManager({ batchSize: 1 });
        const seen: ImportEvent[] = [];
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
        const started = manager.start(e, { filas });
        manager.subscribe(started.id, (x) => seen.push(x));
        while (!seen.some((x) => x.event === 'fallo')) await new Promise((r) => setTimeout(r, 10));
        const fallo = seen.at(-1);
        expect(fallo?.importacion).toMatchObject({ estado: 'fallida', agregados: 1, procesadas: 1 });
        expect(fallo?.event === 'fallo' ? fallo.mensaje : '').toBe(
            'Se agregó 1 participante antes de que se interrumpiera. Podés volver a importar el mismo archivo: los que ya están en la lista se saltean.'
        );
        expect((await list(app, e)).resumen.total).toBe(1);
    });

    it('si el evento ya no existe: fallo con mensaje claro, sin 500', async () => {
        const manager = createImportManager({ batchSize: 1 });
        const seen: ImportEvent[] = [];
        const started = manager.start(randomUUID(), {
            filas: [{ fila: 2, name: `${PREFIX} Sin evento`, identidad: newIdentidad()[0] }]
        });
        manager.subscribe(started.id, (x) => seen.push(x));
        while (!seen.some((x) => x.event === 'fallo')) await new Promise((r) => setTimeout(r, 10));
        const fallo = seen.at(-1);
        expect(fallo?.event === 'fallo' ? fallo.mensaje : '').toBe(
            'El evento ya no existe. La importación se canceló.'
        );
    });

    it('arma el mensaje de fin en singular/plural y sin la parte en cero', () => {
        const m = (agregados: number, yaEnLista: number) => finMessage({ agregados, yaEnLista });
        expect(m(11500, 480)).toBe('Se agregaron 11500 participantes a la lista (480 ya estaban).');
        expect(m(1, 1)).toBe('Se agregó 1 participante a la lista (1 ya estaba).');
        expect(m(30, 0)).toBe('Se agregaron 30 participantes a la lista.');
        expect(m(0, 480)).toBe('No se agregó ningún participante a la lista (480 ya estaban).');
        expect(m(0, 0)).toBe('No se agregó ningún participante a la lista.');
    });
});

describe('importación: HTTP', () => {
    it('202, agrega personas nuevas y existentes, saltea a las que ya estaban, boletos en el orden de las filas', async () => {
        const app = newApp({ batchSize: 2 });
        const e = await newEvent(app);
        const other = await newEvent(app);

        const [exDigits, exDashed] = newIdentidad(); // persona que existe (en otro evento), no en esta lista
        await addP(app, other, `${PREFIX} Existente`, exDigits);
        const [inDigits, inDashed] = newIdentidad(); // ya en la lista de este evento
        const inList = await addP(app, e, `${PREFIX} Ya estaba`, inDigits);
        expect(inList.boleto).toBe(1);

        const [n1] = newIdentidad();
        const [n2] = newIdentidad();
        const [n3] = newIdentidad();
        const id = await startImport(app, e, [
            { fila: 2, name: `${PREFIX} N1`, identidad: n1 },
            { fila: 3, name: `${PREFIX} Otro nombre`, identidad: exDashed },
            { fila: 4, name: `${PREFIX} Ya estaba`, identidad: inDashed },
            { fila: 5, name: `${PREFIX} N2`, identidad: n2 },
            { fila: 6, name: 'X', identidad: n3 },
            { fila: 7, name: null, identidad: 'abc' },
            { fila: 8, name: `${PREFIX} N1 repetido`, identidad: withDashes(n1) }
        ]);
        const stream = await readStream(app, `/api/participantes/importaciones/${id}/eventos`);

        expect(stream.status).toBe(200);
        expect(stream.headers.get('content-type')).toBe('text/event-stream');
        expect(stream.headers.get('x-accel-buffering')).toBe('no');
        expect(stream.headers.get('cache-control')).toBe('no-cache, no-transform');
        expect(stream.events.map((x) => x.id)).toEqual(stream.events.map((_, i) => String(i + 1)));
        expect(stream.events.some((x) => x.event === 'progreso')).toBe(true);
        expect(stream.events.filter((x) => x.event !== 'progreso' && x.event !== 'fin')).toEqual([]);
        const last = stream.events.at(-1)!;
        expect(last.event).toBe('fin');
        expect(last.body).toMatchObject({
            statusCode: 200,
            title: 'Importación terminada',
            message: 'Se agregaron 3 participantes a la lista (1 ya estaba).',
            success: true,
            data: {
                importacion: {
                    id,
                    eventoId: e,
                    estado: 'terminada',
                    total: 7,
                    procesadas: 7,
                    agregados: 3,
                    personasNuevas: 2,
                    yaEnLista: 1,
                    invalidas: 2,
                    repetidas: 1,
                    avisosOmitidos: 0
                }
            },
            warnings: [
                { fila: 6, identidad: n3, motivo: 'Nombre vacío o muy corto' },
                { fila: 7, identidad: 'abc', motivo: 'Identidad inválida' },
                { fila: 8, identidad: withDashes(n1), motivo: 'Repetida en la fila 2' }
            ]
        });
        for (const x of stream.events.filter((ev) => ev.event === 'progreso')) {
            expect(x.body.title).toBe('Importando participantes');
        }

        // Boletos consecutivos en el orden de las filas, después del 1 que ya existía.
        const data = await list(app, e);
        expect(data.participantes.map((p) => [p.boleto, p.persona.identidad, p.agregadoPor])).toEqual([
            [1, inDashed, 'manual'],
            [2, withDashes(n1), 'importacion'],
            [3, exDashed, 'importacion'],
            [4, withDashes(n2), 'importacion']
        ]);
        // La persona existente conserva su nombre y su origen; la nueva queda con origin importacion.
        expect(data.participantes[2]?.persona.name).toBe(`${PREFIX} Existente`);
        const [created] = await db
            .select()
            .from(contacts)
            .where(eq(contacts.identidad, withDashes(n1)));
        expect(created?.origin).toBe('importacion');
        const [existing] = await db.select().from(contacts).where(eq(contacts.identidad, exDashed));
        expect(existing?.origin).toBe('manual');

        // Conectarse al terminar: fin directo y cierre.
        const late = await readStream(app, `/api/participantes/importaciones/${id}/eventos`);
        expect(late.events.map((x) => x.event)).toEqual(['fin']);
        // GET normal con el mismo estado.
        const get = await api(app).get(`/api/participantes/importaciones/${id}`);
        expect(get.status).toBe(200);
        expect(bodyOf<ImportacionData>(get).data.importacion).toMatchObject({ estado: 'terminada', agregados: 3 });
        expect(bodyOf(get).warnings).toHaveLength(3);

        // Reimportar el mismo archivo es seguro: todo ya está en la lista.
        const second = await startImport(app, e, [
            { fila: 2, name: `${PREFIX} N1`, identidad: n1 },
            { fila: 3, name: `${PREFIX} N2`, identidad: n2 }
        ]);
        const done = bodyOf<ImportacionData>(await waitForDone(app, second)).data.importacion;
        expect(done).toMatchObject({ agregados: 0, personasNuevas: 0, yaEnLista: 2 });
        expect((await list(app, e)).resumen.total).toBe(4);
    });

    it('stream: formato crudo de un evento', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const id = await startImport(app, e, [{ fila: 2, name: `${PREFIX} Crudo`, identidad: newIdentidad()[0] }]);
        await waitForDone(app, id);
        const stream = await readStream(app, `/api/participantes/importaciones/${id}/eventos`);
        expect(stream.raw).toMatch(/^event: fin\nid: 1\ndata: \{.*\}\n\n$/);
    });

    it('más de 1.000 filas inválidas: 1.000 avisos y avisosOmitidos', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const filas: Fila[] = Array.from({ length: 1500 }, (_, i) => ({
            fila: i + 2,
            name: 'Nombre válido',
            identidad: 'mal'
        }));
        const id = await startImport(app, e, filas);
        const res = await waitForDone(app, id);
        expect(bodyOf(res).warnings).toHaveLength(1000);
        expect(bodyOf<ImportacionData>(res).data.importacion).toMatchObject({
            invalidas: 1500,
            avisosOmitidos: 500,
            agregados: 0
        });
    });

    it('una segunda importación en curso (aunque sea de otro evento) da 409 con la que corre', async () => {
        const app = newApp({ batchSize: 1 });
        const e1 = await newEvent(app);
        const e2 = await newEvent(app);
        const filas: Fila[] = Array.from({ length: 30 }, (_, i) => ({
            fila: i + 2,
            name: `${PREFIX} Lenta ${i}`,
            identidad: newIdentidad()[0]
        }));
        const first = await startImport(app, e1, filas);
        const second = await api(app).post(`${base(e2)}/importaciones`, {
            filas: [{ fila: 2, name: 'Nombre válido', identidad: newIdentidad()[0] }]
        });
        expect(second.status).toBe(409);
        expect(bodyOf(second)).toMatchObject({
            title: 'Importación en curso',
            message: 'Esperá a que termine la importación anterior.',
            data: { importacion: { id: first, eventoId: e1 } }
        });
        await waitForDone(app, first);
        const third = await startImport(app, e2, [
            { fila: 2, name: `${PREFIX} Tercera`, identidad: newIdentidad()[0] }
        ]);
        await waitForDone(app, third);
    });

    it('id desconocido: 404 JSON (stream y GET)', async () => {
        const app = newApp();
        const stream = await api(app).get('/api/participantes/importaciones/no-existe/eventos');
        expect(stream.status).toBe(404);
        expect(stream.headers['content-type']).toMatch(/json/);
        expect(bodyOf(stream).title).toBe('Importación no encontrada');
        expect((await api(app).get('/api/participantes/importaciones/no-existe')).status).toBe(404);
    });

    it('400 con 0 o 50.001 filas o con fila sin número', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const url = `${base(e)}/importaciones`;
        const empty = await api(app).post(url, { filas: [] });
        expect(empty.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(empty).data[0]?.path).toBe('filas');
        const many = await api(app).post(url, {
            filas: Array.from({ length: 50_001 }, (_, i) => ({ fila: i + 2, name: 'a', identidad: 'b' }))
        });
        expect(many.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(many).data[0]?.path).toBe('filas');
        expect((await api(app).post(url, {})).status).toBe(400);
        const noFila = await api(app).post(url, { filas: [{ name: 'x' }] });
        expect(bodyOf<{ path: string }[]>(noFila).data[0]?.path).toBe('filas.0.fila');
    });

    it('acepta ~5 MB de JSON (el límite global de 1 MB no la corta) y en otra ruta sigue cortando', async () => {
        const app = newApp();
        const e = await newEvent(app);
        const padding = 'a'.repeat(240); // nombre demasiado largo: todas las filas salen inválidas, sin tocar la base
        const filas: Fila[] = Array.from({ length: 20_000 }, (_, i) => ({
            fila: i + 2,
            name: padding,
            identidad: 'x'
        }));
        expect(Buffer.byteLength(JSON.stringify({ filas }))).toBeGreaterThan(4_500_000);
        const id = await startImport(app, e, filas);
        const done = await waitForDone(app, id);
        expect(bodyOf<ImportacionData>(done).data.importacion).toMatchObject({ total: 20_000, invalidas: 20_000 });

        const other = await api(app).post(base(e), { name: 'a'.repeat(2_000_000), identidad: 'b' });
        expect(other.status).toBe(413);
        expect(bodyOf(other).title).toBe('Solicitud demasiado grande');
        // Y pasados los 10 MB, la importación también corta.
        const tooBig = await api(app).post(`${base(e)}/importaciones`, {
            filas: [{ fila: 2, name: 'a'.repeat(11_000_000), identidad: 'b' }]
        });
        expect(tooBig.status).toBe(413);
    }, 30_000);
});
