import { z } from 'zod';

/**
 * Configuración de la app. Es el único lugar que lee `process.env`:
 * el resto del código importa `env`.
 */

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/**
 * Ambientes: `local` (desarrollo), `prod` (servidor, desde la rama main) y `pruebas`
 * (solo para el ensayo local de compose.deploy.yaml: no hay ambiente de pruebas en el servidor).
 */
export const APP_ENVS = ['local', 'pruebas', 'prod'] as const;

const originList = z
    .string()
    .default('')
    .transform((value) =>
        value
            .split(',')
            .map((origin) => origin.trim())
            .filter((origin) => origin.length > 0)
    )
    .pipe(z.array(z.url({ message: 'Cada origen tiene que ser una URL (por ejemplo http://localhost:5173)' })));

/** `true`/`false`, un número de saltos o una lista de IP/subredes (lo que acepta `trust proxy` de Express). */
const trustProxy = z
    .string()
    .default('false')
    .transform((value): boolean | number | string => {
        const normalized = value.trim().toLowerCase();
        if (normalized === 'true') return true;
        if (normalized === 'false') return false;
        if (/^\d+$/.test(normalized)) return Number(normalized);
        return value.trim();
    });

export const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_ENV: z.enum(APP_ENVS, { message: 'Tiene que ser local, pruebas o prod' }).default('local'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),

    DATABASE_URL: z
        .string({ message: 'Es obligatoria' })
        .regex(/^postgres(ql)?:\/\/.+/, { message: 'Tiene que ser una URL postgres://usuario:clave@host:puerto/base' }),

    CORS_ORIGINS: originList,
    TRUST_PROXY: trustProxy,

    PUBLIC_BASE_URL: z.url({ message: 'Es obligatoria y tiene que ser una URL (por ejemplo http://localhost:5173)' }),
    UPLOADS_DIR: z.string({ message: 'Es obligatoria' }).min(1),

    SESSION_SECRET: z
        .string({ message: 'Es obligatoria' })
        .min(32, { message: 'Tiene que tener al menos 32 caracteres' }),

    ADMIN_INITIAL_USERNAME: z
        .string({ message: 'Es obligatoria' })
        .min(3, { message: 'Tiene que tener al menos 3 caracteres' }),
    ADMIN_INITIAL_PASSWORD: z
        .string({ message: 'Es obligatoria' })
        .min(8, { message: 'Tiene que tener al menos 8 caracteres' }),

    MAX_PHOTOS_PER_UPLOAD: z.coerce.number().int().min(1).default(4),

    /** Registros por minuto por IP: en el evento muchos teléfonos salen por la misma IP pública (NAT del wifi). */
    REGISTRO_MAX_POR_MINUTO: z.coerce.number().int().min(1).max(10_000).default(20)
});

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
    readonly variables: string[];

    constructor(problems: { variable: string; message: string }[]) {
        const lines = problems.map(({ variable, message }) => `  - ${variable}: ${message}`);
        super(`Configuración inválida. Revisa estas variables de entorno:\n${lines.join('\n')}`);
        this.name = 'EnvValidationError';
        this.variables = [...new Set(problems.map(({ variable }) => variable))];
    }
}

/** Valida un objeto de variables de entorno. Las variables vacías cuentan como no definidas. */
export function parseEnv(source: Record<string, string | undefined>): Env {
    const cleaned: Record<string, string> = {};
    for (const key of Object.keys(envSchema.shape)) {
        const value = source[key];
        if (value !== undefined && value.trim() !== '') {
            cleaned[key] = value;
        }
    }

    const result = envSchema.safeParse(cleaned);
    if (!result.success) {
        throw new EnvValidationError(
            result.error.issues.map((issue) => {
                const variable = issue.path.map(String).join('.') || '(general)';
                const missing = cleaned[variable] === undefined;
                return { variable, message: missing ? 'Falta (es obligatoria)' : issue.message };
            })
        );
    }
    return result.data;
}

function loadEnv(): Env {
    try {
        return parseEnv(process.env);
    } catch (error) {
        if (error instanceof EnvValidationError) {
            process.stderr.write(`\n${error.message}\n\nCopia .env.example a .env y completa los valores.\n\n`);
            process.exit(1);
        }
        throw error;
    }
}

export const env: Env = loadEnv();
