import eslint from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';

const typeScriptRules = {
  '@typescript-eslint/no-unused-vars': 'error',
  '@typescript-eslint/no-explicit-any': 'warn',
  '@typescript-eslint/explicit-function-return-type': 'off',
  '@typescript-eslint/explicit-module-boundary-types': 'off',
  '@typescript-eslint/no-non-null-assertion': 'warn',
  'no-console': 'warn',
  'no-debugger': 'warn',
};

const javaScriptRules = {
  'no-console': ['error', { allow: ['log', 'error'] }],
  'no-debugger': 'error',
  'no-unused-vars': 'error',
};

export default [
  {
    files: ['src/**/*.ts', 'test/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: './tsconfig.json',
      },
    },
    plugins: {
      '@typescript-eslint': eslint,
    },
    rules: typeScriptRules,
  },
  {
    files: ['*.config.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
    },
    rules: javaScriptRules,
  },
  {
    ignores: [
      'dist/',
      'build/',
      'node_modules/',
      '*.d.ts',
      '.git/',
      '.github/',
    ],
  },
];
