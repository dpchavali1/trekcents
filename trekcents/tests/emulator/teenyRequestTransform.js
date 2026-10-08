// Jest-only: teeny-request loads node-fetch with a dynamic import(), which
// Jest's CJS runtime refuses. Point it at require() (mapped to
// ./nodeFetchShim.js by jest.emulator.config.js).
module.exports = {
  process(src) {
    return { code: src.replace("import('node-fetch')", "Promise.resolve(require('node-fetch'))") };
  },
};
