/** @type {import('jest').Config} */
const project = (displayName, dir) => ({
  displayName,
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: [`<rootDir>/tests/${dir}/**/*.test.ts`],
});

module.exports = {
  testTimeout: 60000,
  projects: [project('unit', 'unit'), project('integration', 'integration'), project('live', 'live')],
};
