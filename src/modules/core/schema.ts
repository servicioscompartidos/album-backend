import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
