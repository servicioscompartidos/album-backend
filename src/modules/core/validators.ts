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
