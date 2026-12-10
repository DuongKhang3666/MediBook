import nest from '@medibook/eslint-config/nest';

export default [...nest, { ignores: ['jest.config.js', 'test/jest-e2e.config.js'] }];
