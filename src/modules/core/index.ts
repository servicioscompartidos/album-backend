/**
 * Módulo Core: healthcheck, Admin y autenticación (y en las fases siguientes: contactos, QR y tiempo real).
 * Es la única puerta de entrada al módulo para el resto de la app y para los otros módulos.
 */
export { createCoreRouter } from './routes.js';
export { requireAdmin } from './require-admin.js';
export { ensureInitialAdmin } from './service.js';
export type { SessionAdmin } from './validators.js';
