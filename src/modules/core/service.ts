import { randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../shared/logger.js';
import { generateDeviceToken, hashDeviceToken } from './device-token.js';
import { hashPassword, verifyPassword } from './password.js';
import {
    countAdmins,
    findAdminById,
    findAdminByUsername,
    findDeviceSessionByTokenHash,
    insertAdminIfAbsent,
    pingDatabase,
    registerContactSession,
    touchDeviceSession,
    updateLastLogin
} from './repository.js';
import type { Session } from './session.js';
import type { HealthData, HealthLiveData, Participante, RegistroBody, SessionAdmin } from './validators.js';

/** Liveness: no toca la base ni ningún servicio externo. */
export function getLiveness(): HealthLiveData {
    return { status: 'live', uptimeSeconds: Math.round(process.uptime()) };
}

/** Diagnóstico: el estado de la base. Nunca lanza: si la base no responde, informa `degraded`. */
export async function getHealth(): Promise<HealthData> {
    try {
        await pingDatabase();
        return { status: 'ok', db: 'ok', appEnv: env.APP_ENV };
    } catch {
        return { status: 'degraded', db: 'down', appEnv: env.APP_ENV };
    }
}

/* ---------------------------------- Admin y autenticación ---------------------------------- */

/** Forma en que se guarda y se busca el usuario: sin espacios en los extremos y en minúsculas. */
export function normalizeUsername(username: string): string {
    return username.trim().toLowerCase();
}

/**
 * Crea el admin inicial (`ADMIN_INITIAL_USERNAME` / `ADMIN_INITIAL_PASSWORD`) si la tabla no tiene ningún admin.
 * Si ya hay alguno, no hace nada (no pisa la clave). Seguro con dos procesos a la vez: el insert es
 * `ON CONFLICT DO NOTHING` sobre `username`. Devuelve `true` si lo creó.
 */
export async function ensureInitialAdmin(): Promise<boolean> {
    if ((await countAdmins()) > 0) return false;

    const username = normalizeUsername(env.ADMIN_INITIAL_USERNAME);
    const created = await insertAdminIfAbsent(username, await hashPassword(env.ADMIN_INITIAL_PASSWORD));
    if (created === null) return false;

    logger.info({ adminId: created.id, username: created.username }, 'Admin inicial creado');
    return true;
}

/**
 * Hash de relleno para verificar contra algo cuando el usuario no existe: así el login tarda lo mismo
 * con un usuario inexistente que con una clave incorrecta. Se calcula una sola vez, la primera vez que hace falta.
 */
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
    dummyHash ??= hashPassword(randomBytes(32).toString('base64url'));
    return dummyHash;
}

/** Verifica usuario y contraseña. Devuelve el admin (y registra el acceso) o `null` si no son correctos. */
export async function authenticateAdmin(username: string, password: string): Promise<SessionAdmin | null> {
    const admin = await findAdminByUsername(normalizeUsername(username));
    if (admin === null) {
        await verifyPassword(await getDummyHash(), password);
        return null;
    }
    if (!(await verifyPassword(admin.passwordHash, password))) return null;

    await updateLastLogin(admin.id, new Date());
    return { id: admin.id, username: admin.username };
}

/** La sesión de la cookie, solo si el admin todavía existe (lo usa `GET /api/auth/me`). */
export async function resolveSession(session: Session): Promise<Session | null> {
    const admin = await findAdminById(session.admin.id);
    if (admin === null) return null;
    return { admin: { id: admin.id, username: admin.username }, expiresAt: session.expiresAt };
}

/* ---------------------------------- Participantes (registro del invitado) ---------------------------------- */

/**
 * Registra al invitado: reutiliza el contacto de esa identidad (conservando su nombre) o lo crea,
 * y le abre una sesión de dispositivo nueva. `body` ya viene validado (identidad normalizada con guiones).
 * Devuelve el participante, el token en claro (única vez que existe fuera del request) y si el contacto es nuevo.
 */
export async function registerParticipante(
    body: RegistroBody
): Promise<{ participante: Participante; token: string; created: boolean }> {
    const { token, tokenHash } = generateDeviceToken();
    const { contact, created } = await registerContactSession({
        name: body.name,
        identidad: body.identidad,
        tokenHash
    });
    return { participante: { id: contact.id, name: contact.name, identidad: contact.identidad }, token, created };
}

/**
 * El participante dueño del token, o `null` si el token es `null` o no existe (o su contacto se borró).
 * Con `touch`, además actualiza `last_seen_at` de la sesión (lo hace `GET /api/participantes/me`).
 */
export async function resolveParticipante(
    token: string | null,
    options: { touch?: boolean } = {}
): Promise<Participante | null> {
    if (token === null) return null;
    const session = await findDeviceSessionByTokenHash(hashDeviceToken(token));
    if (session === null) return null;
    if (options.touch === true) await touchDeviceSession(session.sessionId, new Date());
    return session.contact;
}
