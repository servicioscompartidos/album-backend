import { randomInt, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { eq, inArray, like } from 'drizzle-orm';
import type { Express } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { contacts, eventParticipants, events } from '../src/modules/core/schema.js';
import { registerParticipante } from '../src/modules/core/service.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type { EventoData } from '../src/modules/core/validators.js';
import { albumChanges, photos } from '../src/modules/photos/schema.js';
import { getPresentation } from '../src/modules/photos/service.js';
import type { FotoData, PresentacionData } from '../src/modules/photos/validators.js';
import { bodyOf } from './helpers.js';

/** Presentación (feature 3, fase 4): todas las fotos visibles en orden de subida, por slug y por id. */

const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
const SLUG_PREFIX = `zzp-${RUN}`;
const PREFIX = `Zz${RUN}`;
const UPLOADS = path.resolve(process.env['UPLOADS_DIR'] ?? './uploads-test');
const usedIdentidades = new Set<string>();
const app: Express = createApp();
const adminCookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: randomUUID(), username: 'admin' }).token}`;

function newIdentidad(): string {
    let digits = '9';
    for (let i = 0; i < 12; i += 1) digits += String(randomInt(10));
    usedIdentidades.add(`${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`);
    return digits;
}
const formatIdentidad = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 8)}-${d.slice(8)}`;

let counter = 0;
async function newEvent(): Promise<{ id: string; slug: string; name: string }> {
    counter += 1;
    const name = `${PREFIX} Evento ${counter}`;
    const res = await request(app)
        .post('/api/eventos')
        .set('Cookie', adminCookie)
        .send({ name, eventDate: '2027-01-15', slug: `${SLUG_PREFIX}-${counter}` });
    expect(res.status).toBe(201);
    const { evento } = bodyOf<EventoData>(res).data;
    return { id: evento.id, slug: evento.slug, name };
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

const jpeg = () =>
    sharp({ create: { width: 120, height: 80, channels: 3, background: '#3366cc' } })
        .jpeg()
        .toBuffer();

async function subir(p: Persona, slug: string, descripcion?: string) {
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

const setHidden = (id: string, oculta: boolean) =>
    request(app).put(`/api/fotos/${id}/visibilidad`).set('Cookie', adminCookie).send({ oculta });

const porSlug = (slug: string, token: string) =>
    request(app).get(`/api/album/${slug}/presentacion`).set('X-Device-Token', token);
const porId = (eventId: string) => request(app).get(`/api/eventos/${eventId}/presentacion`).set('Cookie', adminCookie);

afterAll(async () => {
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

describe('presentación: contenido y orden', () => {
    it('devuelve las visibles de la más vieja a la más nueva, con el mismo dato por las dos puertas', async () => {
        const event = await newEvent();
        const ana = await persona(event);
        const f1 = await subir(ana, event.slug, 'Primera');
        const f2 = await subir(ana, event.slug);
        const f3 = await subir(ana, event.slug, 'Tercera');

        const res = await porSlug(event.slug, ana.token);
        expect(res.status).toBe(200);
        const body = bodyOf<PresentacionData>(res);
        expect(body.title).toBe('Presentación');
        const { data } = body;
        expect(data.evento).toEqual({ slug: event.slug, name: event.name, eventDate: '2027-01-15' });
        expect(data.fotos.map((f) => f.id)).toEqual([f1.id, f2.id, f3.id]);
        expect(data.fotos[0]).toEqual(f1);
        expect(data.fotos[0]?.autor).toEqual({ nombre: ana.name });
        expect(data.total).toBe(3);
        expect(data.recortada).toBe(false);
        expect(data.ultimoCambio).toBeGreaterThan(0);

        const adminRes = await porId(event.id);
        expect(adminRes.status).toBe(200);
        expect(bodyOf<PresentacionData>(adminRes).data).toEqual(data);
    });

    it('desempata por id cuando created_at es igual', async () => {
        const event = await newEvent();
        const ana = await persona(event);
        const a = await subir(ana, event.slug);
        const b = await subir(ana, event.slug);
        const c = await subir(ana, event.slug);
        const same = new Date('2027-01-15T20:00:00.000Z');
        await db
            .update(photos)
            .set({ createdAt: same })
            .where(inArray(photos.id, [a.id, b.id, c.id]));

        const res = await porId(event.id);
        const ids = bodyOf<PresentacionData>(res).data.fotos.map((f) => f.id);
        expect(ids).toEqual([a.id, b.id, c.id].sort());
    });

    it('no incluye las ocultas (tampoco para el Admin) ni las eliminadas, y vuelve a incluir una visible', async () => {
        const event = await newEvent();
        const ana = await persona(event);
        const f1 = await subir(ana, event.slug);
        const f2 = await subir(ana, event.slug);
        const f3 = await subir(ana, event.slug);
        expect((await setHidden(f2.id, true)).status).toBe(200);
        expect((await request(app).delete(`/api/fotos/${f3.id}`).set('Cookie', adminCookie)).status).toBe(200);

        for (const res of [await porSlug(event.slug, ana.token), await porId(event.id)]) {
            const { data } = bodyOf<PresentacionData>(res);
            expect(data.fotos.map((f) => f.id)).toEqual([f1.id]);
            expect(data.total).toBe(1);
        }

        expect((await setHidden(f2.id, false)).status).toBe(200);
        const back = bodyOf<PresentacionData>(await porSlug(event.slug, ana.token)).data;
        expect(back.fotos.map((f) => f.id)).toEqual([f1.id, f2.id]);
    });

    it('un evento sin fotos da lista vacía', async () => {
        const event = await newEvent();
        const ana = await persona(event);
        const { data } = bodyOf<PresentacionData>(await porSlug(event.slug, ana.token));
        expect(data.fotos).toEqual([]);
        expect(data.total).toBe(0);
        expect(data.recortada).toBe(false);
        expect(data.ultimoCambio).toBeGreaterThanOrEqual(0);
    });

    it('ultimoCambio es el del momento de leer: un cambio posterior tiene un id mayor', async () => {
        const event = await newEvent();
        const ana = await persona(event);
        await subir(ana, event.slug);
        const { data } = bodyOf<PresentacionData>(await porSlug(event.slug, ana.token));
        const [last] = await db
            .select({ id: albumChanges.id })
            .from(albumChanges)
            .where(eq(albumChanges.eventId, event.id))
            .orderBy(albumChanges.id)
            .limit(1);
        expect(data.ultimoCambio).toBe(last?.id);

        await subir(ana, event.slug);
        const after = bodyOf<PresentacionData>(await porSlug(event.slug, ana.token)).data;
        expect(after.ultimoCambio).toBeGreaterThan(data.ultimoCambio);
        expect(after.total).toBe(2);
    });
});

describe('presentación: tope', () => {
    it('con más fotos que el tope salen las más recientes en orden ascendente y recortada es true', async () => {
        const event = await newEvent();
        const ana = await persona(event);
        const ids: string[] = [];
        for (let i = 0; i < 4; i += 1) ids.push((await subir(ana, event.slug)).id);
        const evento = { slug: event.slug, name: event.name, eventDate: '2027-01-15' };

        const cut = await getPresentation(event.id, evento, 3);
        expect(cut.fotos.map((f) => f.id)).toEqual(ids.slice(1));
        expect(cut.total).toBe(3);
        expect(cut.recortada).toBe(true);

        const exact = await getPresentation(event.id, evento, 4);
        expect(exact.fotos.map((f) => f.id)).toEqual(ids);
        expect(exact.recortada).toBe(false);
    });
});

describe('presentación: errores', () => {
    it('participante: 401 sin token o inventado, 403 fuera de la lista, 404 evento inexistente o slug inválido', async () => {
        const event = await newEvent();
        const afuera = await persona();

        expect((await request(app).get(`/api/album/${event.slug}/presentacion`)).status).toBe(401);
        expect((await porSlug(event.slug, 'token-inventado')).status).toBe(401);
        const forbidden = await porSlug(event.slug, afuera.token);
        expect(forbidden.status).toBe(403);
        expect(bodyOf(forbidden).title).toBe('No estás en la lista');
        expect((await porSlug(`${SLUG_PREFIX}-no-existe`, afuera.token)).status).toBe(404);
        expect((await porSlug('Slug Inválido!!', afuera.token)).status).toBe(404);
    });

    it('Admin: 401 sin cookie, 400 con id inválido, 404 evento inexistente, 200 sin estar en la lista', async () => {
        const event = await newEvent();
        expect((await request(app).get(`/api/eventos/${event.id}/presentacion`)).status).toBe(401);
        expect((await request(app).get('/api/eventos/no-es-uuid/presentacion').set('Cookie', adminCookie)).status).toBe(
            400
        );
        const missing = await porId(randomUUID());
        expect(missing.status).toBe(404);
        expect(bodyOf(missing).title).toBe('Evento no encontrado');
        const ok = await porId(event.id);
        expect(ok.status).toBe(200);
        expect(bodyOf<PresentacionData>(ok).data.evento.slug).toBe(event.slug);
    });
});
