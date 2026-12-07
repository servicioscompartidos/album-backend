import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    { ignores: ['dist/', 'drizzle/', 'node_modules/', 'coverage/', 'docs/'] },
    js.configs.recommended,
    ...tseslint.configs.recommendedTypeChecked,
    {
        languageOptions: {
            globals: globals.node,
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname
            }
        },
        rules: {
            '@typescript-eslint/no-explicit-any': 'error',
            '@typescript-eslint/consistent-type-imports': 'error',
            '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }]
        }
    },
    {
        // La configuración sale solo de `env`: el código de la app nunca lee process.env.
        files: ['src/**/*.ts', 'drizzle.config.ts'],
        ignores: ['src/config/env.ts'],
        rules: {
            'no-restricted-properties': [
                'error',
                {
                    object: 'process',
                    property: 'env',
                    message: 'Leé la configuración desde `env` (src/config/env.ts).'
                }
            ]
        }
    },
    {
        files: ['**/*.js'],
        ...tseslint.configs.disableTypeChecked
    },
    prettier
);
