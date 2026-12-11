import { randomInt, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { and, asc, desc, eq, inArray, isNull, like } from 'drizzle-orm';
import type { Express } from 'express';
import sharp from 'sharp';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { contacts, eventParticipants, events } from '../src/modules/core/schema.js';
import { registerParticipante } from '../src/modules/core/service.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type { EventoData } from '../src/modules/core/validators.js';
import {
    albumSubscriberCount,
    loadReplay,
    publishAlbumChange,
    purgeOldChanges
} from '../src/modules/photos/album-changes.js';
import { albumChanges, photos } from '../src/modules/photos/schema.js';
import type { DetalleFotoData, Foto, FotoData, ListarFotosData } from '../src/modules/photos/validators.js';
import { bodyOf } from './helpers.js';

/** Álbum en tiempo real (feature 3, fase 2): lista con cursor, detalle, descarga, QR y el canal SSE. */

const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
const SLUG_PREFIX = `zza-${RUN}`;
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

type Persona = { token: string; name: string };
async function persona(event?: { id: string }): Promise<Persona> {
    const identidad = newIdentidad();
    const name = `${PREFIX} Persona ${randomUUID().slice(0, 4)}`;
    const { token } = await registerParticipante({ name, identidad: formatIdentidad(identidad) });
    if (event !== undefined) {
        const add = await request(app)
            .post(`/api/eventos/${event.id}/participantes`)
            .set('Cookie', adminCookie)
            .send({ name, identidad });
        expect(add.status).toBe(201);
    }
    return { token, name };
}

const jpeg = (color = '#3366cc') =>
    sharp({ create: { width: 120, height: 80, channels: 3, background: color } })
        .jpeg()
        .toBuffer();

/** Sube una foto y devuelve la respuesta (el `uploadId` puede repetirse para probar el reintento). */
async function subir(p: Persona, slug: string, uploadId: string = randomUUID(), descripcion?: string) {
    const req = request(app)
        .post(`/api/album/${slug}/fotos`)
        .set('X-Device-Token', p.token)
        .field('uploadId', uploadId)
        .attach('foto', await jpeg(), 'foto.jpg');
    if (descripcion !== undefined) req.field('descripcion', descripcion);
    return req;
}

async function subirOk(p: Persona, slug: string, descripcion?: string): Promise<Foto> {
    const res = await subir(p, slug, randomUUID(), descripcion);
    expect(res.status).toBe(201);
    return bodyOf<FotoData>(res).data.foto;
}

const get = (url: string, token: string | null) => {
    const req = request(app).get(url);
    return token === null ? req : req.set('X-Device-Token', token);
};

const listar = async (p: Persona, slug: string, query = '') => {
    const res = await get(`/api/album/${slug}/fotos${query === '' ? '' : `?${query}`}`, p.token);
    expect(res.status).toBe(200);
    return bodyOf<ListarFotosData>(res).data;
};

const hide = (id: string) => db.update(photos).set({ hiddenAt: new Date() }).where(eq(photos.id, id));

const lastChangeIds = async (eventId: string) =>
    (await db.select().from(albumChanges).where(eq(albumChanges.eventId, eventId)).orderBy(asc(albumChanges.id))).map(
        (row) => row.id
    );

/** Junta el cuerpo de la respuesta en un Buffer (supertest solo lo guarda para tipos de texto). */
const binaryParser = (res: Response, callback: (error: Error | null, body: Buffer) => void): void => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------- Cliente SSE de pruebas ------------------------------- */

type SseEvent = { event: string; id: number; data: Record<string, unknown> };
type JsonError = { status: number; json: { title: string; message: string; data: unknown } };

type Stream = {
    status: 200;
    events: SseEvent[];
    raw: () => string;
    waitFor: (count: number, ms?: number) => Promise<SseEvent[]>;
    close: () => void;
};

/** Abre el stream con `fetch` (como lo va a hacer el frontend): 200 → `Stream`; otro status → el JSON del error. */
async function openStream(
    slug: string,
    token: string | null,
    opts: { lastEventId?: string | number; query?: string } = {}
): Promise<Stream | JsonError> {
    const controller = new AbortController();
    const headers: Record<string, string> = {};
    if (token !== null) headers['X-Device-Token'] = token;
    if (opts.lastEventId !== undefined) headers['Last-Event-ID'] = String(opts.lastEventId);
    const res = await fetch(`${base}/api/album/${slug}/eventos${opts.query ?? ''}`, {
        headers,
        signal: controller.signal
    });
    if (res.status !== 200 || res.body === null) {
        const json = (await res.json()) as JsonError['json'];
        controller.abort();
        return { status: res.status, json };
    }

    const events: SseEvent[] = [];
    let raw = '';
    const chunksOf = res.body as unknown as AsyncIterable<Uint8Array>;
    const decoder = new TextDecoder();
    let pending = '';
    void (async () => {
        try {
            for await (const value of chunksOf) {
                const text = decoder.decode(value, { stream: true });
                raw += text;
                pending += text;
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
        raw: () => raw,
        async waitFor(count, ms = 4000) {
            const until = Date.now() + ms;
            while (events.length < count && Date.now() < until) await sleep(20);
            expect(events.length).toBeGreaterThanOrEqual(count);
            return events;
        },
        close: () => controller.abort()
    };
}

/** Abre el stream esperando un 200 y espera a que el servidor haya registrado la suscripción. */
async function openOk(slug: string, token: string, eventId: string, opts: Parameters<typeof openStream>[2] = {}) {
    const before = albumSubscriberCount(eventId);
    const stream = await openStream(slug, token, opts);
    if (stream.status !== 200) throw new Error(`El stream respondió ${stream.status}`);
    const until = Date.now() + 2000;
    while (albumSubscriberCount(eventId) <= before && Date.now() < until) await sleep(10);
    return stream as Stream;
}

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

/* ------------------------------- Lista ------------------------------- */

describe('GET /api/album/:slug/fotos', () => {
    it('vacío: sin fotos, sin cursor y con total 0', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const data = await listar(p, e.slug);
        expect(data).toMatchObject({ fotos: [], siguienteCursor: null, total: 0 });
        expect(data.ultimoCambio).toBeGreaterThanOrEqual(0);
    });

    it('orden, limite, cursor de punta a punta, ocultas excluidas, total y ultimoCambio', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const q = await persona(e);
        const subidas: Foto[] = [];
        for (let i = 0; i < 6; i += 1) subidas.push(await subirOk(i % 2 === 0 ? p : q, e.slug, `foto ${i}`));
        const oculta = subidas[2];
        if (oculta === undefined) throw new Error('falta la foto');
        await hide(oculta.id);

        const esperado = (
            await db
                .select({ id: photos.id })
                .from(photos)
                .where(and(eq(photos.eventId, e.id), isNull(photos.hiddenAt)))
                .orderBy(desc(photos.createdAt), desc(photos.id))
        ).map((row) => row.id);
        expect(esperado).toHaveLength(5);

        const ids: string[] = [];
        let cursor: string | null = null;
        let pages = 0;
        do {
            const data: ListarFotosData = await listar(
                p,
                e.slug,
                `limite=2${cursor === null ? '' : `&cursor=${cursor}`}`
            );
            expect(data.total).toBe(5);
            expect(data.fotos.length).toBeLessThanOrEqual(2);
            ids.push(...data.fotos.map((f) => f.id));
            cursor = data.siguienteCursor;
            pages += 1;
        } while (cursor !== null && pages < 10);
        expect(pages).toBe(3);
        expect(ids).toEqual(esperado);
        expect(ids).not.toContain(oculta.id);

        const first = await listar(p, e.slug);
        expect(first.fotos.map((f) => f.id)).toEqual(esperado);
        expect(first.fotos[0]).toMatchObject({ autor: { nombre: expect.stringContaining(PREFIX) as string } });
        expect(first.ultimoCambio).toBe((await lastChangeIds(e.id)).at(-1));
        // Una página que justo agota las fotos no deja cursor.
        expect((await listar(p, e.slug, 'limite=5')).siguienteCursor).toBeNull();
    });

    it('el cursor es estable aunque lleguen fotos nuevas entre página y página', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const originales: Foto[] = [];
        for (let i = 0; i < 6; i += 1) originales.push(await subirOk(p, e.slug));
        const esperado = [...originales].reverse().map((f) => f.id);

        const page1 = await listar(p, e.slug, 'limite=2');
        const nuevas = [await subirOk(p, e.slug), await subirOk(p, e.slug)];
        const page2 = await listar(p, e.slug, `limite=2&cursor=${page1.siguienteCursor}`);
        nuevas.push(await subirOk(p, e.slug));
        const page3 = await listar(p, e.slug, `limite=2&cursor=${page2.siguienteCursor}`);

        const ids = [...page1.fotos, ...page2.fotos, ...page3.fotos].map((f) => f.id);
        expect(ids).toEqual(esperado);
        expect(page3.siguienteCursor).toBeNull();
        for (const n of nuevas) expect(ids).not.toContain(n.id);
        expect(page3.total).toBe(9);
    });

    it('400 con cursor y limite inválidos; 401, 403 y 404 de la entrada', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const outsider = await persona();
        for (const cursor of ['xx', 'a'.repeat(300), Buffer.from('hola|mundo').toString('base64url')]) {
            const res = await get(`/api/album/${e.slug}/fotos?cursor=${cursor}`, p.token);
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string; message: string }[]>(res).data).toEqual([
                { path: 'cursor', message: 'El cursor no es válido.' }
            ]);
        }
        for (const limite of ['0', '61', 'abc', '1.5']) {
            const res = await get(`/api/album/${e.slug}/fotos?limite=${limite}`, p.token);
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('limite');
        }
        expect((await get(`/api/album/${e.slug}/fotos?limite=60`, p.token)).status).toBe(200);
        expect((await get(`/api/album/${e.slug}/fotos`, null)).status).toBe(401);
        const noList = await get(`/api/album/${e.slug}/fotos`, outsider.token);
        expect(noList.status).toBe(403);
        expect(bodyOf(noList).title).toBe('No estás en la lista');
        const noEvent = await get(`/api/album/${SLUG_PREFIX}-no-existe/fotos`, p.token);
        expect(noEvent.status).toBe(404);
        expect(bodyOf(noEvent).title).toBe('Evento no disponible');
    });
});

/* ------------------------------- Detalle ------------------------------- */

describe('GET /api/fotos/:fotoId', () => {
    const detalle = async (p: Persona, id: string) => {
        const res = await get(`/api/fotos/${id}`, p.token);
        expect(res.status).toBe(200);
        return bodyOf<DetalleFotoData>(res).data;
    };

    it('vecinas (primera, del medio, última, saltando ocultas), evento y esMia', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const q = await persona(e);
        const viejo = await subirOk(p, e.slug);
        const medio = await subirOk(q, e.slug);
        const nuevo = await subirOk(p, e.slug);

        const dNuevo = await detalle(p, nuevo.id);
        expect(dNuevo).toMatchObject({ anteriorId: null, siguienteId: medio.id, esMia: true });
        expect(dNuevo.foto).toEqual(nuevo);
        expect(dNuevo.evento).toMatchObject({ slug: e.slug, eventDate: '2027-01-15' });
        expect(dNuevo.evento.name).toContain(PREFIX);
        expect(await detalle(p, medio.id)).toMatchObject({ anteriorId: nuevo.id, siguienteId: viejo.id, esMia: false });
        expect(await detalle(p, viejo.id)).toMatchObject({ anteriorId: medio.id, siguienteId: null, esMia: true });
        expect(await detalle(q, medio.id)).toMatchObject({ esMia: true });

        await hide(medio.id);
        expect(await detalle(p, nuevo.id)).toMatchObject({ siguienteId: viejo.id });
        expect(await detalle(p, viejo.id)).toMatchObject({ anteriorId: nuevo.id });
    });

    it('404 si está oculta, no existe o el id no es UUID; 403 de otro evento; 401', async () => {
        const e = await newEvent();
        const other = await newEvent();
        const p = await persona(e);
        const stranger = await persona(other);
        const foto = await subirOk(p, e.slug);

        const res403 = await get(`/api/fotos/${foto.id}`, stranger.token);
        expect(res403.status).toBe(403);
        expect(bodyOf(res403)).toMatchObject({ title: 'No estás en la lista', data: null });
        expect((await get(`/api/fotos/${foto.id}`, null)).status).toBe(401);

        await hide(foto.id);
        for (const id of [foto.id, randomUUID(), 'no-es-uuid']) {
            const res = await get(`/api/fotos/${id}`, p.token);
            expect(res.status).toBe(404);
            expect(bodyOf(res)).toMatchObject({
                title: 'Foto no disponible',
                message: 'Esta foto ya no está disponible.',
                data: null
            });
        }
    });
});

/* ------------------------------- Descarga y QR ------------------------------- */

describe('descarga y QR', () => {
    it('imagen?descargar=1 trae Content-Disposition con el slug y 8 del id', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);
        const res = await request(app).get(`${foto.urls.imagen}?descargar=1`);
        expect(res.status).toBe(200);
        expect(res.headers['content-disposition']).toBe(`attachment; filename="${e.slug}-${foto.id.slice(0, 8)}.jpg"`);
        expect(res.headers['content-type']).toBe('image/jpeg');
        const plain = await request(app).get(foto.urls.imagen);
        expect(plain.status).toBe(200);
        expect(plain.headers['content-disposition']).toBeUndefined();
        const thumb = await request(app).get(`${foto.urls.miniatura}?descargar=1`);
        expect(thumb.headers['content-disposition']).toBeUndefined();
    });

    it('QR en SVG y PNG, inline; una oculta da 404; formato inválido 400', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);

        const svg = await request(app).get(`/api/fotos/${foto.id}/qr?formato=svg`).buffer(true).parse(binaryParser);
        expect(svg.status).toBe(200);
        expect(svg.headers['content-type']).toContain('image/svg+xml');
        expect(svg.headers['content-disposition']).toBe('inline');
        expect((svg.body as Buffer).toString('utf8')).toContain('<svg');

        const png = await request(app).get(`/api/fotos/${foto.id}/qr`).buffer(true).parse(binaryParser);
        expect(png.status).toBe(200);
        expect(png.headers['content-type']).toBe('image/png');
        expect((png.body as Buffer).subarray(1, 4).toString()).toBe('PNG');

        const bad = await request(app).get(`/api/fotos/${foto.id}/qr?formato=gif`);
        expect(bad.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(bad).data[0]?.path).toBe('formato');

        await hide(foto.id);
        for (const url of [`/api/fotos/${foto.id}/qr`, `/api/fotos/${randomUUID()}/qr`, '/api/fotos/no-es-uuid/qr']) {
            const res = await request(app).get(url);
            expect(res.status).toBe(404);
            expect(bodyOf(res).title).toBe('Foto no encontrada');
        }
    });
});

/* ------------------------------- SSE ------------------------------- */

describe('GET /api/album/:slug/eventos (SSE)', () => {
    it('errores en JSON antes de abrir: 401, 403, 404, 400 de desde y el token por query no vale', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const outsider = await persona();
        const before = albumSubscriberCount();

        let r = await openStream(e.slug, null);
        expect(r).toMatchObject({ status: 401, json: { title: 'Registro no encontrado' } });
        r = await openStream(e.slug, outsider.token);
        expect(r).toMatchObject({ status: 403, json: { title: 'No estás en la lista' } });
        r = await openStream(`${SLUG_PREFIX}-no-existe`, p.token);
        expect(r).toMatchObject({ status: 404, json: { title: 'Evento no disponible' } });
        r = await openStream(e.slug, p.token, { query: '?desde=abc' });
        expect(r).toMatchObject({ status: 400, json: { title: 'Datos inválidos' } });
        expect((r as JsonError).json.data).toEqual([{ path: 'desde', message: expect.any(String) as string }]);
        r = await openStream(e.slug, null, { query: `?token=${p.token}` });
        expect(r.status).toBe(401);
        expect(albumSubscriberCount()).toBe(before);
    });

    it('foto-nueva al subir (no al reintentar), foto-actualizada al editar y foto-eliminada al borrar', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const stream = await openOk(e.slug, p.token, e.id);
        try {
            const until = Date.now() + 2000;
            while (!stream.raw().includes('retry: 3000') && Date.now() < until) await sleep(10);
            expect(stream.raw()).toContain('retry: 3000');

            const uploadId = randomUUID();
            const first = bodyOf<FotoData>(await subir(p, e.slug, uploadId)).data.foto;
            const again = await subir(p, e.slug, uploadId);
            expect(again.status).toBe(200);
            const second = await subirOk(p, e.slug);
            const nuevas = await stream.waitFor(2);
            expect(nuevas.map((ev) => ev.event)).toEqual(['foto-nueva', 'foto-nueva']);
            expect(nuevas[0]?.data).toEqual({ foto: first, total: 1 });
            expect(nuevas[1]?.data).toEqual({ foto: second, total: 2 });
            expect(await lastChangeIds(e.id)).toEqual(nuevas.map((ev) => ev.id));

            const patch = await request(app)
                .patch(`/api/album/${e.slug}/fotos/${first.id}`)
                .set('X-Device-Token', p.token)
                .send({ descripcion: 'Editada' });
            expect(patch.status).toBe(200);
            const del = await request(app).delete(`/api/fotos/${second.id}`).set('Cookie', adminCookie);
            expect(del.status).toBe(200);

            const all = await stream.waitFor(4);
            expect(all).toHaveLength(4);
            expect(all[2]).toMatchObject({
                event: 'foto-actualizada',
                data: { foto: { id: first.id, descripcion: 'Editada' }, total: 2 }
            });
            expect(all[3]).toMatchObject({ event: 'foto-eliminada', data: { id: second.id, total: 1 } });
            expect(JSON.stringify(all)).not.toMatch(/identidad/);
        } finally {
            stream.close();
        }
    });

    it('foto-oculta y foto-visible publicados por el servicio', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);
        const stream = await openOk(e.slug, p.token, e.id);
        try {
            await hide(foto.id);
            await publishAlbumChange({ eventId: e.id, type: 'foto-oculta', photoId: foto.id });
            await db.update(photos).set({ hiddenAt: null }).where(eq(photos.id, foto.id));
            await publishAlbumChange({ eventId: e.id, type: 'foto-visible', photoId: foto.id });
            const got = await stream.waitFor(2);
            expect(got[0]).toMatchObject({ event: 'foto-oculta', data: { id: foto.id, total: 0 } });
            expect(got[1]).toMatchObject({ event: 'foto-visible', data: { foto: { id: foto.id }, total: 1 } });
        } finally {
            stream.close();
        }
    });

    it('total y resumen son la foto del momento del cambio, aunque el estado cambie después (participante y Admin)', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);
        const since = (await lastChangeIds(e.id)).at(-1) ?? 0;
        await hide(foto.id);
        await publishAlbumChange({ eventId: e.id, type: 'foto-oculta', photoId: foto.id });
        await db.update(photos).set({ hiddenAt: null }).where(eq(photos.id, foto.id));
        await publishAlbumChange({ eventId: e.id, type: 'foto-visible', photoId: foto.id });
        // Estado actual (visible) distinto del que tenía la foto al ocultarse: el mensaje de `foto-oculta` no debe verlo.

        const part = await loadReplay(e.id, since, 'participante');
        expect(part.reset).toBe(false);
        if (part.reset) return;
        expect(part.messages[0]).toMatchObject({ event: 'foto-oculta', data: { id: foto.id, total: 0 } });
        expect(part.messages[1]).toMatchObject({ event: 'foto-visible', data: { total: 1 } });

        const admin = await loadReplay(e.id, since, 'admin');
        expect(admin.reset).toBe(false);
        if (admin.reset) return;
        expect(admin.messages[0]).toMatchObject({
            event: 'foto-oculta',
            data: { resumen: { total: 1, visibles: 0, ocultas: 1 } }
        });
        expect(admin.messages[1]).toMatchObject({
            event: 'foto-visible',
            data: { resumen: { total: 1, visibles: 1, ocultas: 0 } }
        });
    });

    it('Last-Event-ID reenvía lo perdido en orden y sin repetir; desde hace lo mismo; sin id no reenvía', async () => {
        const e = await newEvent();
        const p = await persona(e);
        await subirOk(p, e.slug);
        const b = await subirOk(p, e.slug);
        const c = await subirOk(p, e.slug);
        const ids = await lastChangeIds(e.id);
        expect(ids).toHaveLength(3);

        const viaHeader = await openOk(e.slug, p.token, e.id, { lastEventId: ids[0] ?? 0 });
        const viaQuery = await openOk(e.slug, p.token, e.id, { query: `?desde=${ids[0]}` });
        const fresh = await openOk(e.slug, p.token, e.id);
        const both = await openOk(e.slug, p.token, e.id, { lastEventId: ids[2] ?? 0, query: `?desde=${ids[0]}` });
        try {
            for (const s of [viaHeader, viaQuery]) {
                const got = await s.waitFor(2);
                expect(got.map((ev) => [ev.event, ev.id])).toEqual([
                    ['foto-nueva', ids[1]],
                    ['foto-nueva', ids[2]]
                ]);
                expect((got[0]?.data as { foto: Foto }).foto.id).toBe(b.id);
                expect((got[1]?.data as { foto: Foto }).foto.id).toBe(c.id);
            }
            // Siguen los nuevos, sin repetir los reenviados. El header manda sobre el query (`both` no recibe reenvío).
            const d = await subirOk(p, e.slug);
            const newest = (await lastChangeIds(e.id)).at(-1);
            const got = await viaHeader.waitFor(3);
            expect(got.map((ev) => ev.id)).toEqual([ids[1], ids[2], newest]);
            expect((got[2]?.data as { foto: Foto }).foto.id).toBe(d.id);
            expect((await fresh.waitFor(1)).map((ev) => (ev.data as { foto: Foto }).foto.id)).toEqual([d.id]);
            expect((await both.waitFor(1)).map((ev) => ev.id)).toEqual([newest]);
        } finally {
            for (const s of [viaHeader, viaQuery, fresh, both]) s.close();
        }
    });

    it('un id futuro da reset con el último cambio; un Last-Event-ID que no es número se ignora', async () => {
        const e = await newEvent();
        const p = await persona(e);
        await subirOk(p, e.slug);
        const ultimo = (await lastChangeIds(e.id)).at(-1);

        const future = await openOk(e.slug, p.token, e.id, { lastEventId: 999_999_999_999 });
        const junk = await openOk(e.slug, p.token, e.id, { lastEventId: 'abc' });
        try {
            const got = await future.waitFor(1);
            expect(got[0]).toEqual({ event: 'reset', id: ultimo, data: { ultimoCambio: ultimo } });
            await sleep(150);
            expect(junk.events).toHaveLength(0);
        } finally {
            future.close();
            junk.close();
        }
    });

    it('otro evento no recibe nada', async () => {
        const a = await newEvent();
        const b = await newEvent();
        const pa = await persona(a);
        const pb = await persona(b);
        const streamB = await openOk(b.slug, pb.token, b.id);
        try {
            await subirOk(pa, a.slug);
            const own = await subirOk(pb, b.slug);
            const got = await streamB.waitFor(1);
            await sleep(150);
            expect(streamB.events).toHaveLength(1);
            expect((got[0]?.data as { foto: Foto }).foto.id).toBe(own.id);
        } finally {
            streamB.close();
        }
    });

    it('la suscripción se borra al cortar el cliente', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const s1 = await openOk(e.slug, p.token, e.id);
        const s2 = await openOk(e.slug, p.token, e.id, { lastEventId: 0 });
        expect(albumSubscriberCount(e.id)).toBe(2);
        s1.close();
        s2.close();
        const until = Date.now() + 3000;
        while (albumSubscriberCount(e.id) > 0 && Date.now() < until) await sleep(20);
        expect(albumSubscriberCount(e.id)).toBe(0);
    });
});

/* ------------------------------- Retención (al final: sube el marcador de purga) ------------------------------- */

describe('retención del registro de cambios', () => {
    it('borra los cambios de más de 48 h y un cliente por debajo de lo purgado recibe reset', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);
        const [old] = await db
            .insert(albumChanges)
            .values({
                eventId: e.id,
                type: 'foto-nueva',
                photoId: randomUUID(),
                createdAt: new Date(Date.now() - 49 * 60 * 60 * 1000)
            })
            .returning();
        const [recent] = await db
            .insert(albumChanges)
            .values({
                eventId: e.id,
                type: 'foto-nueva',
                photoId: foto.id,
                createdAt: new Date(Date.now() - 47 * 60 * 60 * 1000)
            })
            .returning();
        if (old === undefined || recent === undefined) throw new Error('no se insertaron los cambios');

        expect(await purgeOldChanges()).toBeGreaterThanOrEqual(1);
        const left = (await db.select().from(albumChanges).where(eq(albumChanges.eventId, e.id))).map((row) => row.id);
        expect(left).not.toContain(old.id);
        expect(left).toContain(recent.id);

        const stale = await openOk(e.slug, p.token, e.id, { lastEventId: old.id - 1 });
        try {
            const got = await stale.waitFor(1);
            expect(got[0]?.event).toBe('reset');
            expect(got[0]?.id).toBe((got[0]?.data as { ultimoCambio: number }).ultimoCambio);
        } finally {
            stale.close();
        }
    });
});
