import { logger } from '../shared/logger.js';

/**
 * Datos de prueba. Lo corre el servicio `migrator` del deploy solo si `SEED=true`
 * (o a mano con `pnpm seed`). Todavía no hay seeds: se agregan en las fases siguientes.
 * Un seed que pise datos tiene que poder correr en cada deploy sin romper nada, o ir detrás de `SEED=true`.
 */
logger.info('No hay seeds todavía: no se cargó ningún dato');
