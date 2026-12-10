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

/* ------------------------------- Feature 2, fase 1: eventos ------------------------------- */

export const EVENT_NAME_MESSAGE = 'Escribí el nombre del evento (3 a 120 caracteres).';
export const EVENT_DATE_MESSAGE = 'Elegí la fecha del evento.';
export const EVENT_SLUG_MESSAGE = 'Usá solo minúsculas, números y guiones (3 a 60).';
export const RESERVED_SLUGS = ['admin', 'api', 'nuevo'] as const;

export const eventNameSchema = z
    .string({ message: EVENT_NAME_MESSAGE })
    .trim()
    .min(3, { message: EVENT_NAME_MESSAGE })
    .max(120, { message: EVENT_NAME_MESSAGE });

/** Descripción opcional: recortada; vacía se guarda como `null`. */
export const eventDescriptionSchema = z
    .string({ message: 'La descripción admite hasta 500 caracteres.' })
    .trim()
    .max(500, { message: 'La descripción admite hasta 500 caracteres.' })
    .transform((value) => (value === '' ? null : value))
    .nullable();

/** `YYYY-MM-DD` y que sea una fecha real del calendario. */
export const eventDateSchema = z
    .string({ message: EVENT_DATE_MESSAGE })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: EVENT_DATE_MESSAGE })
    .refine(
        (value) => {
            const [y, m, d] = value.split('-').map(Number) as [number, number, number];
            const date = new Date(Date.UTC(y, m - 1, d));
            return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
        },
        { message: EVENT_DATE_MESSAGE }
    );

export const eventSlugSchema = z
    .string({ message: EVENT_SLUG_MESSAGE })
    .min(3, { message: EVENT_SLUG_MESSAGE })
    .max(60, { message: EVENT_SLUG_MESSAGE })
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: EVENT_SLUG_MESSAGE })
    .refine((value) => !(RESERVED_SLUGS as readonly string[]).includes(value), { message: EVENT_SLUG_MESSAGE });

/** Evento en las respuestas del Admin (un solo serializador). */
export const eventoSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slug: z.string(),
    url: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime()
});
export type Evento = z.infer<typeof eventoSchema>;

export const eventoDataSchema = z.object({ evento: eventoSchema });
export type EventoData = z.infer<typeof eventoDataSchema>;

export const listarEventosDataSchema = z.object({ eventos: z.array(eventoSchema) });
export type ListarEventosData = z.infer<typeof listarEventosDataSchema>;

export const eventoIdParamsSchema = z.object({ id: z.uuid({ message: 'El id del evento no es válido.' }) });

/** Body de POST /api/eventos */
export const crearEventoBodySchema = z.object(
    {
        name: eventNameSchema,
        description: eventDescriptionSchema.optional(),
        eventDate: eventDateSchema,
        slug: eventSlugSchema.optional()
    },
    { message: 'Enviá el nombre y la fecha del evento.' }
);
export type CrearEventoBody = z.infer<typeof crearEventoBodySchema>;

/** Body de PATCH /api/eventos/:id (al menos un campo). */
export const editarEventoBodySchema = z
    .object(
        {
            name: eventNameSchema.optional(),
            description: eventDescriptionSchema.optional(),
            eventDate: eventDateSchema.optional(),
            slug: eventSlugSchema.optional()
        },
        { message: 'Enviá al menos un campo para editar.' }
    )
    .refine((body) => Object.values(body).some((value) => value !== undefined), {
        message: 'Enviá al menos un campo para editar.'
    });
export type EditarEventoBody = z.infer<typeof editarEventoBodySchema>;

/** Query de GET /api/eventos/:id/qr */
export const qrQuerySchema = z.object({
    formato: z.enum(['png', 'svg'], { message: 'El formato debe ser png o svg.' }).default('png')
});
export type QrQuery = z.infer<typeof qrQuerySchema>;

/* ------------------------------- Feature 2, fase 2: participantes del evento ------------------------------- */

export const IMPORT_MAX_ROWS = 50_000;
export const EXCLUSION_REASON_MESSAGE = 'Escribí el motivo (3 a 200 caracteres).';

/** Participante del evento en todas las respuestas (un solo serializador). Fechas en ISO 8601 UTC. */
export const participanteEventoSchema = z.object({
    id: z.uuid(),
    /** Número de boleto del evento (consecutivo, no se reutiliza). El formato `#012` lo arma el frontend. */
    boleto: z.number().int().min(1),
    persona: z.object({
        id: z.uuid(),
        name: z.string(),
        identidad: z.string().regex(/^\d{4}-\d{4}-\d{5}$/)
    }),
    asistencia: z.enum(['invitado', 'presente']),
    presenteEn: z.iso.datetime().nullable(),
    presentePor: z.enum(['admin', 'qr']).nullable(),
    excluido: z.boolean(),
    exclusion: z.object({ motivo: z.string(), fecha: z.iso.datetime() }).nullable(),
    agregadoPor: z.enum(['importacion', 'manual', 'qr']),
    createdAt: z.iso.datetime()
});
export type ParticipanteEvento = z.infer<typeof participanteEventoSchema>;

/** `data` de las respuestas que devuelven un participante (alta, edición, asistencia, exclusión). */
export const participanteEventoDataSchema = z.object({ participante: participanteEventoSchema });
export type ParticipanteEventoData = z.infer<typeof participanteEventoDataSchema>;

/** Params de las rutas `/api/eventos/:eventoId/participantes` (la raíz y la importación). */
export const eventoParticipantesParamsSchema = z.object({
    eventoId: z.uuid({ message: 'El id del evento no es válido.' })
});

/** Params de las rutas `/api/eventos/:eventoId/participantes/:participanteId` */
export const participanteEventoParamsSchema = z.object({
    eventoId: z.uuid({ message: 'El id del evento no es válido.' }),
    participanteId: z.uuid({ message: 'El id del participante no es válido.' })
});

/** Query de GET /api/eventos/:eventoId/participantes */
export const listarParticipantesQuerySchema = z.object({
    buscar: z.string().trim().max(100, { message: 'La búsqueda admite hasta 100 caracteres.' }).optional(),
    estado: z
        .enum(['todos', 'invitados', 'presentes', 'excluidos'], {
            message: 'El estado debe ser todos, invitados, presentes o excluidos.'
        })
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
export type ListarParticipantesQuery = z.infer<typeof listarParticipantesQuerySchema>;

/** `data` de GET /api/eventos/:eventoId/participantes */
export const listarParticipantesDataSchema = z.object({
    participantes: z.array(participanteEventoSchema),
    /** Del evento completo: no depende de la búsqueda ni del filtro. */
    resumen: z.object({
        total: z.number().int(),
        invitados: z.number().int(),
        presentes: z.number().int(),
        excluidos: z.number().int()
    }),
    paginacion: z.object({
        pagina: z.number().int(),
        porPagina: z.number().int(),
        total: z.number().int(),
        totalPaginas: z.number().int()
    })
});
export type ListarParticipantesData = z.infer<typeof listarParticipantesDataSchema>;

/** Body de POST /api/eventos/:eventoId/participantes (los mismos esquemas de nombre e identidad de la fase 4). */
export const agregarParticipanteBodySchema = z.object(
    { name: contactNameSchema, identidad: identidadSchema },
    { message: 'Enviá el nombre y la identidad.' }
);
export type AgregarParticipanteBody = z.infer<typeof agregarParticipanteBodySchema>;

/** Body de PATCH /api/eventos/:eventoId/participantes/:participanteId (edita a la persona; al menos un campo). */
export const editarParticipanteBodySchema = z
    .object(
        { name: contactNameSchema.optional(), identidad: identidadSchema.optional() },
        { message: 'Enviá el nombre o la identidad.' }
    )
    .refine((body) => body.name !== undefined || body.identidad !== undefined, {
        message: 'Enviá el nombre o la identidad.'
    });
export type EditarParticipanteBody = z.infer<typeof editarParticipanteBodySchema>;

/** Body de PUT /api/eventos/:eventoId/participantes/:participanteId/asistencia */
export const asistenciaBodySchema = z.object(
    { presente: z.boolean({ message: 'presente debe ser verdadero o falso.' }) },
    { message: 'Enviá si está presente o no.' }
);
export type AsistenciaBody = z.infer<typeof asistenciaBodySchema>;

/** Body de PUT /api/eventos/:eventoId/participantes/:participanteId/exclusion */
export const exclusionBodySchema = z.discriminatedUnion(
    'excluido',
    [
        z.object({
            excluido: z.literal(true),
            motivo: z
                .string({ message: EXCLUSION_REASON_MESSAGE })
                .trim()
                .min(3, { message: EXCLUSION_REASON_MESSAGE })
                .max(200, { message: EXCLUSION_REASON_MESSAGE })
        }),
        z.object({ excluido: z.literal(false) })
    ],
    { message: 'excluido debe ser verdadero o falso.' }
);
export type ExclusionBody = z.infer<typeof exclusionBodySchema>;

/** Valor crudo de una celda de la planilla: el backend valida cada fila, no el frontend. */
const celdaSchema = z.union([z.string(), z.number(), z.null()]).optional();

/** Body de POST /api/eventos/:eventoId/participantes/importaciones (hasta 10 MB de JSON). */
export const importarParticipantesBodySchema = z.object(
    {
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
    { message: 'Enviá las filas de la planilla.' }
);
export type ImportarParticipantesBody = z.infer<typeof importarParticipantesBodySchema>;

/** Params de GET /api/participantes/importaciones/:id y de su stream de eventos. */
export const importacionIdParamsSchema = z.object({ id: z.string().min(1) });

export const importacionEstadoSchema = z.enum(['procesando', 'terminada', 'fallida']);
export type ImportacionEstado = z.infer<typeof importacionEstadoSchema>;

/** Avance de una importación: `data.importacion` de los eventos `progreso`. */
export const importacionProgresoSchema = z.object({
    id: z.string(),
    eventoId: z.uuid(),
    estado: importacionEstadoSchema,
    total: z.number().int(),
    procesadas: z.number().int(),
    agregados: z.number().int(),
    /** De los `agregados`, cuántos eran personas que no existían (las demás ya estaban registradas, en otro evento o por el QR). */
    personasNuevas: z.number().int(),
    yaEnLista: z.number().int(),
    invalidas: z.number().int(),
    repetidas: z.number().int()
});
export type ImportacionProgreso = z.infer<typeof importacionProgresoSchema>;

/** Una fila inválida o repetida en el archivo (las que ya estaban en la lista no se listan). */
export const importacionAvisoSchema = z.object({
    fila: z.number().int(),
    identidad: z.string(),
    motivo: z.string()
});
export type ImportacionAviso = z.infer<typeof importacionAvisoSchema>;

/** Importación completa: `data.importacion` de `fin`, `fallo` y GET /api/participantes/importaciones/:id. */
export const importacionSchema = importacionProgresoSchema.extend({
    /** Avisos que no entraron en la lista porque se pasó el máximo de 1.000. */
    avisosOmitidos: z.number().int()
});
export type Importacion = z.infer<typeof importacionSchema>;

export const importacionDataSchema = z.object({ importacion: importacionSchema });
export type ImportacionData = z.infer<typeof importacionDataSchema>;

export const importacionProgresoDataSchema = z.object({ importacion: importacionProgresoSchema });
export type ImportacionProgresoData = z.infer<typeof importacionProgresoDataSchema>;

/** `data` de POST .../participantes/importaciones (202) y del 409 `Importación en curso` (solo `id` y `eventoId`). */
export const importacionIniciadaDataSchema = z.object({
    importacion: z.object({ id: z.string(), eventoId: z.uuid(), total: z.number().int() })
});
export type ImportacionIniciadaData = z.infer<typeof importacionIniciadaDataSchema>;

/* ------------------------------- Feature 2, fase 3: entrada al evento ------------------------------- */

/** Evento en las respuestas del participante: sin datos del Admin ni asistencia ni exclusión. */
export const eventoParticipanteSchema = z.object({
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    boleto: z.number().int().min(1)
});
export type EventoParticipante = z.infer<typeof eventoParticipanteSchema>;

export const eventosParticipanteDataSchema = z.object({ eventos: z.array(eventoParticipanteSchema) });
export type EventosParticipanteData = z.infer<typeof eventosParticipanteDataSchema>;

export const eventoParticipanteDataSchema = z.object({ evento: eventoParticipanteSchema });
export type EventoParticipanteData = z.infer<typeof eventoParticipanteDataSchema>;
