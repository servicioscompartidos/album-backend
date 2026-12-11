import QRCode from 'qrcode';
import { env } from '../../config/env.js';
import type { ApiError } from '../../shared/http/api-response.js';
import { conflict, notFound } from '../../shared/http/errors.js';
import { pgErrorCode, PG_FOREIGN_KEY_VIOLATION, PG_UNIQUE_VIOLATION } from '../../shared/db/pg-errors.js';
import { deleteEventById, findEventById, insertEvent, listEvents, updateEventFields } from './event-repository.js';
import type { EventRow } from './schema.js';
import { RESERVED_SLUGS, type CrearEventoBody, type EditarEventoBody, type Evento } from './validators.js';

const SLUG_MAX = 60;
const SLUG_MIN = 3;
const MAX_SLUG_ATTEMPTS = 200;

/** URL pública del evento: `PUBLIC_BASE_URL/evento/<slug>` (sin doble barra). */
export function eventUrl(slug: string): string {
    return `${env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/evento/${slug}`;
}

/** Único serializador del evento para las respuestas del Admin. */
export function toEvento(row: EventRow): Evento {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        eventDate: row.eventDate,
        slug: row.slug,
        url: eventUrl(row.slug),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString()
    };
}

/** Slug base de un nombre: minúsculas, sin tildes, `ñ` → `n`, lo demás → guion, colapsado y recortado a 60. */
export function slugify(name: string): string {
    const base = name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, SLUG_MAX)
        .replace(/-+$/g, '');
    if (base.length < SLUG_MIN || (RESERVED_SLUGS as readonly string[]).includes(base)) {
        return `evento-${base}`.replace(/-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/g, '');
    }
    return base;
}

function withSuffix(base: string, attempt: number): string {
    if (attempt === 1) return base;
    const suffix = `-${attempt}`;
    return `${base.slice(0, SLUG_MAX - suffix.length).replace(/-+$/g, '')}${suffix}`;
}

function eventNotFound(): ApiError<null> {
    return notFound({ title: 'Evento no encontrado', message: 'Puede que lo hayan eliminado. Actualizá la lista.' });
}

function slugRepetido(): ApiError<{ path: string[] }> {
    return conflict({
        title: 'Slug repetido',
        message: 'Ya hay un evento con ese enlace. Elegí otro.',
        data: { path: ['slug'] }
    });
}

export async function listarEventos(): Promise<Evento[]> {
    return (await listEvents()).map(toEvento);
}

export async function obtenerEvento(id: string): Promise<Evento> {
    const row = await findEventById(id);
    if (row === null) throw eventNotFound();
    return toEvento(row);
}

/** Alta. Con slug explícito repetido: 409. Sin slug: se prueba `-2`, `-3`… (sin carreras, nunca un 500). */
export async function crearEvento(body: CrearEventoBody): Promise<Evento> {
    const common = { name: body.name, description: body.description ?? null, eventDate: body.eventDate };

    if (body.slug !== undefined) {
        const created = await insertEvent({ ...common, slug: body.slug });
        if (created === null) throw slugRepetido();
        return toEvento(created);
    }

    const base = slugify(body.name);
    for (let attempt = 1; attempt <= MAX_SLUG_ATTEMPTS; attempt += 1) {
        const created = await insertEvent({ ...common, slug: withSuffix(base, attempt) });
        if (created !== null) return toEvento(created);
    }
    throw slugRepetido();
}

export async function editarEvento(
    id: string,
    body: EditarEventoBody
): Promise<{ evento: Evento; slugCambio: boolean }> {
    const current = await findEventById(id);
    if (current === null) throw eventNotFound();
    try {
        const updated = await updateEventFields(id, body);
        if (updated === null) throw eventNotFound();
        return { evento: toEvento(updated), slugCambio: updated.slug !== current.slug };
    } catch (error) {
        if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) throw slugRepetido();
        throw error;
    }
}

export async function eliminarEvento(id: string): Promise<void> {
    try {
        if (!(await deleteEventById(id))) throw eventNotFound();
    } catch (error) {
        if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) {
            throw conflict({
                title: 'No se puede eliminar',
                message: 'El evento ya tiene participantes, fotos o rifas.'
            });
        }
        throw error;
    }
}

/** Opciones del QR: negro sobre blanco, margen 2, corrección M (PNG de 1024 px). Las usan el QR del evento y el de cada foto. */
export async function renderQr(url: string, formato: 'png' | 'svg'): Promise<Buffer | string> {
    const common = { margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#FFFFFF' } } as const;
    if (formato === 'svg') return QRCode.toString(url, { ...common, type: 'svg' });
    return QRCode.toBuffer(url, { ...common, type: 'png', width: 1024 });
}

/** QR del evento. Se genera en el momento. */
export async function generarQr(id: string, formato: 'png' | 'svg'): Promise<{ body: Buffer | string; slug: string }> {
    const row = await findEventById(id);
    if (row === null) throw eventNotFound();
    return { body: await renderQr(eventUrl(row.slug), formato), slug: row.slug };
}

/** El evento (id, slug, nombre y fecha) o el 404 `Evento no encontrado` de siempre: lo usan las rutas del Admin de otros módulos. */
export async function requireEvent(id: string): Promise<{ id: string; slug: string; name: string; eventDate: string }> {
    const row = await findEventById(id);
    if (row === null) throw eventNotFound();
    return { id: row.id, slug: row.slug, name: row.name, eventDate: row.eventDate };
}
