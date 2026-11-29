const base = require("./jest.config.cjs");
module.exports = {
  ...base,
  moduleNameMapper: {
    ...base.moduleNameMapper,
    "^libphonenumber-js$": require.resolve("libphonenumber-js"),
  },
  globalSetup: "<rootDir>/scripts/partner-postgres-test-guard.cjs",
  testMatch: [
    "<rootDir>/src/__tests__/commercial-*.postgres.integration.test.ts",
  ],
};
