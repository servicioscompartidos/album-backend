import type { SessionAdmin } from './validators.js';

/** Module augmentation de Express: el Admin con sesión que deja `requireAdmin`. */
declare global {
    namespace Express {
        interface Request {
            /** El Admin con sesión. Solo existe en las rutas que pasan por `requireAdmin`. */
            admin?: SessionAdmin;
        }
    }
}

export {};
