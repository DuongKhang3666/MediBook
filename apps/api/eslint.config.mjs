import nest from '@medibook/eslint-config/nest';

export default [
  ...nest,
  { ignores: ['jest.config.js', 'test/jest-e2e.config.js'] },
  // Plain CommonJS scripts run by Node / Jest setupFiles, not compiled by ts-jest.
  {
    files: ['test/*.js'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
];
