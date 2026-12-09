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

/* ------------------------------- Fase 5: contactos del Admin ------------------------------- */

export const IMPORT_MAX_ROWS = 50_000;

/** Contacto en las respuestas del Admin (un solo serializador). Fechas en ISO 8601 UTC. */
export const contactoSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    identidad: z.string().regex(/^\d{4}-\d{4}-\d{5}$/),
    status: z.enum(['activo', 'desactivado']),
    deactivationKind: z.enum(['manual', 'premio']).nullable(),
    deactivationReason: z.string().nullable(),
    deactivatedAt: z.iso.datetime().nullable(),
    origin: z.enum(['registro', 'manual', 'importacion']),
    createdAt: z.iso.datetime()
});
export type Contacto = z.infer<typeof contactoSchema>;

/** `data` de las respuestas que devuelven un contacto (alta, edición, desactivar, reactivar). */
export const contactoDataSchema = z.object({ contacto: contactoSchema });
export type ContactoData = z.infer<typeof contactoDataSchema>;

/** Params de las rutas `/api/contactos/:id/...` */
export const contactoIdParamsSchema = z.object({
    id: z.uuid({ message: 'El id del contacto no es válido.' })
});

/** Query de GET /api/contactos */
export const listarContactosQuerySchema = z.object({
    buscar: z.string().trim().max(100, { message: 'La búsqueda admite hasta 100 caracteres.' }).optional(),
    estado: z
        .enum(['todos', 'activos', 'desactivados'], { message: 'El estado debe ser todos, activos o desactivados.' })
        .default('todos'),
    pagina: z.coerce
        .number({ message: 'La página debe ser un número.' })
        .int()
        .min(1, { message: 'La página mínima es 1.' })
        .default(1),
    porPagina: z.coerce
        .number({ message: 'El tamaño de página debe ser un número.' })
        .int()
        .min(1, { message: 'El tamaño de página mínimo es 1.' })
        .max(100, { message: 'El tamaño de página máximo es 100.' })
        .default(50)
});
export type ListarContactosQuery = z.infer<typeof listarContactosQuerySchema>;

/** `data` de GET /api/contactos */
export const listarContactosDataSchema = z.object({
    contactos: z.array(contactoSchema),
    paginacion: z.object({
        pagina: z.number().int(),
        porPagina: z.number().int(),
        total: z.number().int(),
        totalPaginas: z.number().int()
    }),
    resumen: z.object({
        total: z.number().int(),
        activos: z.number().int(),
        desactivados: z.number().int(),
        desactivadosPorPremio: z.number().int()
    })
});
export type ListarContactosData = z.infer<typeof listarContactosDataSchema>;

/** Body de POST /api/contactos (los mismos esquemas de nombre e identidad de la fase 4). */
export const crearContactoBodySchema = z.object(
    { name: contactNameSchema, identidad: identidadSchema },
    { message: 'Enviá el nombre y la identidad.' }
);
export type CrearContactoBody = z.infer<typeof crearContactoBodySchema>;

/** Body de PATCH /api/contactos/:id (al menos un campo). */
export const editarContactoBodySchema = z
    .object(
        { name: contactNameSchema.optional(), identidad: identidadSchema.optional() },
        { message: 'Enviá el nombre o la identidad.' }
    )
    .refine((body) => body.name !== undefined || body.identidad !== undefined, {
        message: 'Enviá el nombre o la identidad.'
    });
export type EditarContactoBody = z.infer<typeof editarContactoBodySchema>;

/** Body (opcional) de POST /api/contactos/:id/reactivar */
export const reactivarContactoBodySchema = z
    .object({ confirmar: z.boolean({ message: 'confirmar debe ser verdadero o falso.' }).optional() })
    .optional();
export type ReactivarContactoBody = z.infer<typeof reactivarContactoBodySchema>;

/** Valor crudo de una celda de la planilla: el backend valida cada fila, no el frontend. */
const celdaSchema = z.union([z.string(), z.number(), z.null()]).optional();

/** Body de POST /api/contactos/importaciones (hasta 10 MB de JSON). */
export const importarContactosBodySchema = z.object(
    {
        nombreArchivo: z
            .string({ message: 'Enviá el nombre del archivo.' })
            .trim()
            .min(1, { message: 'Enviá el nombre del archivo.' })
            .max(255, { message: 'El nombre del archivo es demasiado largo.' }),
        filas: z
            .array(
                z.object({
                    /** Número de fila en la planilla (el encabezado es la fila 1). */
                    fila: z.number().int().min(1),
                    name: celdaSchema,
                    identidad: celdaSchema
                }),
                { message: 'Enviá las filas de la planilla.' }
            )
            .min(1, { message: 'La planilla no tiene filas para importar.' })
            .max(IMPORT_MAX_ROWS, { message: 'Podés importar hasta 50.000 filas por vez.' })
    },
    { message: 'Enviá el nombre del archivo y las filas.' }
);
export type ImportarContactosBody = z.infer<typeof importarContactosBodySchema>;

/** Params de GET /api/contactos/importaciones/:id y de su stream de eventos. */
export const importacionIdParamsSchema = z.object({ id: z.string().min(1) });

export const importacionEstadoSchema = z.enum(['procesando', 'terminada', 'fallida']);
export type ImportacionEstado = z.infer<typeof importacionEstadoSchema>;

/** Avance de una importación: `data.importacion` de los eventos `progreso`. */
export const importacionProgresoSchema = z.object({
    id: z.string(),
    estado: importacionEstadoSchema,
    total: z.number().int(),
    procesadas: z.number().int(),
    creadas: z.number().int(),
    yaExistian: z.number().int(),
    invalidas: z.number().int(),
    repetidas: z.number().int()
});
export type ImportacionProgreso = z.infer<typeof importacionProgresoSchema>;

/** Una fila inválida o repetida (las que ya existían no se listan). */
export const importacionAvisoSchema = z.object({
    fila: z.number().int(),
    identidad: z.string(),
    motivo: z.string()
});
export type ImportacionAviso = z.infer<typeof importacionAvisoSchema>;

/** Importación completa: `data.importacion` de `fin`, `fallo` y GET /api/contactos/importaciones/:id. */
export const importacionSchema = importacionProgresoSchema.extend({
    nombreArchivo: z.string(),
    /** Avisos que no entraron en la lista porque se pasó el máximo de 1.000. */
    avisosOmitidos: z.number().int()
});
export type Importacion = z.infer<typeof importacionSchema>;

export const importacionDataSchema = z.object({ importacion: importacionSchema });
export type ImportacionData = z.infer<typeof importacionDataSchema>;

export const importacionProgresoDataSchema = z.object({ importacion: importacionProgresoSchema });
export type ImportacionProgresoData = z.infer<typeof importacionProgresoDataSchema>;

/** `data` de POST /api/contactos/importaciones (202) y del 409 `Importación en curso` (solo `id`). */
export const importacionIniciadaDataSchema = z.object({
    importacion: z.object({ id: z.string(), total: z.number().int() })
});
export type ImportacionIniciadaData = z.infer<typeof importacionIniciadaDataSchema>;
