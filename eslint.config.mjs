import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'coverage/**',
    'data/**',
    'drizzle/**',
    'next-env.d.ts',
  ]),
  // Module boundaries enforced per docs/ARCHITECTURE.md §3.1
  {
    files: ['src/engine/**/*.{ts,tsx}'],
    ignores: ['src/engine/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\./).*',
              message:
                'src/engine/** must only import sibling modules within src/engine/ (ARCHITECTURE §3.1).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/engine/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!(\\.\\/|vitest$)).*',
              message:
                'src/engine/** tests must only import sibling modules or vitest (ARCHITECTURE §3.1).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/lib/sheet/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'react',
                'react/*',
                'react-dom',
                'react-dom/*',
                'next',
                'next/*',
                'drizzle-orm',
                'drizzle-orm/*',
                'better-sqlite3',
                'server-only',
                '@/lib/db',
                '@/lib/db/*',
                '../db',
                '../db/*',
                '@/lib/import-export',
                '@/lib/import-export/*',
                '../import-export',
                '../import-export/*',
                '@/store',
                '@/store/*',
                '../../store',
                '../../store/*',
                '@/components',
                '@/components/*',
                '../../components',
                '../../components/*',
                '@/app',
                '@/app/*',
              ],
              message: 'src/lib/sheet/** must stay pure and DB/UI-agnostic (ARCHITECTURE §3.1).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/lib/db/**/*.{ts,tsx}', 'src/lib/import-export/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'react',
                'react/*',
                'react-dom',
                'react-dom/*',
                '@/store',
                '@/store/*',
                '../../store',
                '../../store/*',
                '@/components',
                '@/components/*',
                '../../components',
                '../../components/*',
              ],
              message:
                'src/lib/db/** and src/lib/import-export/** are server-only and must not import UI/store code (ARCHITECTURE §3.1).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/components/**/*.{ts,tsx}', 'src/store/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@/lib/db',
                '@/lib/db/*',
                '../lib/db',
                '../lib/db/*',
                '../../lib/db',
                '../../lib/db/*',
                '@/lib/import-export',
                '@/lib/import-export/*',
                '../lib/import-export',
                '../lib/import-export/*',
                '../../lib/import-export',
                '../../lib/import-export/*',
                'better-sqlite3',
                'drizzle-orm',
                'drizzle-orm/*',
                'server-only',
              ],
              message:
                'src/components/** and src/store/** must not import server-only DB or import-export modules (ARCHITECTURE §3.1).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/app/api/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@/store',
                '@/store/*',
                '@/components',
                '@/components/*',
                'react',
                'react/*',
                'react-dom',
                'react-dom/*',
              ],
              message:
                'src/app/api/** must not import store, components, or React (ARCHITECTURE §3.1).',
            },
          ],
        },
      ],
    },
  },
]);
