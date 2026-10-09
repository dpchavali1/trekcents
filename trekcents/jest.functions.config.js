const { projects } = require('./jest.emulator.config');
module.exports = {
  ...projects[0],
  testMatch: ['<rootDir>/tests/functions/**/*.test.ts'],
};
