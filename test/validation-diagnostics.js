/* eslint-disable node/no-unpublished-require */

'use strict';

const assert = require('assert');
const {
  mockApp,
  clearMockApp,
  baseAppManifest,
  baseDriverManifest,
} = require('./fixtures/mock-app');

describe('HomeyLib.App validation diagnostics', function() {
  afterEach(clearMockApp);

  it('keeps all schema errors with indexed paths and the existing readable message', async function() {
    const app = mockApp({
      ...baseAppManifest,
      name: undefined,
      drivers: [{ ...baseDriverManifest, capabilities: undefined }],
    });

    await assert.rejects(app.validate(), error => {
      assert(error instanceof Error);
      assert.strictEqual(error.diagnostics.length, 2);
      const [name, capabilities] = error.diagnostics;
      assert.strictEqual(name.path, 'name');
      assert.strictEqual(capabilities.path, 'drivers[0].capabilities');
      assert.strictEqual(capabilities.driverId, 'test');
      assert.strictEqual(capabilities.code, 'MANIFEST_SCHEMA');
      assert.match(capabilities.message, /drivers\['test'\].*'capabilities'/);
      assert.strictEqual(error.message, `${name.message}\n${capabilities.message}`);
      return true;
    });
  });

  it('distinguishes extra properties on the same driver, including keys with punctuation', async function() {
    const app = mockApp({
      ...baseAppManifest,
      drivers: [{
        ...baseDriverManifest,
        images: { ...baseDriverManifest.images, larg: 'bad', 'other.key[2]': 'bad' },
      }],
    });

    await assert.rejects(app.validate(), error => {
      const paths = error.diagnostics.map(diagnostic => {
        assert.strictEqual(diagnostic.driverId, 'test');
        return diagnostic.path;
      });

      assert.deepStrictEqual(paths, ['drivers[0].images.larg', 'drivers[0].images["other.key[2]"]']);
      return true;
    });
  });

  it('identifies the failing capability by its index', async function() {
    const app = mockApp({
      ...baseAppManifest,
      drivers: [{ ...baseDriverManifest, capabilities: ['onoff', 'invalid_test'] }],
    });

    await assert.rejects(app.validate(), {
      message: 'drivers.test invalid capability: invalid_test',
      diagnostics: [{
        code: 'INVALID_CAPABILITY',
        driverId: 'test',
        path: 'drivers[0].capabilities[1]',
        message: 'drivers.test invalid capability: invalid_test',
      }],
    });
  });

  it('identifies a prerelease version without changing the existing rejection', async function() {
    const app = mockApp({ ...baseAppManifest, version: '1.0.0-beta.0' });

    await assert.rejects(app.validate(), error => {
      assert.match(error.message, /pre-release versions are not allowed/);
      assert.deepStrictEqual(error.diagnostics, [{
        code: 'INVALID_VERSION',
        path: 'version',
        message: error.message,
      }]);
      return true;
    });
  });
});
