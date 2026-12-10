import { randomInt, randomUUID } from 'node:crypto';
import { eq, inArray, like } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { contacts, eventParticipants, events } from '../src/modules/core/schema.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type {
    EventoData,
    EventoParticipanteData,
    EventosParticipanteData,
    ParticipanteEvento,
    ParticipanteEventoData,
    RegistroData
} from '../src/modules/core/validators.js';
import { bodyOf } from './helpers.js';

/** Entrada al evento (feature 2, fase 3): eventos, slugs e identidades únicos por prueba. */

const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
const SLUG_PREFIX = `zze-${RUN}`;
const PREFIX = `Zz${RUN}`;
const usedIdentidades = new Set<string>();
const app: Express = createApp();
const adminCookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: randomUUID(), username: 'admin' }).token}`;

function newIdentidad(): string {
    let digits = '9';
    for (let i = 0; i < 12; i += 1) digits += String(randomInt(10));
    usedIdentidades.add(`${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`);
    return digits;
}

let counter = 0;
async function newEvent(eventDate = '2027-01-15'): Promise<{ id: string; slug: string }> {
    counter += 1;
    const res = await request(app)
        .post('/api/eventos')
        .set('Cookie', adminCookie)
        .send({ name: `${PREFIX} Evento ${counter}`, eventDate, slug: `${SLUG_PREFIX}-${counter}` });
    expect(res.status).toBe(201);
    const { evento } = bodyOf<EventoData>(res).data;
    return { id: evento.id, slug: evento.slug };
}

/** Registra a una persona nueva: devuelve su token, su identidad y su id. */
async function registrar(): Promise<{ token: string; identidad: string; id: string }> {
    const identidad = newIdentidad();
    const res = await request(app)
        .post('/api/participantes/registro')
        .send({ name: `${PREFIX} Persona`, identidad });
    expect(res.status).toBe(201);
    const { participante, token } = bodyOf<RegistroData>(res).data;
    return { token, identidad, id: participante.id };
}

async function agregar(eventoId: string, identidad: string): Promise<ParticipanteEvento> {
    const res = await request(app)
        .post(`/api/eventos/${eventoId}/participantes`)
        .set('Cookie', adminCookie)
        .send({ name: `${PREFIX} Persona`, identidad });
    expect(res.status).toBe(201);
    return bodyOf<ParticipanteEventoData>(res).data.participante;
}

const quitar = (eventoId: string, participanteId: string) =>
    request(app).delete(`/api/eventos/${eventoId}/participantes/${participanteId}`).set('Cookie', adminCookie);

const misEventos = (token: string) => request(app).get('/api/participantes/me/eventos').set('X-Device-Token', token);
const entrar = (token: string, slug: string) =>
    request(app).get(`/api/participantes/me/eventos/${slug}`).set('X-Device-Token', token);

afterAll(async () => {
    const mine = await db
        .select({ id: events.id })
        .from(events)
        .where(like(events.slug, `${SLUG_PREFIX}-%`));
    const ids = mine.map((row) => row.id);
    if (ids.length > 0) {
        await db.delete(eventParticipants).where(inArray(eventParticipants.eventId, ids));
        await db.delete(events).where(inArray(events.id, ids));
    }
    if (usedIdentidades.size > 0) await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
    await closeDb();
});

describe('401', () => {
    it('sin token y con token inventado', async () => {
        for (const res of [
            await request(app).get('/api/participantes/me/eventos'),
            await request(app).get('/api/participantes/me/eventos/algo'),
            await misEventos('x'.repeat(43)),
            await entrar('x'.repeat(43), 'algo')
        ]) {
            expect(res.status).toBe(401);
            expect(bodyOf(res)).toMatchObject({
                title: 'Registro no encontrado',
                message: 'Registrate para continuar.',
                data: null
            });
        }
    });
});

describe('GET /api/participantes/me/eventos', () => {
    it('lista vacía si no está en ninguna lista', async () => {
        const p = await registrar();
        const res = await misEventos(p.token);
        expect(res.status).toBe(200);
        expect(bodyOf<EventosParticipanteData>(res)).toMatchObject({
            title: 'Tus eventos',
            message: 'Eventos en los que estás en la lista.',
            data: { eventos: [] }
        });
    });

    it('solo los eventos de su lista, con su boleto y sin datos del Admin', async () => {
        const p = await registrar();
        const otra = await registrar();
        const a = await newEvent();
        const b = await newEvent();
        await newEvent(); // sin la persona
        await agregar(a.id, otra.identidad); // boleto 1 de A es de otra
        const mia = await agregar(a.id, p.identidad);
        await agregar(b.id, p.identidad);

        const res = await misEventos(p.token);
        const { eventos } = bodyOf<EventosParticipanteData>(res).data;
        expect(eventos.map((e) => e.slug).sort()).toEqual([a.slug, b.slug].sort());
        const deA = eventos.find((e) => e.slug === a.slug);
        expect(deA).toEqual({
            slug: a.slug,
            name: expect.stringContaining(PREFIX) as string,
            description: null,
            eventDate: '2027-01-15',
            boleto: mia.boleto
        });
        expect(mia.boleto).toBe(2);

        const resOtra = await misEventos(otra.token);
        expect(bodyOf<EventosParticipanteData>(resOtra).data.eventos.map((e) => e.slug)).toEqual([a.slug]);
    });

    it('del más reciente al más viejo (fecha y, a igual fecha, creación)', async () => {
        const p = await registrar();
        const viejo = await newEvent('2026-03-01');
        const nuevo = await newEvent('2028-03-01');
        const medioA = await newEvent('2027-06-01');
        const medioB = await newEvent('2027-06-01');
        for (const e of [viejo, nuevo, medioA, medioB]) await agregar(e.id, p.identidad);
        const res = await misEventos(p.token);
        expect(bodyOf<EventosParticipanteData>(res).data.eventos.map((e) => e.slug)).toEqual([
            nuevo.slug,
            medioB.slug,
            medioA.slug,
            viejo.slug
        ]);
    });

    it('un evento del que la quitaron deja de aparecer', async () => {
        const p = await registrar();
        const e = await newEvent();
        const part = await agregar(e.id, p.identidad);
        expect(bodyOf<EventosParticipanteData>(await misEventos(p.token)).data.eventos).toHaveLength(1);
        expect((await quitar(e.id, part.id)).status).toBe(200);
        expect(bodyOf<EventosParticipanteData>(await misEventos(p.token)).data.eventos).toEqual([]);
    });
});

describe('GET /api/participantes/me/eventos/:slug', () => {
    it('200 con el boleto correcto', async () => {
        const p = await registrar();
        const e = await newEvent();
        await agregar(e.id, newIdentidad());
        const mia = await agregar(e.id, p.identidad);
        const res = await entrar(p.token, e.slug);
        expect(res.status).toBe(200);
        expect(bodyOf<EventoParticipanteData>(res)).toMatchObject({
            title: 'Evento',
            message: 'Estás en la lista de este evento.',
            data: { evento: { slug: e.slug, description: null, eventDate: '2027-01-15', boleto: mia.boleto } }
        });
        expect(Object.keys(bodyOf<EventoParticipanteData>(res).data.evento).sort()).toEqual([
            'boleto',
            'description',
            'eventDate',
            'name',
            'slug'
        ]);
    });

    it('403 si nunca estuvo en la lista y si la quitaron; entra de nuevo si la agregan', async () => {
        const p = await registrar();
        const e = await newEvent();
        const forbidden = {
            statusCode: 403,
            title: 'No estás en la lista',
            message: 'Tu identidad no está en la lista de este evento. Hablá con el organizador.',
            data: null
        };
        let res = await entrar(p.token, e.slug);
        expect(res.status).toBe(403);
        expect(bodyOf(res)).toMatchObject(forbidden);

        const part = await agregar(e.id, p.identidad);
        expect((await entrar(p.token, e.slug)).status).toBe(200);
        await quitar(e.id, part.id);
        res = await entrar(p.token, e.slug);
        expect(res.status).toBe(403);
        expect(bodyOf(res)).toMatchObject(forbidden);

        await agregar(e.id, p.identidad);
        expect((await entrar(p.token, e.slug)).status).toBe(200);
    });

    it('404 con slug inexistente y con formato inválido', async () => {
        const p = await registrar();
        for (const slug of [`${SLUG_PREFIX}-no-existe`, 'ABC', 'a', 'con%20espacio', 'a'.repeat(200)]) {
            const res = await entrar(p.token, slug);
            expect(res.status).toBe(404);
            expect(bodyOf(res)).toMatchObject({
                title: 'Evento no disponible',
                message: 'Este evento ya no está disponible.',
                data: null
            });
        }
    });

    it('entrar no cambia la asistencia ni el boleto, y no toca last_seen_at', async () => {
        const p = await registrar();
        const q = await registrar();
        const e = await newEvent();
        const invitado = await agregar(e.id, p.identidad);
        const presente = await agregar(e.id, q.identidad);
        const mark = await request(app)
            .put(`/api/eventos/${e.id}/participantes/${presente.id}/asistencia`)
            .set('Cookie', adminCookie)
            .send({ presente: true });
        expect(mark.status).toBe(200);

        const before = await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, e.id));
        expect((await entrar(p.token, e.slug)).status).toBe(200);
        expect((await entrar(q.token, e.slug)).status).toBe(200);
        expect((await misEventos(p.token)).status).toBe(200);
        const after = await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, e.id));
        expect(after).toEqual(before);

        const byId = (id: string) => after.find((row) => row.id === id);
        expect(byId(invitado.id)).toMatchObject({ attendance: 'invitado', presentAt: null, presentBy: null });
        expect(byId(presente.id)).toMatchObject({ attendance: 'presente', presentBy: 'admin' });
        expect(byId(presente.id)?.presentAt).not.toBeNull();
    });

    it('un excluido del sorteo entra igual y la respuesta no lo dice', async () => {
        const p = await registrar();
        const e = await newEvent();
        const part = await agregar(e.id, p.identidad);
        const ex = await request(app)
            .put(`/api/eventos/${e.id}/participantes/${part.id}/exclusion`)
            .set('Cookie', adminCookie)
            .send({ excluido: true, motivo: 'Es del comité' });
        expect(ex.status).toBe(200);

        for (const res of [await entrar(p.token, e.slug), await misEventos(p.token)]) {
            expect(res.status).toBe(200);
            const text = JSON.stringify(res.body);
            expect(text).not.toMatch(/exclu|comité|asistencia|presente/i);
        }
    });
});
