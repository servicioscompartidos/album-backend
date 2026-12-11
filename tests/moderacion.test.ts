import { randomInt, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { eq, inArray, like } from 'drizzle-orm';
import type { Express } from 'express';
import sharp from 'sharp';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { contacts, eventParticipants, events } from '../src/modules/core/schema.js';
import { registerParticipante } from '../src/modules/core/service.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type { EventoData, ParticipanteEvento, ParticipanteEventoData } from '../src/modules/core/validators.js';
import { albumSubscriberCount } from '../src/modules/photos/album-changes.js';
import { albumChanges, photos } from '../src/modules/photos/schema.js';
import type {
    Foto,
    FotoAdminData,
    FotoData,
    ListarFotosAdminData,
    ListarFotosData
} from '../src/modules/photos/validators.js';
import { bodyOf } from './helpers.js';

/** Moderación y ZIP (feature 3, fase 3): lista del Admin, ocultar y mostrar, SSE del Admin y descarga del álbum. */

const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
const SLUG_PREFIX = `zzm-${RUN}`;
const PREFIX = `Zz${RUN}`;
const UPLOADS = path.resolve(process.env['UPLOADS_DIR'] ?? './uploads-test');
const usedIdentidades = new Set<string>();
const app: Express = createApp();
const adminCookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: randomUUID(), username: 'admin' }).token}`;

let server: Server;
let base = '';
beforeAll(async () => {
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

function newIdentidad(): string {
    let digits = '9';
    for (let i = 0; i < 12; i += 1) digits += String(randomInt(10));
    usedIdentidades.add(`${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`);
    return digits;
}
const formatIdentidad = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 8)}-${d.slice(8)}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let counter = 0;
async function newEvent(): Promise<{ id: string; slug: string }> {
    counter += 1;
    const res = await request(app)
        .post('/api/eventos')
        .set('Cookie', adminCookie)
        .send({ name: `${PREFIX} Evento ${counter}`, eventDate: '2027-01-15', slug: `${SLUG_PREFIX}-${counter}` });
    expect(res.status).toBe(201);
    const { evento } = bodyOf<EventoData>(res).data;
    return { id: evento.id, slug: evento.slug };
}

type Persona = { token: string; name: string; boleto: number };
async function persona(
    event: { id: string },
    name = `${PREFIX} Persona ${randomUUID().slice(0, 4)}`
): Promise<Persona> {
    const identidad = newIdentidad();
    const { token } = await registerParticipante({ name, identidad: formatIdentidad(identidad) });
    const add = await request(app)
        .post(`/api/eventos/${event.id}/participantes`)
        .set('Cookie', adminCookie)
        .send({ name, identidad });
    expect(add.status).toBe(201);
    const participante: ParticipanteEvento = bodyOf<ParticipanteEventoData>(add).data.participante;
    return { token, name, boleto: participante.boleto };
}

const jpeg = (color = '#3366cc') =>
    sharp({ create: { width: 120, height: 80, channels: 3, background: color } })
        .jpeg()
        .toBuffer();

async function subirOk(p: Persona, slug: string, descripcion?: string): Promise<Foto> {
    const req = request(app)
        .post(`/api/album/${slug}/fotos`)
        .set('X-Device-Token', p.token)
        .field('uploadId', randomUUID())
        .attach('foto', await jpeg(), 'foto.jpg');
    if (descripcion !== undefined) req.field('descripcion', descripcion);
    const res = await req;
    expect(res.status).toBe(201);
    return bodyOf<FotoData>(res).data.foto;
}

const admin = {
    get: (url: string) => request(app).get(url).set('Cookie', adminCookie),
    put: (url: string, body: object) => request(app).put(url).set('Cookie', adminCookie).send(body),
    del: (url: string) => request(app).delete(url).set('Cookie', adminCookie)
};

const setHidden = (id: string, oculta: boolean) => admin.put(`/api/fotos/${id}/visibilidad`, { oculta });

const binaryParser = (res: Response, callback: (error: Error | null, body: Buffer) => void): void => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
};

/* ------------------------------- Cliente SSE de pruebas ------------------------------- */

type SseEvent = { event: string; id: number; data: Record<string, unknown> };
type JsonError = { status: number; json: { title: string; message: string; data: unknown } };
type Stream = { status: 200; events: SseEvent[]; waitFor: (count: number) => Promise<SseEvent[]>; close: () => void };

async function openStream(url: string, headers: Record<string, string>): Promise<Stream | JsonError> {
    const controller = new AbortController();
    const res = await fetch(`${base}${url}`, { headers, signal: controller.signal });
    if (res.status !== 200 || res.body === null) {
        const json = (await res.json()) as JsonError['json'];
        controller.abort();
        return { status: res.status, json };
    }
    const events: SseEvent[] = [];
    const chunksOf = res.body as unknown as AsyncIterable<Uint8Array>;
    const decoder = new TextDecoder();
    let pending = '';
    void (async () => {
        try {
            for await (const value of chunksOf) {
                pending += decoder.decode(value, { stream: true });
                let index = pending.indexOf('\n\n');
                while (index !== -1) {
                    const lines = pending.slice(0, index).split('\n');
                    pending = pending.slice(index + 2);
                    const name = lines.find((l) => l.startsWith('event: '))?.slice(7);
                    const id = lines.find((l) => l.startsWith('id: '))?.slice(4);
                    const data = lines.find((l) => l.startsWith('data: '))?.slice(6);
                    if (name !== undefined && id !== undefined && data !== undefined) {
                        events.push({ event: name, id: Number(id), data: JSON.parse(data) as Record<string, unknown> });
                    }
                    index = pending.indexOf('\n\n');
                }
            }
        } catch {
            // cortado por el cliente
        }
    })();
    return {
        status: 200,
        events,
        async waitFor(count) {
            const until = Date.now() + 4000;
            while (events.length < count && Date.now() < until) await sleep(20);
            expect(events.length).toBeGreaterThanOrEqual(count);
            return events;
        },
        close: () => controller.abort()
    };
}

async function openOk(url: string, headers: Record<string, string>, eventId: string): Promise<Stream> {
    const before = albumSubscriberCount(eventId);
    const stream = await openStream(url, headers);
    if (stream.status !== 200) throw new Error(`El stream respondió ${stream.status}`);
    const until = Date.now() + 2000;
    while (albumSubscriberCount(eventId) <= before && Date.now() < until) await sleep(10);
    return stream as Stream;
}

const participantStream = (slug: string, token: string, eventId: string, lastEventId?: number) =>
    openOk(
        `/api/album/${slug}/eventos`,
        { 'X-Device-Token': token, ...(lastEventId === undefined ? {} : { 'Last-Event-ID': String(lastEventId) }) },
        eventId
    );
const adminStream = (eventId: string, lastEventId?: number) =>
    openOk(
        `/api/eventos/${eventId}/fotos/eventos`,
        { Cookie: adminCookie, ...(lastEventId === undefined ? {} : { 'Last-Event-ID': String(lastEventId) }) },
        eventId
    );

/* ------------------------------- Lector mínimo de ZIP ------------------------------- */

type ZipFile = { name: string; method: number; data: Buffer };

/** Lee el directorio central de un ZIP (sin zip64): nombre, método y bytes de cada entrada, en el orden del archivo. */
function readZip(buffer: Buffer): ZipFile[] {
    let eocd = buffer.length - 22;
    while (eocd >= 0 && buffer.readUInt32LE(eocd) !== 0x06054b50) eocd -= 1;
    if (eocd < 0) throw new Error('No es un ZIP: falta el fin del directorio central');
    const total = buffer.readUInt16LE(eocd + 10);
    let pos = buffer.readUInt32LE(eocd + 16);
    const files: ZipFile[] = [];
    for (let i = 0; i < total; i += 1) {
        if (buffer.readUInt32LE(pos) !== 0x02014b50) throw new Error('Entrada del directorio central inválida');
        const method = buffer.readUInt16LE(pos + 10);
        const size = buffer.readUInt32LE(pos + 20);
        const nameLength = buffer.readUInt16LE(pos + 28);
        const extraLength = buffer.readUInt16LE(pos + 30);
        const commentLength = buffer.readUInt16LE(pos + 32);
        const localOffset = buffer.readUInt32LE(pos + 42);
        const name = buffer.subarray(pos + 46, pos + 46 + nameLength).toString('utf8');
        const localNameLength = buffer.readUInt16LE(localOffset + 26);
        const localExtraLength = buffer.readUInt16LE(localOffset + 28);
        const start = localOffset + 30 + localNameLength + localExtraLength;
        files.push({ name, method, data: buffer.subarray(start, start + size) });
        pos += 46 + nameLength + extraLength + commentLength;
    }
    return files;
}

const downloadZip = (eventId: string) =>
    request(app).get(`/api/eventos/${eventId}/fotos/zip`).set('Cookie', adminCookie).buffer(true).parse(binaryParser);

afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    const mine = await db
        .select({ id: events.id })
        .from(events)
        .where(like(events.slug, `${SLUG_PREFIX}-%`));
    const ids = mine.map((row) => row.id);
    if (ids.length > 0) {
        await db.delete(photos).where(inArray(photos.eventId, ids));
        await db.delete(albumChanges).where(inArray(albumChanges.eventId, ids));
        await db.delete(eventParticipants).where(inArray(eventParticipants.eventId, ids));
        await db.delete(events).where(inArray(events.id, ids));
        for (const id of ids) await rm(path.resolve(UPLOADS, `fotos/${id}`), { recursive: true, force: true });
    }
    if (usedIdentidades.size > 0) await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
    await closeDb();
});

/* ------------------------------- Lista del Admin ------------------------------- */

describe('GET /api/eventos/:eventoId/fotos', () => {
    const lista = async (eventId: string, query = '') => {
        const res = await admin.get(`/api/eventos/${eventId}/fotos${query === '' ? '' : `?${query}`}`);
        expect(res.status).toBe(200);
        return bodyOf<ListarFotosAdminData>(res).data;
    };

    it('estados, resumen, autor con boleto y cursor de punta a punta', async () => {
        const e = await newEvent();
        const ana = await persona(e, `${PREFIX} Ana Torres`);
        const luis = await persona(e, `${PREFIX} Luis Mena`);
        const subidas: Foto[] = [];
        for (let i = 0; i < 5; i += 1) subidas.push(await subirOk(i % 2 === 0 ? ana : luis, e.slug));
        const [f0, f1, f2, f3, f4] = subidas;
        if (f1 === undefined || f3 === undefined || f0 === undefined || f2 === undefined || f4 === undefined) {
            throw new Error('faltan fotos');
        }
        expect((await setHidden(f1.id, true)).status).toBe(200);
        expect((await setHidden(f3.id, true)).status).toBe(200);

        const todas = await lista(e.id);
        expect(todas.resumen).toEqual({ total: 5, visibles: 3, ocultas: 2 });
        expect(todas.fotos.map((f) => f.id)).toEqual([f4, f3, f2, f1, f0].map((f) => f.id));
        expect(todas.fotos[0]).toMatchObject({
            oculta: false,
            ocultaEn: null,
            autor: { nombre: ana.name, boleto: ana.boleto }
        });
        expect(todas.fotos[1]).toMatchObject({
            oculta: true,
            autor: { nombre: luis.name, boleto: luis.boleto }
        });
        expect(typeof todas.fotos[1]?.ocultaEn).toBe('string');
        expect(todas.siguienteCursor).toBeNull();
        expect(todas.ultimoCambio).toBeGreaterThan(0);

        const visibles = await lista(e.id, 'estado=visibles');
        expect(visibles.fotos.map((f) => f.id)).toEqual([f4.id, f2.id, f0.id]);
        expect(visibles.resumen).toEqual({ total: 5, visibles: 3, ocultas: 2 });
        const ocultas = await lista(e.id, 'estado=ocultas');
        expect(ocultas.fotos.map((f) => f.id)).toEqual([f3.id, f1.id]);
        expect(ocultas.fotos.every((f) => f.oculta)).toBe(true);

        const ids: string[] = [];
        let cursor: string | null = null;
        let pages = 0;
        do {
            const data: ListarFotosAdminData = await lista(
                e.id,
                `limite=2${cursor === null ? '' : `&cursor=${cursor}`}`
            );
            ids.push(...data.fotos.map((f) => f.id));
            cursor = data.siguienteCursor;
            pages += 1;
        } while (cursor !== null && pages < 10);
        expect(pages).toBe(3);
        expect(ids).toEqual(todas.fotos.map((f) => f.id));
    });

    it('evento vacío, 400, 404 y 401', async () => {
        const e = await newEvent();
        const vacio = await lista(e.id);
        expect(vacio).toMatchObject({
            fotos: [],
            siguienteCursor: null,
            resumen: { total: 0, visibles: 0, ocultas: 0 }
        });

        for (const [query, field] of [
            ['estado=otras', 'estado'],
            ['limite=0', 'limite'],
            ['limite=101', 'limite'],
            ['cursor=xx', 'cursor']
        ] as const) {
            const res = await admin.get(`/api/eventos/${e.id}/fotos?${query}`);
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe(field);
        }
        expect((await admin.get(`/api/eventos/${e.id}/fotos?limite=100`)).status).toBe(200);
        expect((await admin.get('/api/eventos/no-es-uuid/fotos')).status).toBe(400);

        const missing = await admin.get(`/api/eventos/${randomUUID()}/fotos`);
        expect(missing.status).toBe(404);
        expect(bodyOf(missing)).toMatchObject({
            title: 'Evento no encontrado',
            message: 'Puede que lo hayan eliminado. Actualizá la lista.',
            data: null
        });
        const noAuth = await request(app).get(`/api/eventos/${e.id}/fotos`);
        expect(noAuth.status).toBe(401);
        expect(bodyOf(noAuth).title).toBe('Sesión expirada');
    });
});

/* ------------------------------- Visibilidad ------------------------------- */

describe('PUT /api/fotos/:fotoId/visibilidad', () => {
    it('ocultar y mostrar publican en los dos canales; repetir no publica; el participante ya no la ve', async () => {
        const e = await newEvent();
        const autor = await persona(e);
        const otro = await persona(e);
        const foto = await subirOk(autor, e.slug);
        const vecina = await subirOk(otro, e.slug);

        const sp = await participantStream(e.slug, otro.token, e.id);
        const sa = await adminStream(e.id);
        try {
            const hide = await setHidden(foto.id, true);
            expect(hide.status).toBe(200);
            expect(bodyOf<FotoAdminData>(hide)).toMatchObject({
                title: 'Foto oculta',
                message: 'La foto ya no se ve en el álbum.',
                data: { foto: { id: foto.id, oculta: true, autor: { nombre: autor.name, boleto: autor.boleto } } }
            });
            // Repetir el mismo estado responde igual y no publica.
            const again = await setHidden(foto.id, true);
            expect(again.status).toBe(200);
            expect(bodyOf<FotoAdminData>(again).data.foto.ocultaEn).toBe(
                bodyOf<FotoAdminData>(hide).data.foto.ocultaEn
            );

            const show = await setHidden(foto.id, false);
            expect(show.status).toBe(200);
            expect(bodyOf<FotoAdminData>(show)).toMatchObject({
                title: 'Foto visible',
                message: 'La foto vuelve a verse en el álbum.',
                data: { foto: { oculta: false, ocultaEn: null } }
            });
            expect((await setHidden(foto.id, false)).status).toBe(200);
            expect((await setHidden(foto.id, true)).status).toBe(200);

            const forParticipant = await sp.waitFor(3);
            await sleep(150);
            expect(sp.events.map((ev) => ev.event)).toEqual(['foto-oculta', 'foto-visible', 'foto-oculta']);
            expect(forParticipant[0]?.data).toEqual({ id: foto.id, total: 1 });
            expect(forParticipant[1]?.data).toMatchObject({ foto: { id: foto.id }, total: 2 });
            expect(forParticipant[2]?.data).toEqual({ id: foto.id, total: 1 });

            const forAdmin = await sa.waitFor(3);
            await sleep(150);
            expect(sa.events.map((ev) => ev.event)).toEqual(['foto-oculta', 'foto-visible', 'foto-oculta']);
            expect(forAdmin[0]?.data).toMatchObject({
                foto: { id: foto.id, oculta: true, autor: { boleto: autor.boleto } },
                resumen: { total: 2, visibles: 1, ocultas: 1 }
            });
            expect(forAdmin[1]?.data).toMatchObject({
                foto: { id: foto.id, oculta: false },
                resumen: { total: 2, visibles: 2, ocultas: 0 }
            });
            expect(forAdmin.map((ev) => ev.id)).toEqual(forParticipant.map((ev) => ev.id));
        } finally {
            sp.close();
            sa.close();
        }

        // Oculta: fuera del álbum, del total, del detalle y de las vecinas.
        const album = await request(app).get(`/api/album/${e.slug}/fotos`).set('X-Device-Token', otro.token);
        expect(bodyOf<ListarFotosData>(album).data).toMatchObject({ total: 1 });
        expect(bodyOf<ListarFotosData>(album).data.fotos.map((f) => f.id)).toEqual([vecina.id]);
        const detail = await request(app).get(`/api/fotos/${foto.id}`).set('X-Device-Token', autor.token);
        expect(detail.status).toBe(404);
        expect(bodyOf(detail).title).toBe('Foto no disponible');
        const detailVecina = await request(app).get(`/api/fotos/${vecina.id}`).set('X-Device-Token', otro.token);
        expect(bodyOf<{ anteriorId: string | null; siguienteId: string | null }>(detailVecina).data).toMatchObject({
            anteriorId: null,
            siguienteId: null
        });
    });

    it('imagen, miniatura y QR de una oculta: 404 al público (también al autor) y 200 al Admin sin caché', async () => {
        const e = await newEvent();
        const autor = await persona(e);
        const foto = await subirOk(autor, e.slug);
        await setHidden(foto.id, true);

        for (const url of [foto.urls.imagen, foto.urls.miniatura, `/api/fotos/${foto.id}/qr?formato=svg`]) {
            const publico = await request(app).get(url);
            expect(publico.status).toBe(404);
            expect(bodyOf(publico).title).toBe('Foto no encontrada');
            const delAutor = await request(app).get(url).set('X-Device-Token', autor.token);
            expect(delAutor.status).toBe(404);

            const delAdmin = await request(app).get(url).set('Cookie', adminCookie).buffer(true).parse(binaryParser);
            expect(delAdmin.status).toBe(200);
            expect(delAdmin.headers['cache-control']).toBe('private, no-store');
        }

        await setHidden(foto.id, false);
        const visible = await request(app).get(foto.urls.miniatura);
        expect(visible.status).toBe(200);
        expect(visible.headers['cache-control']).toBe('private, max-age=3600');
        const conCookie = await request(app).get(foto.urls.miniatura).set('Cookie', adminCookie);
        expect(conCookie.headers['cache-control']).toBe('private, max-age=3600');
    });

    it('404, 400 y 401', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);

        const missing = await setHidden(randomUUID(), true);
        expect(missing.status).toBe(404);
        expect(bodyOf(missing)).toMatchObject({
            title: 'Foto no encontrada',
            message: 'Puede que la hayan eliminado.',
            data: null
        });
        const badId = await setHidden('no-es-uuid', true);
        expect(badId.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(badId).data[0]?.path).toBe('fotoId');
        for (const body of [{}, { oculta: 'si' }, { oculta: 1 }]) {
            const res = await admin.put(`/api/fotos/${foto.id}/visibilidad`, body);
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('oculta');
        }
        const noAuth = await request(app).put(`/api/fotos/${foto.id}/visibilidad`).send({ oculta: true });
        expect(noAuth.status).toBe(401);
        const withParticipant = await request(app)
            .put(`/api/fotos/${foto.id}/visibilidad`)
            .set('X-Device-Token', p.token)
            .send({ oculta: true });
        expect(withParticipant.status).toBe(401);
        const [row] = await db.select().from(photos).where(eq(photos.id, foto.id));
        expect(row?.hiddenAt).toBeNull();
    });
});

/* ------------------------------- SSE del Admin ------------------------------- */

describe('GET /api/eventos/:eventoId/fotos/eventos (SSE del Admin)', () => {
    it('401 sin cookie, 404 sin evento y 400 con ids o desde inválidos, en JSON antes del stream', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const before = albumSubscriberCount();
        let r = await openStream(`/api/eventos/${e.id}/fotos/eventos`, {});
        expect(r).toMatchObject({ status: 401, json: { title: 'Sesión expirada' } });
        r = await openStream(`/api/eventos/${e.id}/fotos/eventos`, { 'X-Device-Token': p.token });
        expect(r.status).toBe(401);
        r = await openStream(`/api/eventos/${randomUUID()}/fotos/eventos`, { Cookie: adminCookie });
        expect(r).toMatchObject({ status: 404, json: { title: 'Evento no encontrado' } });
        r = await openStream('/api/eventos/no-es-uuid/fotos/eventos', { Cookie: adminCookie });
        expect(r.status).toBe(400);
        r = await openStream(`/api/eventos/${e.id}/fotos/eventos?desde=abc`, { Cookie: adminCookie });
        expect(r.status).toBe(400);
        expect(albumSubscriberCount()).toBe(before);
    });

    it('foto-nueva, foto-actualizada y foto-eliminada llevan FotoAdmin y resumen', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const stream = await adminStream(e.id);
        try {
            const foto = await subirOk(p, e.slug);
            const patch = await request(app)
                .patch(`/api/album/${e.slug}/fotos/${foto.id}`)
                .set('X-Device-Token', p.token)
                .send({ descripcion: 'Editada' });
            expect(patch.status).toBe(200);
            expect((await admin.del(`/api/fotos/${foto.id}`)).status).toBe(200);

            const got = await stream.waitFor(3);
            expect(got.map((ev) => ev.event)).toEqual(['foto-nueva', 'foto-actualizada', 'foto-eliminada']);
            expect(got[0]?.data).toMatchObject({
                foto: { id: foto.id, oculta: false, autor: { nombre: p.name, boleto: p.boleto } },
                resumen: { total: 1, visibles: 1, ocultas: 0 }
            });
            expect(got[1]?.data).toMatchObject({ foto: { descripcion: 'Editada' } });
            expect(got[2]?.data).toEqual({ id: foto.id, resumen: { total: 0, visibles: 0, ocultas: 0 } });
            expect(got[0]).not.toHaveProperty('data.total');
        } finally {
            stream.close();
        }
    });

    it('Last-Event-ID reenvía en orden con FotoAdmin (la oculta incluida); reset con un id futuro', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const a = await subirOk(p, e.slug);
        const b = await subirOk(p, e.slug);
        await setHidden(b.id, true);
        const ids = (await db.select().from(albumChanges).where(eq(albumChanges.eventId, e.id)))
            .map((r) => r.id)
            .sort((x, y) => x - y);
        expect(ids).toHaveLength(3);

        const replay = await adminStream(e.id, ids[0] ?? 0);
        const future = await adminStream(e.id, 999_999_999_999);
        try {
            const got = await replay.waitFor(2);
            expect(got.map((ev) => [ev.event, ev.id])).toEqual([
                ['foto-nueva', ids[1]],
                ['foto-oculta', ids[2]]
            ]);
            // El `foto-nueva` de una foto que hoy está oculta llega con `oculta: true` (el Admin sí la ve).
            // El `resumen` es el del momento de cada cambio: al subirse, las dos eran visibles; al ocultarse, una oculta.
            expect(got[0]?.data).toMatchObject({
                foto: { id: b.id, oculta: true },
                resumen: { total: 2, visibles: 2, ocultas: 0 }
            });
            expect(got[1]?.data).toMatchObject({
                foto: { id: b.id, oculta: true },
                resumen: { total: 2, visibles: 1, ocultas: 1 }
            });
            expect(a.id).not.toBe(b.id);

            const reset = await future.waitFor(1);
            expect(reset[0]).toMatchObject({ event: 'reset', id: ids[2], data: { ultimoCambio: ids[2] } });
        } finally {
            replay.close();
            future.close();
        }
    });

    it('la suscripción del Admin se borra al cortar', async () => {
        const e = await newEvent();
        const s = await adminStream(e.id);
        expect(albumSubscriberCount(e.id)).toBe(1);
        s.close();
        const until = Date.now() + 3000;
        while (albumSubscriberCount(e.id) > 0 && Date.now() < until) await sleep(20);
        expect(albumSubscriberCount(e.id)).toBe(0);
    });
});

/* ------------------------------- ZIP ------------------------------- */

describe('GET /api/eventos/:eventoId/fotos/zip', () => {
    it('lleva solo las visibles, de la más vieja a la más nueva, sin comprimir, con fotos.csv', async () => {
        const e = await newEvent();
        const ana = await persona(e, `${PREFIX} Ana, "la Torres"`);
        const luis = await persona(e, `${PREFIX} Luis Mena`);
        const f1 = await subirOk(ana, e.slug, '=SUMA(1;1)');
        const f2 = await subirOk(luis, e.slug, 'Con, coma\ny salto');
        const f3 = await subirOk(luis, e.slug);
        const f4 = await subirOk(ana, e.slug, 'La última');
        await setHidden(f3.id, true);

        const res = await downloadZip(e.id);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('application/zip');
        expect(res.headers['content-disposition']).toBe(`attachment; filename="${e.slug}-fotos.zip"`);

        const files = readZip(res.body as Buffer);
        expect(files.every((f) => f.method === 0)).toBe(true);
        const t = (n: number) => String(n).padStart(3, '0');
        expect(files.map((f) => f.name).sort()).toEqual(
            [
                'fotos.csv',
                `0001-${t(ana.boleto)}-${f1.id.slice(0, 8)}.jpg`,
                `0002-${t(luis.boleto)}-${f2.id.slice(0, 8)}.jpg`,
                `0003-${t(ana.boleto)}-${f4.id.slice(0, 8)}.jpg`
            ].sort()
        );
        expect(files.map((f) => f.name).join()).not.toContain(f3.id.slice(0, 8));

        // Cada imagen es la que se subió (JPEG válido) y no está recomprimida: tiene los bytes del archivo del álbum.
        const first = files.find((f) => f.name.startsWith('0001-'));
        expect(first).toBeDefined();
        expect((await sharp(first?.data).metadata()).format).toBe('jpeg');
        const served = await request(app).get(f1.urls.imagen).buffer(true).parse(binaryParser);
        expect((served.body as Buffer).equals(first?.data ?? Buffer.alloc(0))).toBe(true);

        const csv = files.find((f) => f.name === 'fotos.csv')?.data.toString('utf8') ?? '';
        expect(csv.startsWith('﻿archivo,autor,boleto,descripcion,subida,nota\r\n')).toBe(true);
        const lines = csv.slice(1).split('\r\n');
        expect(lines[1]).toBe(
            `0001-${t(ana.boleto)}-${f1.id.slice(0, 8)}.jpg,"${PREFIX} Ana, ""la Torres""",${ana.boleto},'=SUMA(1;1),${f1.createdAt},`
        );
        expect(csv).toContain(`"Con, coma\ny salto"`);
        expect(csv).toContain(`La última`);
        expect(lines.filter((l) => l.includes('.jpg')).length).toBe(3);
    });

    it('un archivo que falta no corta el ZIP y queda anotado en el CSV', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const f1 = await subirOk(p, e.slug);
        const f2 = await subirOk(p, e.slug);
        const f3 = await subirOk(p, e.slug);
        const [row] = await db.select().from(photos).where(eq(photos.id, f2.id));
        await rm(path.resolve(UPLOADS, row?.imagePath ?? ''));

        const res = await downloadZip(e.id);
        expect(res.status).toBe(200);
        const files = readZip(res.body as Buffer);
        const names = files.map((f) => f.name);
        expect(names).toHaveLength(3);
        expect(names.some((n) => n.includes(f1.id.slice(0, 8)))).toBe(true);
        expect(names.some((n) => n.includes(f3.id.slice(0, 8)))).toBe(true);
        expect(names.some((n) => n.includes(f2.id.slice(0, 8)))).toBe(false);
        const csv = files.find((f) => f.name === 'fotos.csv')?.data.toString('utf8') ?? '';
        const missingLine = csv.split('\r\n').find((l) => l.includes(f2.id.slice(0, 8)));
        expect(missingLine?.endsWith(',falta el archivo')).toBe(true);
        expect(csv.split('\r\n').filter((l) => l.endsWith('falta el archivo'))).toHaveLength(1);
    });

    it('409 sin fotos visibles, 404, 400 y 401', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const conflict = {
            title: 'No hay fotos para descargar',
            message: 'El álbum todavía no tiene fotos visibles.',
            data: null
        };
        const empty = await admin.get(`/api/eventos/${e.id}/fotos/zip`);
        expect(empty.status).toBe(409);
        expect(bodyOf(empty)).toMatchObject(conflict);

        const foto = await subirOk(p, e.slug);
        await setHidden(foto.id, true);
        const onlyHidden = await admin.get(`/api/eventos/${e.id}/fotos/zip`);
        expect(onlyHidden.status).toBe(409);
        expect(bodyOf(onlyHidden)).toMatchObject(conflict);

        const missing = await admin.get(`/api/eventos/${randomUUID()}/fotos/zip`);
        expect(missing.status).toBe(404);
        expect(bodyOf(missing).title).toBe('Evento no encontrado');
        expect((await admin.get('/api/eventos/no-es-uuid/fotos/zip')).status).toBe(400);
        expect((await request(app).get(`/api/eventos/${e.id}/fotos/zip`)).status).toBe(401);
        expect((await request(app).get(`/api/eventos/${e.id}/fotos/zip`).set('X-Device-Token', p.token)).status).toBe(
            401
        );
    });
});

describe('DELETE /api/fotos/:fotoId', () => {
    it('sigue publicando foto-eliminada en el canal del participante y en el del Admin', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);
        const sp = await participantStream(e.slug, p.token, e.id);
        const sa = await adminStream(e.id);
        try {
            expect((await admin.del(`/api/fotos/${foto.id}`)).status).toBe(200);
            expect((await sp.waitFor(1))[0]).toMatchObject({
                event: 'foto-eliminada',
                data: { id: foto.id, total: 0 }
            });
            expect((await sa.waitFor(1))[0]).toMatchObject({ event: 'foto-eliminada', data: { id: foto.id } });
        } finally {
            sp.close();
            sa.close();
        }
    });
});
