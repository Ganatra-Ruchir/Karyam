/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  // Handlers are exercised with fakes rather than a live Mongo instance, so the
  // suite stays runnable in CI without a database.
  clearMocks: true,
  transform: {
    '^.+\.ts$': ['ts-jest', { tsconfig: { esModuleInterop: true, strict: false } }],
  },
};
