import type { IncomingMessage } from 'node:http';
import { hostname } from 'node:os';
import { pino, type LoggerOptions } from 'pino';
import { pinoHttp } from 'pino-http';
import { env } from '../config/env.js';

/** Campos que nunca se escriben en los logs. */
const redactPaths = [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-device-token"]',
    'res.headers["set-cookie"]',
    'headers.authorization',
    'headers.cookie',
    'headers["x-device-token"]',
    'headers["set-cookie"]',
    'password',
    '*.password',
    '*.*.password',
    '*.*.*.password'
];

const options: LoggerOptions = {
    level: env.LOG_LEVEL,
    // Los campos por defecto de pino (pid, hostname) más el ambiente, en cada línea de log.
    base: { pid: process.pid, hostname: hostname(), appEnv: env.APP_ENV },
    redact: { paths: redactPaths, censor: '[REDACTED]' }
};

if (env.NODE_ENV === 'development') {
    options.transport = {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l', ignore: 'pid,hostname' }
    };
}

export const logger = pino(options);

/** URL completa del request (Express cambia `req.url` al entrar a cada router; `originalUrl` no). */
function fullUrl(req: IncomingMessage): string | undefined {
    return 'originalUrl' in req && typeof req.originalUrl === 'string' ? req.originalUrl : req.url;
}

/** Log de cada request. Usa el `req.id` que asigna el middleware `requestId` (tiene que ir antes). */
export const httpLogger = pinoHttp({
    logger,
    genReqId: (req) => req.id,
    // Logs compactos: del request, id, método, URL y headers (con los sensibles redactados); de la respuesta, el status.
    serializers: {
        req: (req: { id: unknown; method: string; url: string; headers: unknown }) => ({
            id: req.id,
            method: req.method,
            url: req.url,
            headers: req.headers
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode })
    },
    customSuccessMessage: (req, res) => `${req.method} ${fullUrl(req)} ${res.statusCode}`,
    customErrorMessage: (req, res) => `${req.method} ${fullUrl(req)} ${res.statusCode}`,
    customLogLevel: (_req, res, error) => {
        if (error !== undefined || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
    }
});
