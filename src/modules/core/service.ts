import { env } from '../../config/env.js';
import { pingDatabase } from './repository.js';
import type { HealthData, HealthLiveData } from './validators.js';

/** Liveness: no toca la base ni ningún servicio externo. */
export function getLiveness(): HealthLiveData {
    return { status: 'live', uptimeSeconds: Math.round(process.uptime()) };
}

/** Diagnóstico: el estado de la base. Nunca lanza: si la base no responde, informa `degraded`. */
export async function getHealth(): Promise<HealthData> {
    try {
        await pingDatabase();
        return { status: 'ok', db: 'ok', appEnv: env.APP_ENV };
    } catch {
        return { status: 'degraded', db: 'down', appEnv: env.APP_ENV };
    }
}
