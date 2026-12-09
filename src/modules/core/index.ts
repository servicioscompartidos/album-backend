/**
 * Módulo Core: healthcheck, Admin y autenticación, personas, eventos y sus participantes, y registro del participante (y en las fases siguientes: QR y tiempo real).
 * Es la única puerta de entrada al módulo para el resto de la app y para los otros módulos.
 */
export { createCoreRouter } from './routes.js';
export { requireAdmin } from './require-admin.js';
export { requireParticipant } from './require-participant.js';
export { ensureInitialAdmin } from './service.js';
export type { Participante, SessionAdmin } from './validators.js';
export type { ImportManagerOptions } from './event-participant-import.js';
