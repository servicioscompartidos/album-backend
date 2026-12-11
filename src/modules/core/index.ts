/**
 * Módulo Core: healthcheck, Admin y autenticación, personas, eventos y sus participantes, y registro del participante (y en las fases siguientes: QR y tiempo real).
 * Es la única puerta de entrada al módulo para el resto de la app y para los otros módulos.
 */
export { createCoreRouter, type CoreRouterOptions } from './routes.js';
export { isAdminRequest, requireAdmin } from './require-admin.js';
export { participantNotFound, requireParticipant } from './require-participant.js';
export {
    getEventSlug,
    getParticipantAuthors,
    getParticipantAuthorsWithTicket,
    resolveEventEntry,
    resolveEventEntryById,
    type EventEntry
} from './event-participant-service.js';
/** Tablas que Fotos y Rifas referencian solo para sus FK (los datos se leen por el servicio de Core). */
export { eventParticipants, events } from './schema.js';
export { renderQr, requireEvent } from './event-service.js';
export { ensureInitialAdmin } from './service.js';
export type { Participante, SessionAdmin } from './validators.js';
export type { ImportManagerOptions } from './event-participant-import.js';
