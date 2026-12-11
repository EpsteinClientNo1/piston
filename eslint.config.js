import globals from 'globals';

export default [
  { ignores: ['dist/**', 'src-tauri/**', 'node_modules/**', 'src/vendor/**'] },
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser, ...globals.node } },
    // Errors fail CI. Unused variables are reported but do not fail, so cleanup can happen alongside feature work.
    rules: { 'no-undef': 'error', 'no-dupe-keys': 'error', 'no-unreachable': 'error', 'no-redeclare': 'error', 'no-unused-vars': 'warn' },
  },
];
