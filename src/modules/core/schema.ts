import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

/**
 * Tablas de Drizzle del módulo Core. Se reexportan desde `src/db/schema.ts`
 * (lo usan drizzle-kit para las migraciones y el cliente de Drizzle).
 */

/**
 * Usuarios Admin (el único rol de gestión). No son contactos.
 * `username` se guarda normalizado (`trim` + minúsculas, ver `normalizeUsername`) y es único.
 */
export const adminUsers = pgTable('admin_users', {
    id: uuid('id').primaryKey().defaultRandom(),
    username: text('username').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .notNull()
        .defaultNow()
        .$onUpdate(() => new Date()),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true })
});

export type AdminUser = typeof adminUsers.$inferSelect;
export type NewAdminUser = typeof adminUsers.$inferInsert;

/* ------------------------------- Fase 4: contactos y sesiones ------------------------------- */

/** Cómo llegó el contacto a la lista: registro del invitado en `/`, alta manual del Admin o importación. */
export const contactOrigin = pgEnum('contact_origin', ['registro', 'manual', 'importacion']);

/**
 * Contactos (las personas): la lista compartida entre módulos (Fotos y Rifas la leen a través del servicio de Core).
 * `identidad` se guarda siempre normalizada con guiones (`0000-0000-00000`, ver `identidadSchema`) y es única.
 * No tienen estado global: asistencia y exclusión del sorteo son de cada evento (`event_participants`).
 */
export const contacts = pgTable('contacts', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    identidad: text('identidad').notNull().unique(),
    origin: contactOrigin('origin').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .notNull()
        .defaultNow()
        .$onUpdate(() => new Date())
});

export type Contact = typeof contacts.$inferSelect;
export type NewContact = typeof contacts.$inferInsert;

/**
 * Sesiones de dispositivo del participante: una por cada registro en `/` (un contacto puede tener varios teléfonos).
 * El token nunca se guarda en claro: solo su SHA-256 en hex (`token_hash`). Se borran con el contacto.
 */
export const deviceSessions = pgTable(
    'device_sessions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        contactId: uuid('contact_id')
            .notNull()
            .references(() => contacts.id, { onDelete: 'cascade' }),
        tokenHash: text('token_hash').notNull().unique(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow()
    },
    (table) => [index('device_sessions_contact_id_idx').on(table.contactId)]
);

export type DeviceSession = typeof deviceSessions.$inferSelect;

/* ------------------------------- Feature 2, fase 1: eventos ------------------------------- */

/**
 * Eventos: el centro del sistema (los usan Fotos y Rifas). `event_date` es una fecha sin hora (`YYYY-MM-DD`).
 * `slug` es único y arma la URL pública `/evento/<slug>`.
 */
export const events = pgTable('events', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    description: text('description'),
    eventDate: date('event_date', { mode: 'string' }).notNull(),
    slug: text('slug').notNull().unique(),
    /** Contador de boletos del evento: el último número asignado. Nunca baja (los números no se reutilizan). */
    lastTicketNumber: integer('last_ticket_number').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .notNull()
        .defaultNow()
        .$onUpdate(() => new Date())
});

export type EventRow = typeof events.$inferSelect;

/* ------------------------------- Feature 2, fase 2: participantes del evento ------------------------------- */

/** Asistencia a un evento: `invitado` (en la lista) o `presente` (ya llegó). */
export const eventAttendance = pgEnum('event_attendance', ['invitado', 'presente']);

/** Quién marcó la presencia: el Admin pasando lista o la persona al entrar por el QR. */
export const eventPresenceSource = pgEnum('event_presence_source', ['admin', 'qr']);

/** Cómo entró a la lista del evento: importación, alta manual del Admin o entrada por el QR. */
export const eventParticipantOrigin = pgEnum('event_participant_origin', ['importacion', 'manual', 'qr']);

/**
 * Participantes de un evento: la lista de asistencia (boleto, invitado o presente, excluido del sorteo).
 * `ticket_number` es consecutivo por evento y no se reutiliza (el contador vive en `events.last_ticket_number`).
 * Rifas va a referenciar esta tabla con `ON DELETE RESTRICT`.
 */
export const eventParticipants = pgTable(
    'event_participants',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        eventId: uuid('event_id')
            .notNull()
            .references(() => events.id, { onDelete: 'restrict' }),
        contactId: uuid('contact_id')
            .notNull()
            .references(() => contacts.id, { onDelete: 'restrict' }),
        ticketNumber: integer('ticket_number').notNull(),
        attendance: eventAttendance('attendance').notNull().default('invitado'),
        presentAt: timestamp('present_at', { withTimezone: true }),
        presentBy: eventPresenceSource('present_by'),
        excludedAt: timestamp('excluded_at', { withTimezone: true }),
        excludedReason: text('excluded_reason'),
        addedVia: eventParticipantOrigin('added_via').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date())
    },
    (table) => [
        unique('event_participants_event_contact_unique').on(table.eventId, table.contactId),
        unique('event_participants_event_ticket_unique').on(table.eventId, table.ticketNumber),
        index('event_participants_contact_id_idx').on(table.contactId),
        // invitado ⇔ sin datos de presencia; presente ⇒ fecha y origen presentes.
        check(
            'event_participants_presence_consistent',
            sql`(${table.attendance} = 'invitado' AND ${table.presentAt} IS NULL AND ${table.presentBy} IS NULL)
                OR (${table.attendance} = 'presente' AND ${table.presentAt} IS NOT NULL AND ${table.presentBy} IS NOT NULL)`
        ),
        // excluido ⇔ fecha y motivo juntos.
        check(
            'event_participants_exclusion_consistent',
            sql`(${table.excludedAt} IS NULL AND ${table.excludedReason} IS NULL)
                OR (${table.excludedAt} IS NOT NULL AND ${table.excludedReason} IS NOT NULL)`
        )
    ]
);

export type EventParticipantRow = typeof eventParticipants.$inferSelect;
