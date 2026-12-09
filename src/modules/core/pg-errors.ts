/** Código SQLSTATE de un error de `pg` (drizzle lo envuelve: el original queda en `cause`). */
export function pgErrorCode(error: unknown): string | undefined {
    let current: unknown = error;
    for (let depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth += 1) {
        if ('code' in current && typeof current.code === 'string') return current.code;
        current = 'cause' in current ? current.cause : undefined;
    }
    return undefined;
}

export const PG_UNIQUE_VIOLATION = '23505';
export const PG_FOREIGN_KEY_VIOLATION = '23503';

/** Escapa `\`, `%` y `_` para usar un texto literal dentro de un `LIKE`. */
export function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
