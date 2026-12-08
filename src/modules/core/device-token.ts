import { createHash, randomBytes } from 'node:crypto';
import type { Request } from 'express';

/**
 * Token de dispositivo del participante (contrato: docs/api/contratos.md#fase-4-registro-del-invitado).
 * 32 bytes aleatorios en base64url (43 caracteres). Viaja en el header `X-Device-Token` (no en una cookie)
 * y en la base se guarda solo su SHA-256 en hex: el token en claro se devuelve una sola vez, al registrarse.
 */

export const DEVICE_TOKEN_HEADER = 'x-device-token';
const DEVICE_TOKEN_BYTES = 32;
/** Forma de un token emitido por el backend: lo demás ni se busca en la base. */
const DEVICE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashDeviceToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Un token nuevo y su hash (lo único que se guarda). */
export function generateDeviceToken(): { token: string; tokenHash: string } {
    const token = randomBytes(DEVICE_TOKEN_BYTES).toString('base64url');
    return { token, tokenHash: hashDeviceToken(token) };
}

/** El token del header `X-Device-Token`, o `null` si no viene o no tiene la forma de un token. */
export function readDeviceToken(req: Request): string | null {
    const value = req.get(DEVICE_TOKEN_HEADER)?.trim();
    return value !== undefined && DEVICE_TOKEN_PATTERN.test(value) ? value : null;
}
