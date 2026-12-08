import { hash, verify } from '@node-rs/argon2';

/**
 * Hash de contraseñas con argon2id (`@node-rs/argon2`, binarios precompilados).
 * Parámetros mínimos recomendados por OWASP: 19 MiB de memoria, 2 pasadas, 1 hilo.
 * El algoritmo por defecto de la librería es argon2id; el hash resultante es un string PHC
 * (`$argon2id$v=19$m=19456,t=2,p=1$...`) que guarda el salt y los parámetros.
 */
const HASH_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export async function hashPassword(password: string): Promise<string> {
    return hash(password, HASH_OPTIONS);
}

/** `true` si la contraseña coincide con el hash. Un hash mal formado cuenta como "no coincide" (no lanza). */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
    try {
        return await verify(passwordHash, password);
    } catch {
        return false;
    }
}
