// Lint settings for Skor: ESLint's recommended rules (likely mistakes) plus strict equality, where `x == null` is allowed.
import js from '@eslint/js';
import globals from 'globals';

export default [
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser, ...globals.serviceworker } },
    rules: { eqeqeq: ['error', 'smart'] },
  },
  {
    files: ['test/**/*.mjs', '.test/**/*.mjs'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
  },
  { ignores: ['node_modules/**'] },
];
