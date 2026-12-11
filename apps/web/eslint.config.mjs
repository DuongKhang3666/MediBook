import next from '@medibook/eslint-config/next';

export default [
  ...next,
  { ignores: ['next-env.d.ts', '.next-e2e/**', 'playwright-report/**', 'test-results/**'] },
];
