import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import type { SessionAdmin } from './validators.js';

/**
 * Sesión del Admin en una cookie firmada (sin tabla de sesiones ni JWT).
 * Valor: `base64url(JSON{ sub, username, exp })` + `.` + `base64url(HMAC-SHA256(payload, SESSION_SECRET))`.
 * El vencimiento (`exp`, segundos desde epoch) va dentro del valor firmado: no se confía solo en el `Max-Age`.
 */

export const SESSION_COOKIE_NAME = 'album_admin';
/** 12 horas. */
export const SESSION_TTL_SECONDS = 43_200;

/** Lo que va firmado dentro de la cookie. */
const sessionPayloadSchema = z.object({
    sub: z.uuid(),
    username: z.string().min(1),
    exp: z.number().int().positive()
});
export type SessionPayload = z.infer<typeof sessionPayloadSchema>;

/** Una sesión válida: el Admin y cuándo vence. */
export type Session = { admin: SessionAdmin; expiresAt: Date };

function sign(encodedPayload: string): string {
    return createHmac('sha256', env.SESSION_SECRET).update(encodedPayload).digest('base64url');
}

function nowSeconds(): number {
    return Math.floor(Date.now() / 1000);
}

/** Firma un payload tal cual (las pruebas lo usan para fabricar cookies vencidas). */
export function encodeSession(payload: SessionPayload): string {
    const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    return `${encodedPayload}.${sign(encodedPayload)}`;
}

/** Crea el valor de la cookie para un Admin, con vencimiento a 12 horas. */
export function createSessionToken(admin: SessionAdmin): { token: string; expiresAt: Date } {
    const exp = nowSeconds() + SESSION_TTL_SECONDS;
    return {
        token: encodeSession({ sub: admin.id, username: admin.username, exp }),
        expiresAt: new Date(exp * 1000)
    };
}

/** Verifica firma, forma y vencimiento. Cualquier problema = `null` (sin sesión); nunca lanza. */
export function verifySessionToken(token: string): Session | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encodedPayload, signature] = parts as [string, string];

    const expected = Buffer.from(sign(encodedPayload), 'utf8');
    const received = Buffer.from(signature, 'utf8');
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;

    let json: unknown;
    try {
        json = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    } catch {
        return null;
    }

    const parsed = sessionPayloadSchema.safeParse(json);
    if (!parsed.success || parsed.data.exp <= nowSeconds()) return null;

    return {
        admin: { id: parsed.data.sub, username: parsed.data.username },
        expiresAt: new Date(parsed.data.exp * 1000)
    };
}

/** Lee y verifica la cookie de sesión del request (necesita `cookie-parser`). */
export function readSession(req: Request): Session | null {
    const value: unknown = req.cookies[SESSION_COOKIE_NAME];
    return typeof value === 'string' && value.length > 0 ? verifySessionToken(value) : null;
}

/** Atributos de la cookie. `Secure` solo si el request llegó por HTTPS (con `trust proxy`, según `X-Forwarded-Proto`). */
function cookieOptions(req: Request): CookieOptions {
    return { httpOnly: true, sameSite: 'lax', path: '/api', secure: req.secure };
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
    res.cookie(SESSION_COOKIE_NAME, token, { ...cookieOptions(req), maxAge: SESSION_TTL_SECONDS * 1000 });
}

/** Borra la cookie: valor vacío, mismos atributos y `Max-Age=0`. */
export function clearSessionCookie(req: Request, res: Response): void {
    res.cookie(SESSION_COOKIE_NAME, '', { ...cookieOptions(req), maxAge: 0 });
}
