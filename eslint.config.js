import globals from 'globals';
import security from 'eslint-plugin-security';

const securityRules = {
  ...security.configs.recommended.rules,
  // Dynamic-key access is pervasive in the app's validated data models and is
  // too noisy to be actionable as an automated security finding here.
  'security/detect-object-injection': 'off',
  'security/detect-possible-timing-attacks': 'off',
};

export default [
  {
    ignores: ['public/**', 'js/chunks/**', 'js/app.bundle.js', 'node_modules/**'],
  },
  {
    files: ['js/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.browser,
    },
    plugins: { security },
    rules: securityRules,
  },
  {
    files: ['api/**/*.js', 'server.cjs', 'scripts/**/*.{mjs,cjs}', 'test/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { security },
    rules: securityRules,
  },
];
