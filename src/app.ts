import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type Router } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { createCoreRouter, type CoreRouterOptions, type ImportManagerOptions } from './modules/core/index.js';
import { isImportRequest } from './modules/core/event-participant-routes.js';
import { createPhotosRouter } from './modules/photos/index.js';
import { rafflesRouter } from './modules/raffles/index.js';
import { errorHandler } from './shared/http/error-handler.js';
import { notFoundHandler } from './shared/http/not-found.js';
import { requestId } from './shared/http/request-id.js';
import { httpLogger } from './shared/logger.js';

export type CreateAppOptions = {
    /** Routers extra montados bajo `/api` antes del 404 (solo para pruebas). */
    extraRouters?: Router[];
    /** Ajustes de la importación de participantes (tamaño de lote, retención): solo para pruebas. */
    importOptions?: ImportManagerOptions;
    /** Pisa `TRUST_PROXY` (solo para pruebas de proxy). */
    trustProxy?: boolean | number | string;
    /** Pisa los límites por IP (solo para pruebas). */
    limits?: CoreRouterOptions['limits'];
};

/** Arma la app de Express sin llamar a `listen` (así se puede testear con supertest). */
export function createApp(options: CreateAppOptions = {}): Express {
    const app = express();

    app.set('trust proxy', options.trustProxy ?? env.TRUST_PROXY);

    app.use(requestId);
    app.use(httpLogger);
    app.use(helmet());
    app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
    // La importación de participantes trae su propio parser (10 MB): el global la saltea.
    const jsonParser = express.json({ limit: '1mb' });
    app.use((req, res, next) => {
        if (isImportRequest(req.method, req.originalUrl.split('?')[0] ?? req.path)) {
            next();
            return;
        }
        jsonParser(req, res, next);
    });
    // Sin secreto: la cookie de sesión del Admin trae su propia firma (src/modules/core/session.ts).
    app.use(cookieParser());

    const api = express.Router();
    api.use(createCoreRouter({ import: options.importOptions, limits: options.limits }));
    api.use(createPhotosRouter());
    api.use(rafflesRouter);
    for (const router of options.extraRouters ?? []) {
        api.use(router);
    }
    app.use('/api', api);

    app.use(notFoundHandler);
    app.use(errorHandler);

    return app;
}
