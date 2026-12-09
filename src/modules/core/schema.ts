import { sql } from 'drizzle-orm';
import { check, date, index, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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

/** Estado de un contacto. Solo los activos entran en los sorteos (Rifas). */
export const contactStatus = pgEnum('contact_status', ['activo', 'desactivado']);

/** Por qué está desactivado un contacto (fase 5): lo desactivó el Admin (`manual`) o ganó un premio (`premio`, lo escribe el sorteo de Rifas). */
export const contactDeactivationKind = pgEnum('contact_deactivation_kind', ['manual', 'premio']);

/** Cómo llegó el contacto a la lista: registro del invitado en `/`, alta manual del Admin o importación. */
export const contactOrigin = pgEnum('contact_origin', ['registro', 'manual', 'importacion']);

/**
 * Contactos: la lista compartida entre módulos (Fotos y Rifas la leen a través del servicio de Core).
 * `identidad` se guarda siempre normalizada con guiones (`0000-0000-00000`, ver `identidadSchema`) y es única.
 * `status`, `deactivation_reason` y `deactivated_at` los usan la gestión de contactos (fase 5) y Rifas.
 */
export const contacts = pgTable(
    'contacts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        identidad: text('identidad').notNull().unique(),
        status: contactStatus('status').notNull().default('activo'),
        deactivationKind: contactDeactivationKind('deactivation_kind'),
        deactivationReason: text('deactivation_reason'),
        deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
        origin: contactOrigin('origin').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date())
    },
    (table) => [
        // activo ⇔ sin datos de desactivación; desactivado ⇒ tipo y fecha presentes.
        check(
            'contacts_deactivation_consistent',
            sql`(${table.status} = 'activo' AND ${table.deactivationKind} IS NULL AND ${table.deactivationReason} IS NULL AND ${table.deactivatedAt} IS NULL)
                OR (${table.status} = 'desactivado' AND ${table.deactivationKind} IS NOT NULL AND ${table.deactivatedAt} IS NOT NULL)`
        )
    ]
);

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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .notNull()
        .defaultNow()
        .$onUpdate(() => new Date())
});

export type EventRow = typeof events.$inferSelect;
