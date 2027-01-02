import { defineConfig } from 'eslint/config';
import html from '@html-eslint/eslint-plugin';
import eslint from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';

const typeScriptRules = {
  '@typescript-eslint/no-unused-vars': 'error',
  '@typescript-eslint/no-explicit-any': 'warn',
  '@typescript-eslint/explicit-function-return-type': 'off',
  '@typescript-eslint/explicit-module-boundary-types': 'off',
  '@typescript-eslint/no-non-null-assertion': 'warn',
  'no-console': 'warn',
  'no-debugger': 'warn',
};

const configTypeScriptRules = {
  ...typeScriptRules,
  '@typescript-eslint/no-non-null-assertion': 'off',
};

const javaScriptRules = {
  'no-console': ['error', { allow: ['log', 'error'] }],
  'no-debugger': 'error',
  'no-unused-vars': 'error',
};

export default defineConfig([
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: ['./tsconfig.app.json', './tsconfig.node.json'],
      },
    },
    plugins: {
      '@typescript-eslint': eslint,
      'react-hooks': reactHooks,
    },
    rules: {
      ...typeScriptRules,
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/**/*.spec.tsx', 'src/demo/Brand.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          'JSXText[value=/[a-z]{2}/i]',
          'JSXAttribute[name.name=/^(alt|aria-label|placeholder|title|message|confirmLabel|cancelLabel)$/] > Literal',
        ].map(selector => ({
          selector,
          message: 'Put the text through `t`, so it gets a Finnish form too.',
        })),
      ],
    },
  },
  {
    files: ['e2e/**/*.ts', 'playwright.config.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: './tsconfig.e2e.json',
      },
    },
    plugins: {
      '@typescript-eslint': eslint,
    },
    rules: configTypeScriptRules,
  },
  {
    files: ['vite.config.ts', 'vite.demo.config.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: './tsconfig.node.json',
      },
    },
    plugins: {
      '@typescript-eslint': eslint,
    },
    rules: configTypeScriptRules,
  },
  {
    files: ['eslint.config.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    rules: javaScriptRules,
  },
  {
    files: ['**/*.html'],
    plugins: { html },
    language: 'html/html',
    extends: ['html/recommended'],
    rules: {
      // Prettier owns spacing; retain its indentation and void-tag style here.
      'html/indent': ['error', 2],
      'html/no-extra-spacing-tags': 'off',
      'html/require-closing-tags': ['error', { selfClosing: 'always' }],
      // Browser-baseline enforcement is a separate product policy.
      'html/use-baseline': 'off',
    },
  },
  {
    ignores: [
      'dist/',
      'dist-demo/',
      'build/',
      'node_modules/',
      'coverage/',
      'playwright-report/',
      'test-results/',
      '*.d.ts',
      '.git/',
      '.github/',
    ],
  },
]);
