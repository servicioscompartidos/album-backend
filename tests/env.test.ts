import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv as parseDotenv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from '../src/config/env.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const testEnv = parseDotenv(readFileSync(new URL('../.env.test', import.meta.url), 'utf8'));

describe('configuración', () => {
    it('acepta la configuración de .env.test y aplica tipos y defaults', () => {
        const { MAX_PHOTOS_PER_UPLOAD: _omitted, ...withoutMax } = testEnv;
        const env = parseEnv({ ...withoutMax, CORS_ORIGINS: 'http://a.test, http://b.test', TRUST_PROXY: '1' });

        expect(env.PORT).toBe(3001);
        expect(env.MAX_PHOTOS_PER_UPLOAD).toBe(4);
        expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
        expect(env.TRUST_PROXY).toBe(1);
    });

    it('APP_ENV es local por defecto y acepta pruebas y prod', () => {
        const { APP_ENV: _omitted, ...withoutAppEnv } = testEnv;

        expect(parseEnv(withoutAppEnv).APP_ENV).toBe('local');
        expect(parseEnv({ ...testEnv, APP_ENV: 'pruebas' }).APP_ENV).toBe('pruebas');
        expect(parseEnv({ ...testEnv, APP_ENV: 'prod' }).APP_ENV).toBe('prod');
    });

    it('rechaza un APP_ENV desconocido', () => {
        expect(() => parseEnv({ ...testEnv, APP_ENV: 'production' })).toThrow(
            /APP_ENV: Tiene que ser local, pruebas o prod/
        );
    });

    it('falla con un mensaje claro si falta DATABASE_URL', () => {
        const { DATABASE_URL: _omitted, ...withoutDb } = testEnv;

        expect(() => parseEnv(withoutDb)).toThrow(EnvValidationError);
        expect(() => parseEnv(withoutDb)).toThrow(/DATABASE_URL: Falta \(es obligatoria\)/);
    });

    it('nombra todas las variables con problemas', () => {
        try {
            parseEnv({ ...testEnv, SESSION_SECRET: 'corto', MAX_PHOTOS_PER_UPLOAD: 'muchas' });
            expect.unreachable();
        } catch (error) {
            expect(error).toBeInstanceOf(EnvValidationError);
            expect((error as EnvValidationError).variables.sort()).toEqual(['MAX_PHOTOS_PER_UPLOAD', 'SESSION_SECRET']);
            expect((error as Error).message).toMatch(/SESSION_SECRET: Tiene que tener al menos 32 caracteres/);
        }
    });

    it('el arranque del servidor corta con el mensaje si falta DATABASE_URL', () => {
        // El proceso hijo necesita el entorno del sistema (PATH, etc.) más las variables de prueba, sin DATABASE_URL.
        const childEnv: NodeJS.ProcessEnv = { ...process.env, ...testEnv, NODE_ENV: 'test' };
        delete childEnv.DATABASE_URL;

        const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
            cwd: root,
            env: childEnv,
            encoding: 'utf8',
            timeout: 30_000
        });

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('Configuración inválida');
        expect(result.stderr).toContain('DATABASE_URL: Falta (es obligatoria)');
    }, 40_000);
});
