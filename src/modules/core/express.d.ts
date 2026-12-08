import type { Participante, SessionAdmin } from './validators.js';

/** Module augmentation de Express: el Admin que deja `requireAdmin` y el participante que deja `requireParticipant`. */
declare global {
    namespace Express {
        interface Request {
            /** El Admin con sesión. Solo existe en las rutas que pasan por `requireAdmin`. */
            admin?: SessionAdmin;
            /** El participante (contacto) dueño del `X-Device-Token`. Solo existe en las rutas que pasan por `requireParticipant`. */
            participante?: Participante;
        }
    }
}

export {};
