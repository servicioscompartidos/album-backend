import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type Router } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { createCoreRouter } from './modules/core/index.js';
import { photosRouter } from './modules/photos/index.js';
import { rafflesRouter } from './modules/raffles/index.js';
import { errorHandler } from './shared/http/error-handler.js';
import { notFoundHandler } from './shared/http/not-found.js';
import { requestId } from './shared/http/request-id.js';
import { httpLogger } from './shared/logger.js';

export type CreateAppOptions = {
    /** Routers extra montados bajo `/api` antes del 404 (solo para pruebas). */
    extraRouters?: Router[];
};

/** Arma la app de Express sin llamar a `listen` (así se puede testear con supertest). */
export function createApp(options: CreateAppOptions = {}): Express {
    const app = express();

    app.set('trust proxy', env.TRUST_PROXY);

    app.use(requestId);
    app.use(httpLogger);
    app.use(helmet());
    app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
    app.use(express.json({ limit: '1mb' }));
    // Sin secreto: la cookie de sesión del Admin trae su propia firma (src/modules/core/session.ts).
    app.use(cookieParser());

    const api = express.Router();
    api.use(createCoreRouter());
    api.use(photosRouter);
    api.use(rafflesRouter);
    for (const router of options.extraRouters ?? []) {
        api.use(router);
    }
    app.use('/api', api);

    app.use(notFoundHandler);
    app.use(errorHandler);

    return app;
}
