/**
 * Módulo Fotos: subida, miniaturas y borrado de fotos (y en las fases siguientes: álbum, moderación, presentación).
 * Solo importa de Core, y solo a través de `core/index.ts`.
 */
export { createPhotosRouter } from './routes.js';
export { startAlbumRetention } from './album-changes.js';
