import { index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { eventParticipants, events } from '../core/index.js';

/**
 * Fotos de un evento. Pertenecen al evento y al participante del evento que las subió (`ON DELETE RESTRICT`:
 * con fotos no se borra el evento ni se quita a la persona de la lista). Los archivos viven en disco
 * (`image_path` y `thumb_path`, relativos a `UPLOADS_DIR`). `upload_id` lo manda el teléfono y hace idempotente el reintento.
 */
export const photos = pgTable(
    'photos',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        eventId: uuid('event_id')
            .notNull()
            .references(() => events.id, { onDelete: 'restrict' }),
        eventParticipantId: uuid('event_participant_id')
            .notNull()
            .references(() => eventParticipants.id, { onDelete: 'restrict' }),
        uploadId: uuid('upload_id').notNull(),
        description: text('description'),
        width: integer('width').notNull(),
        height: integer('height').notNull(),
        imagePath: text('image_path').notNull(),
        thumbPath: text('thumb_path').notNull(),
        sizeBytes: integer('size_bytes').notNull(),
        /** Si está oculta (la usa la moderación de la fase 3). */
        hiddenAt: timestamp('hidden_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date())
    },
    (table) => [
        unique('photos_upload_id_unique').on(table.uploadId),
        // Para el cursor del álbum (fase 2): más reciente primero.
        index('photos_event_created_idx').on(table.eventId, table.createdAt.desc(), table.id.desc()),
        index('photos_event_participant_id_idx').on(table.eventParticipantId)
    ]
);

export type PhotoRow = typeof photos.$inferSelect;
