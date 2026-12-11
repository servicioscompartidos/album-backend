import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { ApiError, ApiResponse } from '../../shared/http/api-response.js';
import { unauthorized } from '../../shared/http/errors.js';
import { send } from '../../shared/http/send.js';
import { validate } from '../../shared/http/validate.js';
import { authenticateAdmin, resolveSession } from './service.js';
import { clearSessionCookie, createSessionToken, readSession, setSessionCookie } from './session.js';
import { loginBodySchema, type AuthSessionData } from './validators.js';

/** Intentos fallidos de login permitidos por IP dentro de la ventana. */
export const LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 60_000;

/**
 * Rutas de autenticación del Admin (contrato: docs/api/contratos.md#fase-3-autenticación).
 * Es una fábrica para que cada app tenga su propio contador de intentos (en memoria).
 */
export function createAuthRouter(options: { loginMaxFailed?: number } = {}): Router {
    const router = Router();

    /** 5 intentos fallidos por minuto por IP (`req.ip`, respeta `trust proxy`). Un login correcto no cuenta. */
    const loginLimiter = rateLimit({
        windowMs: LOGIN_WINDOW_MS,
        limit: options.loginMaxFailed ?? LOGIN_MAX_FAILED_ATTEMPTS,
        skipSuccessfulRequests: true,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        handler: (_req, _res, next) => {
            next(
                new ApiError({
                    statusCode: 429,
                    title: 'Demasiados intentos',
                    message: 'Esperá un minuto y volvé a probar.'
                })
            );
        }
    });

    /** POST /api/auth/login */
    router.post('/auth/login', loginLimiter, validate({ body: loginBodySchema }), async (req, res) => {
        const admin = await authenticateAdmin(req.body.username, req.body.password);
        if (admin === null) {
            throw unauthorized({
                title: 'Credenciales incorrectas',
                message: 'El usuario o la contraseña no son correctos.'
            });
        }

        const { token, expiresAt } = createSessionToken(admin);
        setSessionCookie(req, res, token);
        req.log.info({ adminId: admin.id }, 'Login del Admin');
        send(
            res,
            new ApiResponse<AuthSessionData>({
                statusCode: 200,
                title: 'Sesión iniciada',
                message: 'Ingresaste correctamente.',
                data: { admin, expiresAt: expiresAt.toISOString() }
            })
        );
    });

    /** POST /api/auth/logout — 200 siempre, haya sesión o no. */
    router.post('/auth/logout', (req, res) => {
        clearSessionCookie(req, res);
        send(res, new ApiResponse({ statusCode: 200, title: 'Sesión cerrada', message: 'Cerraste sesión.' }));
    });

    /** GET /api/auth/me — verifica la cookie y que el admin siga existiendo. */
    router.get('/auth/me', async (req, res) => {
        const cookieSession = readSession(req);
        const session = cookieSession === null ? null : await resolveSession(cookieSession);
        if (session === null) {
            throw unauthorized({ title: 'Sesión no iniciada', message: 'Iniciá sesión para continuar.' });
        }

        send(
            res,
            new ApiResponse<AuthSessionData>({
                statusCode: 200,
                title: 'Sesión activa',
                message: 'Tenés una sesión iniciada.',
                data: { admin: session.admin, expiresAt: session.expiresAt.toISOString() }
            })
        );
    });

    return router;
}
