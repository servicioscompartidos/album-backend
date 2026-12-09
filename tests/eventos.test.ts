import { randomUUID } from 'node:crypto';
import { like, sql } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { slugify } from '../src/modules/core/event-service.js';
import { events } from '../src/modules/core/schema.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type { EventoData, ListarEventosData } from '../src/modules/core/validators.js';
import { bodyOf } from './helpers.js';

/** Eventos del Admin (feature 2, fase 1). Nombres y slugs únicos por corrida (prefijo `RUN`). */

const RUN = randomUUID().slice(0, 8).replace(/\d/g, 'q');
const NAME = `Zz${RUN}`;
const SLUG = `zz${RUN}`.toLowerCase();
const tempTables: string[] = [];

const adminCookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: randomUUID(), username: 'admin' }).token}`;
const app: Express = createApp();

const get = (url: string) => request(app).get(url).set('Cookie', adminCookie);
const post = (url: string, body: object) => request(app).post(url).set('Cookie', adminCookie).send(body);
const patch = (url: string, body: object) => request(app).patch(url).set('Cookie', adminCookie).send(body);
const del = (url: string) => request(app).delete(url).set('Cookie', adminCookie);

async function crear(body: object): Promise<EventoData['evento']> {
    const res = await post('/api/eventos', body);
    expect(res.status).toBe(201);
    return bodyOf<EventoData>(res).data.evento;
}

afterAll(async () => {
    for (const table of tempTables) await db.execute(sql.raw(`drop table if exists ${table}`));
    await db.delete(events).where(like(events.name, `${NAME}%`));
    await closeDb();
});

describe('slugify', () => {
    it('quita tildes, ñ y símbolos', () => {
        expect(slugify('Fiesta de Fin de Año 2026')).toBe('fiesta-de-fin-de-ano-2026');
        expect(slugify('  ¡¡Cumple   Ñandú!! ')).toBe('cumple-nandu');
        expect(slugify('Admin')).toBe('evento-admin');
        expect(slugify('ñ??')).toBe('evento-n');
        expect(slugify('a'.repeat(100)).length).toBe(60);
    });
});

describe('sin sesión', () => {
    const id = randomUUID();
    const routes: ['get' | 'post' | 'patch' | 'delete', string][] = [
        ['get', '/api/eventos'],
        ['post', '/api/eventos'],
        ['get', `/api/eventos/${id}`],
        ['patch', `/api/eventos/${id}`],
        ['delete', `/api/eventos/${id}`],
        ['get', `/api/eventos/${id}/qr`]
    ];
    it.each(routes)('%s %s responde 401', async (method, url) => {
        const res = await request(app)[method](url);
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toMatchObject({ statusCode: 401, success: false, title: 'Sesión expirada' });
    });
});

describe('crear', () => {
    it('201 con slug generado, url y descripción vacía como null', async () => {
        const res = await post('/api/eventos', {
            name: `  ${NAME} Fiesta de Fin de Año 2026  `,
            description: '   ',
            eventDate: '2026-12-20'
        });
        expect(res.status).toBe(201);
        const body = bodyOf<EventoData>(res);
        expect(body).toMatchObject({ title: 'Evento creado', success: true });
        const e = body.data.evento;
        expect(e.name).toBe(`${NAME} Fiesta de Fin de Año 2026`);
        expect(e.description).toBeNull();
        expect(e.eventDate).toBe('2026-12-20');
        expect(e.slug).toBe(`${SLUG}-fiesta-de-fin-de-ano-2026`);
        expect(e.url).toMatch(/^https?:\/\/[^/].*\/evento\//);
        expect(e.url.endsWith(`/evento/${e.slug}`)).toBe(true);
        expect(e.url).not.toMatch(/[^:]\/\/evento\//);
    });

    it('dos con el mismo nombre: el segundo lleva -2', async () => {
        const a = await crear({ name: `${NAME} Mismo nombre`, eventDate: '2026-01-01' });
        const b = await crear({ name: `${NAME} Mismo nombre`, eventDate: '2026-01-01' });
        expect(b.slug).toBe(`${a.slug}-2`);
    });

    it('slug explícito, y repetido da 409 con path', async () => {
        const slug = `${SLUG}-explicito`;
        const e = await crear({ name: `${NAME} Explícito`, eventDate: '2026-02-01', slug, description: 'Hola' });
        expect(e.slug).toBe(slug);
        expect(e.description).toBe('Hola');
        const res = await post('/api/eventos', { name: `${NAME} Otro`, eventDate: '2026-02-01', slug });
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'Slug repetido',
            message: 'Ya hay un evento con esa dirección. Elegí otra.',
            data: { path: ['slug'] }
        });
    });

    it.each([
        ['admin'],
        ['api'],
        ['nuevo'],
        ['Mayuscula'],
        ['-malo'],
        ['malo-'],
        ['do--s'],
        ['ab'],
        ['a'.repeat(61)],
        ['con espacio']
    ])('slug %j da 400', async (slug) => {
        const res = await post('/api/eventos', { name: `${NAME} Slug malo`, eventDate: '2026-02-01', slug });
        expect(res.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(res).data[0]).toMatchObject({
            path: 'slug',
            message: 'Usá solo minúsculas, números y guiones (3 a 60).'
        });
    });

    it('400 con nombre corto y fecha inválida', async () => {
        const res = await post('/api/eventos', { name: 'ab', eventDate: '2026-02-30' });
        expect(res.status).toBe(400);
        const data = bodyOf<{ path: string; message: string }[]>(res).data;
        expect(data).toContainEqual({ path: 'name', message: 'Escribí el nombre del evento (3 a 120 caracteres).' });
        expect(data).toContainEqual({ path: 'eventDate', message: 'Elegí la fecha del evento.' });
        expect((await post('/api/eventos', { name: `${NAME} x`, eventDate: '20/12/2026' })).status).toBe(400);
        expect((await post('/api/eventos', { name: `${NAME} x` })).status).toBe(400);
    });

    it('dos POST en paralelo con el mismo nombre: slugs distintos, ninguno 500', async () => {
        const body = { name: `${NAME} Paralelo`, eventDate: '2026-03-01' };
        const results = await Promise.all([
            post('/api/eventos', body),
            post('/api/eventos', body),
            post('/api/eventos', body)
        ]);
        expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
        const slugs = results.map((r) => bodyOf<EventoData>(r).data.evento.slug);
        expect(new Set(slugs).size).toBe(3);
    });
});

describe('listar y obtener', () => {
    it('ordena por fecha desc y luego por creación desc', async () => {
        const old = await crear({ name: `${NAME} Orden viejo`, eventDate: '1999-01-01' });
        const newer = await crear({ name: `${NAME} Orden nuevo`, eventDate: '2099-01-01' });
        const sameA = await crear({ name: `${NAME} Orden mismo A`, eventDate: '2050-06-06' });
        const sameB = await crear({ name: `${NAME} Orden mismo B`, eventDate: '2050-06-06' });
        const res = await get('/api/eventos');
        expect(res.status).toBe(200);
        const ids = bodyOf<ListarEventosData>(res).data.eventos.map((e) => e.id);
        const pos = (id: string) => ids.indexOf(id);
        expect(pos(newer.id)).toBeLessThan(pos(sameB.id));
        expect(pos(sameB.id)).toBeLessThan(pos(sameA.id));
        expect(pos(sameA.id)).toBeLessThan(pos(old.id));
    });

    it('obtener: 200, 404 y 400', async () => {
        const e = await crear({ name: `${NAME} Obtener`, eventDate: '2026-04-01' });
        const res = await get(`/api/eventos/${e.id}`);
        expect(res.status).toBe(200);
        expect(bodyOf<EventoData>(res).data.evento).toEqual(e);
        const missing = await get(`/api/eventos/${randomUUID()}`);
        expect(missing.status).toBe(404);
        expect(bodyOf(missing)).toMatchObject({
            title: 'Evento no encontrado',
            message: 'Puede que lo hayan eliminado. Actualizá la lista.',
            data: null
        });
        expect((await get('/api/eventos/no-es-uuid')).status).toBe(400);
    });
});

describe('editar', () => {
    it('cada campo; warnings solo si cambia el slug', async () => {
        const e = await crear({ name: `${NAME} Editar`, eventDate: '2026-05-01', description: 'Vieja' });

        let res = await patch(`/api/eventos/${e.id}`, { name: `${NAME} Editar 2` });
        expect(res.status).toBe(200);
        expect(bodyOf<EventoData>(res).data.evento).toMatchObject({ name: `${NAME} Editar 2`, slug: e.slug });
        expect(res.body).not.toHaveProperty('warnings');

        res = await patch(`/api/eventos/${e.id}`, { description: '' });
        expect(bodyOf<EventoData>(res).data.evento.description).toBeNull();

        res = await patch(`/api/eventos/${e.id}`, { description: 'Nueva' });
        expect(bodyOf<EventoData>(res).data.evento.description).toBe('Nueva');

        res = await patch(`/api/eventos/${e.id}`, { eventDate: '2027-01-02' });
        expect(bodyOf<EventoData>(res).data.evento.eventDate).toBe('2027-01-02');
        expect(res.body).not.toHaveProperty('warnings');

        res = await patch(`/api/eventos/${e.id}`, { slug: e.slug });
        expect(res.body).not.toHaveProperty('warnings');

        const newSlug = `${SLUG}-editado`;
        res = await patch(`/api/eventos/${e.id}`, { slug: newSlug });
        expect(res.status).toBe(200);
        const body = bodyOf<EventoData>(res);
        expect(body.data.evento.slug).toBe(newSlug);
        expect(body.data.evento.url.endsWith(`/evento/${newSlug}`)).toBe(true);
        expect(body.warnings).toEqual(['La dirección del evento cambió: los QR impresos antes dejan de funcionar.']);
    });

    it('409 si el slug es de otro, 404 y 400 con body vacío', async () => {
        const a = await crear({ name: `${NAME} Edit A`, eventDate: '2026-05-01' });
        const b = await crear({ name: `${NAME} Edit B`, eventDate: '2026-05-01' });
        const dup = await patch(`/api/eventos/${b.id}`, { slug: a.slug });
        expect(dup.status).toBe(409);
        expect(bodyOf(dup)).toMatchObject({ title: 'Slug repetido', data: { path: ['slug'] } });
        expect((await patch(`/api/eventos/${randomUUID()}`, { name: `${NAME} nada` })).status).toBe(404);
        const empty = await patch(`/api/eventos/${a.id}`, {});
        expect(empty.status).toBe(400);
        expect(bodyOf<{ path: string; message: string }[]>(empty).data[0]).toEqual({
            path: '',
            message: 'Enviá al menos un campo para editar.'
        });
    });
});

describe('eliminar', () => {
    it('200 y después 404', async () => {
        const e = await crear({ name: `${NAME} Borrar`, eventDate: '2026-06-01' });
        const res = await del(`/api/eventos/${e.id}`);
        expect(res.status).toBe(200);
        expect(bodyOf(res)).toMatchObject({ title: 'Evento eliminado', data: null });
        expect((await del(`/api/eventos/${e.id}`)).status).toBe(404);
        expect((await get(`/api/eventos/${e.id}`)).status).toBe(404);
    });

    it('409 si otra tabla lo referencia con ON DELETE RESTRICT', async () => {
        const table = `test_event_refs_${RUN}`;
        tempTables.push(table);
        await db.execute(
            sql.raw(
                `create table ${table} (id serial primary key, event_id uuid not null references events(id) on delete restrict)`
            )
        );
        const e = await crear({ name: `${NAME} Con hijos`, eventDate: '2026-06-01' });
        await db.execute(sql.raw(`insert into ${table} (event_id) values ('${e.id}')`));
        const res = await del(`/api/eventos/${e.id}`);
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'No se puede eliminar',
            message: 'El evento ya tiene participantes, fotos o rifas.',
            data: null
        });
        expect((await get(`/api/eventos/${e.id}`)).status).toBe(200);
    });
});

describe('qr', () => {
    function binary(res: request.Response, done: (err: Error | null, body: Buffer) => void): void {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
    }

    it('PNG por defecto y con formato=png', async () => {
        const e = await crear({ name: `${NAME} Qr png`, eventDate: '2026-07-01' });
        for (const url of [`/api/eventos/${e.id}/qr`, `/api/eventos/${e.id}/qr?formato=png`]) {
            const res = await get(url).buffer(true).parse(binary);
            expect(res.status).toBe(200);
            expect(res.headers['content-type']).toBe('image/png');
            expect(res.headers['content-disposition']).toBe(`attachment; filename="qr-${e.slug}.png"`);
            expect(res.headers['cache-control']).toBe('no-store');
            const body = res.body as Buffer;
            expect(body.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
            expect(body.readUInt32BE(16)).toBe(1024);
        }
    });

    it('SVG', async () => {
        const e = await crear({ name: `${NAME} Qr svg`, eventDate: '2026-07-01' });
        const res = await get(`/api/eventos/${e.id}/qr?formato=svg`).buffer(true).parse(binary);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('image/svg+xml');
        expect(res.headers['content-disposition']).toBe(`attachment; filename="qr-${e.slug}.svg"`);
        expect(res.headers['cache-control']).toBe('no-store');
        expect((res.body as Buffer).toString('utf8')).toContain('<svg');
    });

    it('formato=gif da 400 y un id inexistente 404 (JSON)', async () => {
        const e = await crear({ name: `${NAME} Qr err`, eventDate: '2026-07-01' });
        const bad = await get(`/api/eventos/${e.id}/qr?formato=gif`);
        expect(bad.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(bad).data[0]?.path).toBe('formato');
        const missing = await get(`/api/eventos/${randomUUID()}/qr`);
        expect(missing.status).toBe(404);
        expect(bodyOf(missing)).toMatchObject({ title: 'Evento no encontrado' });
    });
});
