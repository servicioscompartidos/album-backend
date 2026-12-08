import { z } from 'zod';

/** `data` de GET /api/health/live */
export const healthLiveDataSchema = z.object({
    status: z.literal('live'),
    uptimeSeconds: z.number().int().nonnegative()
});
export type HealthLiveData = z.infer<typeof healthLiveDataSchema>;

/** Ambiente en el que corre el backend (`APP_ENV`). Desde la fase 2. */
export const appEnvSchema = z.enum(['local', 'pruebas', 'prod']);
export type AppEnv = z.infer<typeof appEnvSchema>;

/** `data` de GET /api/health (200 con la base arriba, 503 con la base caída) */
export const healthDataSchema = z.discriminatedUnion('status', [
    z.object({ status: z.literal('ok'), db: z.literal('ok'), appEnv: appEnvSchema }),
    z.object({ status: z.literal('degraded'), db: z.literal('down'), appEnv: appEnvSchema })
]);
export type HealthData = z.infer<typeof healthDataSchema>;

/* ---------------------------------- Fase 3: autenticación ---------------------------------- */

/**
 * Usuario del Admin, normalizado como se guarda en `admin_users.username`:
 * sin espacios en los extremos y en minúsculas (" Admin " entra como "admin").
 */
export const usernameSchema = z
    .string({ message: 'Escribí tu usuario' })
    .trim()
    .toLowerCase()
    .min(1, { message: 'Escribí tu usuario' });

/** Body de POST /api/auth/login */
export const loginBodySchema = z.object(
    {
        username: usernameSchema,
        // La contraseña no se recorta ni se normaliza: se compara tal cual.
        password: z.string({ message: 'Escribí tu contraseña' }).min(1, { message: 'Escribí tu contraseña' })
    },
    { message: 'Enviá el usuario y la contraseña' }
);
export type LoginBody = z.infer<typeof loginBodySchema>;

/** El Admin con sesión. */
export const sessionAdminSchema = z.object({
    id: z.uuid(),
    username: z.string()
});
export type SessionAdmin = z.infer<typeof sessionAdminSchema>;

/** `data` de POST /api/auth/login y de GET /api/auth/me */
export const authSessionDataSchema = z.object({
    admin: sessionAdminSchema,
    /** Cuándo vence la sesión (ISO 8601 en UTC): 12 horas después del login. */
    expiresAt: z.iso.datetime()
});
export type AuthSessionData = z.infer<typeof authSessionDataSchema>;

/* ------------------------------- Fase 4: registro del invitado ------------------------------- */

export const IDENTIDAD_MESSAGE = 'Escribí una identidad válida (0000-0000-00000).';
export const NAME_MESSAGE = 'Escribí tu nombre.';

/**
 * Identidad de Honduras (13 dígitos, 4-4-5). Acepta los 13 dígitos con o sin guiones en su lugar
 * (y espacios alrededor) y la transforma a la forma con guiones, que es como se guarda y se compara:
 * "0801199704643", "0801-1997-04643" y " 0801-1997-04643 " → "0801-1997-04643".
 */
export const identidadSchema = z
    .string({ message: IDENTIDAD_MESSAGE })
    .trim()
    .regex(/^\d{4}-?\d{4}-?\d{5}$/, { message: IDENTIDAD_MESSAGE })
    .transform((value) => {
        const digits = value.replaceAll('-', '');
        return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
    });

/** Nombre de un contacto: sin espacios en los extremos, entre 2 y 100 caracteres. */
export const contactNameSchema = z
    .string({ message: NAME_MESSAGE })
    .trim()
    .min(2, { message: NAME_MESSAGE })
    .max(100, { message: NAME_MESSAGE });

/** Body de POST /api/participantes/registro */
export const registroBodySchema = z.object(
    {
        name: contactNameSchema,
        identidad: identidadSchema
    },
    { message: 'Enviá tu nombre y tu identidad.' }
);
export type RegistroBody = z.infer<typeof registroBodySchema>;

/** El participante registrado (un contacto). `identidad` siempre con guiones. */
export const participanteSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    identidad: z.string().regex(/^\d{4}-\d{4}-\d{5}$/)
});
export type Participante = z.infer<typeof participanteSchema>;

/** `data` de POST /api/participantes/registro */
export const registroDataSchema = z.object({
    participante: participanteSchema,
    /** Token del dispositivo. Se devuelve solo acá: el frontend lo guarda y lo manda en `X-Device-Token`. */
    token: z.string().min(1)
});
export type RegistroData = z.infer<typeof registroDataSchema>;

/** `data` de GET /api/participantes/me */
export const participanteMeDataSchema = z.object({
    participante: participanteSchema
});
export type ParticipanteMeData = z.infer<typeof participanteMeDataSchema>;
