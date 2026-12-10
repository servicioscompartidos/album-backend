import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { eq, inArray, like } from 'drizzle-orm';
import type { Express } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { registerParticipante } from '../src/modules/core/service.js';
import { contacts, eventParticipants, events } from '../src/modules/core/schema.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import { photos } from '../src/modules/photos/schema.js';
import { UPLOAD_MAX_PER_WINDOW } from '../src/modules/photos/routes.js';
import type { EventoData, ParticipanteEvento, ParticipanteEventoData } from '../src/modules/core/validators.js';
import type { AlbumConfigData, FotoData } from '../src/modules/photos/validators.js';
import { bodyOf } from './helpers.js';

/** Subida de fotos (feature 3, fase 1). Eventos, slugs e identidades únicos por prueba; archivos en UPLOADS_DIR de pruebas. */

const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
const SLUG_PREFIX = `zzf-${RUN}`;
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

type Persona = { token: string; identidad: string; name: string; participante?: ParticipanteEvento };

async function persona(event?: { id: string }): Promise<Persona> {
    const identidad = newIdentidad();
    const name = `${PREFIX} Persona ${randomUUID().slice(0, 4)}`;
    // Por el servicio y no por la API: el registro tiene límite de 20 por minuto por IP.
    const { token } = await registerParticipante({ name, identidad: formatIdentidad(identidad) });
    const p: Persona = { token, identidad, name };
    if (event !== undefined) {
        const add = await request(app)
            .post(`/api/eventos/${event.id}/participantes`)
            .set('Cookie', adminCookie)
            .send({ name, identidad });
        expect(add.status).toBe(201);
        p.participante = bodyOf<ParticipanteEventoData>(add).data.participante;
    }
    return p;
}

const jpeg = (width = 400, height = 300) =>
    sharp({ create: { width, height, channels: 3, background: '#3366cc' } })
        .jpeg()
        .toBuffer();

type Fields = { uploadId?: string | undefined; descripcion?: string | undefined; file?: Buffer | undefined };

function subir(token: string | null, slug: string, fields: Fields = {}, filename = 'foto.jpg') {
    const req = request(app).post(`/api/album/${slug}/fotos`);
    if (token !== null) req.set('X-Device-Token', token);
    if (fields.uploadId !== undefined) req.field('uploadId', fields.uploadId);
    if (fields.descripcion !== undefined) req.field('descripcion', fields.descripcion);
    if (fields.file !== undefined) req.attach('foto', fields.file, filename);
    return req;
}

const abs = (relative: string) => path.resolve(UPLOADS, relative);

async function subirOk(p: Persona, slug: string, file?: Buffer, extra: Partial<Fields> = {}) {
    const res = await subir(p.token, slug, { uploadId: randomUUID(), file: file ?? (await jpeg()), ...extra });
    expect(res.status).toBe(201);
    return bodyOf<FotoData>(res).data.foto;
}

afterAll(async () => {
    const mine = await db
        .select({ id: events.id })
        .from(events)
        .where(like(events.slug, `${SLUG_PREFIX}-%`));
    const ids = mine.map((row) => row.id);
    if (ids.length > 0) {
        await db.delete(photos).where(inArray(photos.eventId, ids));
        await db.delete(eventParticipants).where(inArray(eventParticipants.eventId, ids));
        await db.delete(events).where(inArray(events.id, ids));
        for (const id of ids) await rm(abs(`fotos/${id}`), { recursive: true, force: true });
    }
    if (usedIdentidades.size > 0) await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
    await closeDb();
});

describe('GET /api/album/config', () => {
    it('es público y trae los límites', async () => {
        const res = await request(app).get('/api/album/config');
        expect(res.status).toBe(200);
        expect(bodyOf<AlbumConfigData>(res).data).toEqual({
            maxFotosPorSubida: 4,
            maxMbPorFoto: 15,
            formatos: ['image/jpeg', 'image/png', 'image/webp']
        });
    });
});

describe('POST /api/album/:slug/fotos', () => {
    it('201: guarda la imagen y la miniatura, y el autor es solo el nombre', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const res = await subir(p.token, e.slug, {
            uploadId: randomUUID(),
            descripcion: '  El brindis  ',
            file: await jpeg(3000, 2000)
        });
        expect(res.status).toBe(201);
        const body = bodyOf<FotoData>(res);
        expect(body).toMatchObject({ title: 'Foto compartida', message: 'Tu foto ya está en el álbum.' });
        const { foto } = body.data;
        expect(foto).toMatchObject({
            descripcion: 'El brindis',
            ancho: 2560,
            alto: 1707,
            autor: { nombre: p.name },
            urls: { imagen: `/api/fotos/${foto.id}/imagen`, miniatura: `/api/fotos/${foto.id}/miniatura` }
        });
        expect(JSON.stringify(res.body)).not.toContain(p.identidad.slice(0, 4) + '-');

        const [row] = await db.select().from(photos).where(eq(photos.id, foto.id));
        expect(row?.eventId).toBe(e.id);
        expect(row?.eventParticipantId).toBe(p.participante?.id);
        expect(row?.imagePath).toBe(`fotos/${e.id}/${foto.id}.jpg`);
        expect(row?.thumbPath).toBe(`fotos/${e.id}/${foto.id}-mini.jpg`);
        const image = await sharp(abs(row?.imagePath ?? '')).metadata();
        const thumb = await sharp(abs(row?.thumbPath ?? '')).metadata();
        expect(Math.max(image.width, image.height)).toBeLessThanOrEqual(2560);
        expect(Math.max(thumb.width, thumb.height)).toBeLessThanOrEqual(640);
        expect(thumb.width).toBe(640);
        expect(image.format).toBe('jpeg');
    });

    it('no agranda las fotos chicas y borra el EXIF aplicando la orientación', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const withExif = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#cc3333' } })
            .jpeg()
            .withExif({ IFD0: { Copyright: 'secreto' }, IFD3: { GPSLatitudeRef: 'N', GPSLongitudeRef: 'W' } })
            .withMetadata({ orientation: 6 })
            .toBuffer();
        const before = await sharp(withExif).metadata();
        expect(before.exif).toBeDefined();
        expect(before.orientation).toBe(6);

        const foto = await subirOk(p, e.slug, withExif);
        expect(foto.ancho).toBe(200);
        expect(foto.alto).toBe(400);
        const [row] = await db.select().from(photos).where(eq(photos.id, foto.id));
        for (const file of [row?.imagePath ?? '', row?.thumbPath ?? '']) {
            const meta = await sharp(abs(file)).metadata();
            expect(meta.exif).toBeUndefined();
            expect(meta.icc).toBeUndefined();
            expect(meta.orientation).toBeUndefined();
        }
        expect((await sharp(abs(row?.imagePath ?? '')).metadata()).width).toBe(200);
    });

    it('PNG con transparencia y WebP salen como JPEG con fondo blanco', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const png = await sharp({
            create: { width: 100, height: 100, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0 } }
        })
            .png()
            .toBuffer();
        const foto = await subirOk(p, e.slug, png);
        const [row] = await db.select().from(photos).where(eq(photos.id, foto.id));
        const { data } = await sharp(abs(row?.imagePath ?? ''))
            .raw()
            .toBuffer({ resolveWithObject: true });
        expect(data[0]).toBeGreaterThan(250);
        expect(data[1]).toBeGreaterThan(250);
        expect(data[2]).toBeGreaterThan(250);

        const webp = await sharp({ create: { width: 50, height: 50, channels: 3, background: '#00aa00' } })
            .webp()
            .toBuffer();
        expect((await subir(p.token, e.slug, { uploadId: randomUUID(), file: webp }, 'x.webp')).status).toBe(201);
    });

    it('idempotencia: el mismo uploadId da 200 con la misma foto y una sola fila y par de archivos', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const uploadId = randomUUID();
        const file = await jpeg();
        const first = await subir(p.token, e.slug, { uploadId, file });
        expect(first.status).toBe(201);
        const again = await subir(p.token, e.slug, { uploadId, file });
        expect(again.status).toBe(200);
        expect(bodyOf<FotoData>(again).data).toEqual(bodyOf<FotoData>(first).data);
        // El reintento ni siquiera necesita el archivo válido: ya está guardada.
        expect(await db.select().from(photos).where(eq(photos.uploadId, uploadId))).toHaveLength(1);
        expect(await readdir(abs(`fotos/${e.id}`))).toHaveLength(2);
    });

    it('dos requests en paralelo con el mismo uploadId dejan una sola foto', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const uploadId = randomUUID();
        const file = await jpeg(1200, 800);
        const results = await Promise.all([
            subir(p.token, e.slug, { uploadId, file }),
            subir(p.token, e.slug, { uploadId, file })
        ]);
        const statuses = results.map((res) => res.status).sort();
        expect(statuses[1]).toBe(201);
        expect(statuses[0]).toBeOneOf([200, 201]);
        expect(statuses.filter((s) => s === 201)).toHaveLength(1);
        const rows = await db.select().from(photos).where(eq(photos.uploadId, uploadId));
        expect(rows).toHaveLength(1);
        expect(bodyOf<FotoData>(results[0]).data.foto.id).toBe(bodyOf<FotoData>(results[1]).data.foto.id);
        expect((await readdir(abs(`fotos/${e.id}`))).sort()).toEqual(
            [`${rows[0]?.id}-mini.jpg`, `${rows[0]?.id}.jpg`].sort()
        );
    });

    it('409 si el uploadId es de otra persona o de otro evento', async () => {
        const e = await newEvent();
        const other = await newEvent();
        const a = await persona(e);
        const b = await persona(e);
        const uploadId = randomUUID();
        expect((await subir(a.token, e.slug, { uploadId, file: await jpeg() })).status).toBe(201);
        const conflict = {
            statusCode: 409,
            title: 'ID de subida repetido',
            message: 'Generá un ID nuevo para esta foto.',
            data: null
        };
        let res = await subir(b.token, e.slug, { uploadId, file: await jpeg() });
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject(conflict);

        // Misma persona en otro evento (también está en la lista de ese).
        const add = await request(app)
            .post(`/api/eventos/${other.id}/participantes`)
            .set('Cookie', adminCookie)
            .send({ name: a.name, identidad: a.identidad });
        expect(add.status).toBe(201);
        res = await subir(a.token, other.slug, { uploadId, file: await jpeg() });
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject(conflict);
        expect(await db.select().from(photos).where(eq(photos.uploadId, uploadId))).toHaveLength(1);
    });

    it('400: sin archivo, uploadId inválido o ausente, descripción larga', async () => {
        const e = await newEvent();
        const p = await persona(e);
        let res = await subir(p.token, e.slug, { uploadId: randomUUID() });
        expect(res.status).toBe(400);
        expect(bodyOf<{ path: string; message: string }[]>(res).data).toEqual([
            { path: 'foto', message: 'Elegí una foto para subir.' }
        ]);

        res = await subir(p.token, e.slug, { uploadId: 'no-es-uuid', file: await jpeg() });
        expect(res.status).toBe(400);
        expect(bodyOf<{ path: string; message: string }[]>(res).data).toEqual([
            { path: 'uploadId', message: 'El ID de subida no es válido.' }
        ]);

        res = await subir(p.token, e.slug, { file: await jpeg() });
        expect(res.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('uploadId');

        res = await subir(p.token, e.slug, {
            uploadId: randomUUID(),
            descripcion: 'x'.repeat(301),
            file: await jpeg()
        });
        expect(res.status).toBe(400);
        expect(bodyOf<{ path: string; message: string }[]>(res).data).toEqual([
            { path: 'descripcion', message: 'La descripción admite hasta 300 caracteres.' }
        ]);

        // El archivo en otro campo también es "falta la foto".
        res = await request(app)
            .post(`/api/album/${e.slug}/fotos`)
            .set('X-Device-Token', p.token)
            .field('uploadId', randomUUID())
            .attach('archivo', await jpeg(), 'x.jpg');
        expect(res.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('foto');

        // Sin multipart.
        res = await request(app)
            .post(`/api/album/${e.slug}/fotos`)
            .set('X-Device-Token', p.token)
            .send({ uploadId: randomUUID() });
        expect(res.status).toBe(400);
        expect(await db.select().from(photos).where(eq(photos.eventId, e.id))).toHaveLength(0);
    });

    it('descripción vacía se guarda como null', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug, undefined, { descripcion: '   ' });
        expect(foto.descripcion).toBeNull();
    });

    it('413 con 16 MB y no deja archivos', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const res = await subir(p.token, e.slug, { uploadId: randomUUID(), file: randomBytes(16 * 1024 * 1024) });
        expect(res.status).toBe(413);
        expect(bodyOf(res)).toMatchObject({
            title: 'Foto muy pesada',
            message: 'La foto supera los 15 MB.',
            data: null
        });
        expect(existsSync(abs(`fotos/${e.id}`))).toBe(false);
    });

    it('415: un .txt renombrado a .jpg, un GIF y una imagen enorme', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const gif = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } })
            .gif()
            .toBuffer();
        const huge = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#fff' } })
            .png({ compressionLevel: 9 })
            .toBuffer();
        for (const file of [Buffer.from('hola, esto es texto'), gif, huge]) {
            const res = await subir(p.token, e.slug, { uploadId: randomUUID(), file }, 'foto.jpg');
            expect(res.status).toBe(415);
            expect(bodyOf(res)).toMatchObject({
                title: 'Formato no soportado',
                message: 'Solo se pueden subir fotos JPEG, PNG o WebP.',
                data: null
            });
        }
        expect(await db.select().from(photos).where(eq(photos.eventId, e.id))).toHaveLength(0);
        expect(existsSync(abs(`fotos/${e.id}`))).toBe(false);
    });

    it('401, 403 y 404 como en la entrada al evento', async () => {
        const e = await newEvent();
        const inList = await persona(e);
        const outside = await persona();
        const file = await jpeg();

        let res = await subir(null, e.slug, { uploadId: randomUUID(), file });
        expect(res.status).toBe(401);
        expect(bodyOf(res).title).toBe('Registro no encontrado');
        res = await subir('x'.repeat(43), e.slug, { uploadId: randomUUID(), file });
        expect(res.status).toBe(401);

        res = await subir(outside.token, e.slug, { uploadId: randomUUID(), file });
        expect(res.status).toBe(403);
        expect(bodyOf(res)).toMatchObject({ title: 'No estás en la lista', data: null });

        for (const slug of [`${SLUG_PREFIX}-no-existe`, 'ABC']) {
            res = await subir(inList.token, slug, { uploadId: randomUUID(), file });
            expect(res.status).toBe(404);
            expect(bodyOf(res)).toMatchObject({ title: 'Evento no disponible', data: null });
        }
        expect(await db.select().from(photos).where(eq(photos.eventId, e.id))).toHaveLength(0);
    });

    it('429 al pasar de 60 por minuto desde el mismo teléfono (no por IP)', async () => {
        const limited = createApp();
        const e = await newEvent();
        const p = await persona(e);
        const other = await persona(e);
        const post = (token: string) =>
            request(limited).post(`/api/album/${e.slug}/fotos`).set('X-Device-Token', token).field('uploadId', 'x');
        for (let i = 0; i < UPLOAD_MAX_PER_WINDOW; i += 1) {
            expect((await post(p.token)).status).toBe(400);
        }
        const res = await post(p.token);
        expect(res.status).toBe(429);
        expect(bodyOf(res)).toMatchObject({
            title: 'Demasiadas fotos',
            message: 'Esperá un minuto y volvé a probar.',
            data: null
        });
        // Otro teléfono (misma IP) no está limitado.
        expect((await post(other.token)).status).toBe(400);
    });
});

describe('PATCH /api/album/:slug/fotos/:fotoId', () => {
    const patch = (token: string | null, slug: string, fotoId: string, body: object = { descripcion: 'Nueva' }) => {
        const req = request(app).patch(`/api/album/${slug}/fotos/${fotoId}`);
        if (token !== null) req.set('X-Device-Token', token);
        return req.send(body);
    };

    it('el autor cambia y quita la descripción', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug, undefined, { descripcion: 'Vieja' });
        let res = await patch(p.token, e.slug, foto.id, { descripcion: '  Nueva  ' });
        expect(res.status).toBe(200);
        expect(bodyOf<FotoData>(res)).toMatchObject({
            title: 'Descripción guardada',
            data: { foto: { id: foto.id, descripcion: 'Nueva', autor: { nombre: p.name } } }
        });
        res = await patch(p.token, e.slug, foto.id, { descripcion: null });
        expect(bodyOf<FotoData>(res).data.foto.descripcion).toBeNull();
        res = await patch(p.token, e.slug, foto.id, { descripcion: '' });
        expect(bodyOf<FotoData>(res).data.foto.descripcion).toBeNull();
    });

    it('400 con body inválido', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);
        for (const body of [{}, { descripcion: 5 }, { descripcion: 'x'.repeat(301) }]) {
            const res = await patch(p.token, e.slug, foto.id, body);
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('descripcion');
        }
    });

    it('403 si es de otro participante de la lista', async () => {
        const e = await newEvent();
        const author = await persona(e);
        const other = await persona(e);
        const foto = await subirOk(author, e.slug, undefined, { descripcion: 'Mía' });
        const res = await patch(other.token, e.slug, foto.id);
        expect(res.status).toBe(403);
        expect(bodyOf(res)).toMatchObject({
            title: 'No es tu foto',
            message: 'Solo quien subió la foto puede cambiar la descripción.',
            data: null
        });
        const [row] = await db.select().from(photos).where(eq(photos.id, foto.id));
        expect(row?.description).toBe('Mía');
    });

    it('404 con foto de otro evento, inexistente, id inválido u oculta; 401 y 403 de la entrada', async () => {
        const a = await newEvent();
        const b = await newEvent();
        const p = await persona(a);
        await request(app)
            .post(`/api/eventos/${b.id}/participantes`)
            .set('Cookie', adminCookie)
            .send({ name: p.name, identidad: p.identidad });
        const fotoA = await subirOk(p, a.slug);
        const notFound = { title: 'Foto no encontrada', message: 'Puede que la hayan eliminado.', data: null };

        for (const [slug, id] of [
            [b.slug, fotoA.id],
            [a.slug, randomUUID()],
            [a.slug, 'no-es-uuid']
        ] as const) {
            const res = await patch(p.token, slug, id);
            expect(res.status).toBe(404);
            expect(bodyOf(res)).toMatchObject(notFound);
        }

        await db.update(photos).set({ hiddenAt: new Date() }).where(eq(photos.id, fotoA.id));
        expect((await patch(p.token, a.slug, fotoA.id)).status).toBe(404);

        expect((await patch(null, a.slug, fotoA.id)).status).toBe(401);
        const outside = await persona();
        expect((await patch(outside.token, a.slug, fotoA.id)).status).toBe(403);
        expect((await patch(p.token, 'ABC', fotoA.id)).status).toBe(404);
    });
});

describe('GET /api/fotos/:fotoId/imagen y /miniatura', () => {
    it('200 image/jpeg con los headers; el id no pide token', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug, await jpeg(3000, 2000));
        for (const [url, side] of [
            [foto.urls.imagen, 2560],
            [foto.urls.miniatura, 640]
        ] as const) {
            const res = await request(app)
                .get(url)
                .buffer(true)
                .parse((r, cb) => {
                    const chunks: Buffer[] = [];
                    r.on('data', (c: Buffer) => chunks.push(c));
                    r.on('end', () => cb(null, Buffer.concat(chunks)));
                });
            expect(res.status).toBe(200);
            expect(res.headers['content-type']).toBe('image/jpeg');
            expect(res.headers['cache-control']).toBe('private, max-age=3600');
            expect(res.headers['x-content-type-options']).toBe('nosniff');
            const meta = await sharp(res.body as Buffer).metadata();
            expect(Math.max(meta.width, meta.height)).toBe(side);
        }
    });

    it('404 JSON si está oculta, no existe, el id es inválido o falta el archivo', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);
        const notFound = { title: 'Foto no encontrada', message: 'Puede que la hayan eliminado.', data: null };

        await db.update(photos).set({ hiddenAt: new Date() }).where(eq(photos.id, foto.id));
        for (const url of [foto.urls.imagen, foto.urls.miniatura]) {
            const res = await request(app).get(url);
            expect(res.status).toBe(404);
            expect(bodyOf(res)).toMatchObject(notFound);
        }
        await db.update(photos).set({ hiddenAt: null }).where(eq(photos.id, foto.id));
        expect((await request(app).get(foto.urls.imagen)).status).toBe(200);

        for (const url of [`/api/fotos/${randomUUID()}/imagen`, '/api/fotos/no-es-uuid/miniatura']) {
            const res = await request(app).get(url);
            expect(res.status).toBe(404);
            expect(bodyOf(res)).toMatchObject(notFound);
        }

        const [row] = await db.select().from(photos).where(eq(photos.id, foto.id));
        await rm(abs(row?.thumbPath ?? ''));
        expect((await request(app).get(foto.urls.miniatura)).status).toBe(404);
    });
});

describe('DELETE /api/fotos/:fotoId', () => {
    it('el Admin borra la fila y los dos archivos; 404 después', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);
        const [row] = await db.select().from(photos).where(eq(photos.id, foto.id));
        expect(existsSync(abs(row?.imagePath ?? ''))).toBe(true);

        const res = await request(app).delete(`/api/fotos/${foto.id}`).set('Cookie', adminCookie);
        expect(res.status).toBe(200);
        expect(bodyOf(res)).toMatchObject({ title: 'Foto eliminada', data: null });
        expect(await db.select().from(photos).where(eq(photos.id, foto.id))).toHaveLength(0);
        expect(existsSync(abs(row?.imagePath ?? ''))).toBe(false);
        expect(existsSync(abs(row?.thumbPath ?? ''))).toBe(false);

        const again = await request(app).delete(`/api/fotos/${foto.id}`).set('Cookie', adminCookie);
        expect(again.status).toBe(404);
        expect(bodyOf(again).title).toBe('Foto no encontrada');
    });

    it('si un archivo ya no está, no es error', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);
        const [row] = await db.select().from(photos).where(eq(photos.id, foto.id));
        await rm(abs(row?.imagePath ?? ''));
        const res = await request(app).delete(`/api/fotos/${foto.id}`).set('Cookie', adminCookie);
        expect(res.status).toBe(200);
        expect(existsSync(abs(row?.thumbPath ?? ''))).toBe(false);
    });

    it('401 sin sesión y 400 con id inválido', async () => {
        const res = await request(app).delete(`/api/fotos/${randomUUID()}`);
        expect(res.status).toBe(401);
        expect(bodyOf(res).title).toBe('Sesión expirada');
        const bad = await request(app).delete('/api/fotos/no-es-uuid').set('Cookie', adminCookie);
        expect(bad.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(bad).data[0]?.path).toBe('fotoId');
    });
});

describe('las FK impiden quitar a quien tiene fotos o borrar el evento', () => {
    it('409 al quitar de la lista a alguien con fotos y 409 al borrar el evento', async () => {
        const e = await newEvent();
        const p = await persona(e);
        const foto = await subirOk(p, e.slug);

        const quitar = await request(app)
            .delete(`/api/eventos/${e.id}/participantes/${p.participante?.id}`)
            .set('Cookie', adminCookie);
        expect(quitar.status).toBe(409);
        expect(bodyOf(quitar)).toMatchObject({
            title: 'No se puede quitar de la lista',
            message: 'Tiene fotos o ganó un premio en este evento.'
        });

        const borrar = await request(app).delete(`/api/eventos/${e.id}`).set('Cookie', adminCookie);
        expect(borrar.status).toBe(409);
        expect(bodyOf(borrar).title).toBe('No se puede eliminar');

        // Sin la foto, ya se puede quitar.
        await request(app).delete(`/api/fotos/${foto.id}`).set('Cookie', adminCookie);
        const ok = await request(app)
            .delete(`/api/eventos/${e.id}/participantes/${p.participante?.id}`)
            .set('Cookie', adminCookie);
        expect(ok.status).toBe(200);
    });
});
