/**
 * Reexporta las tablas de Drizzle de todos los módulos.
 * Lo usan drizzle-kit (para generar migraciones) y el cliente de Drizzle.
 * Cada módulo define sus tablas en `src/modules/<modulo>/schema.ts` y se agrega acá.
 */
export * from '../modules/core/schema.js';
export * from '../modules/photos/schema.js';
export * from '../modules/raffles/schema.js';
