import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';

/** Las pruebas corren contra la base de pruebas, con las variables de `.env.test`. */
const testEnv = parseEnv(readFileSync(new URL('./.env.test', import.meta.url), 'utf8'));

export default defineConfig({
    test: {
        include: ['tests/**/*.test.ts'],
        environment: 'node',
        env: testEnv,
        globalSetup: ['tests/global-setup.ts'],
        // Las pruebas de imágenes (sharp) cargan la CPU: los ganchos y las pruebas necesitan más margen.
        hookTimeout: 60_000,
        testTimeout: 30_000
    }
});
