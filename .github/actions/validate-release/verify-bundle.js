'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const vm = require('node:vm');

function compareDefinitions(label, actual, expected) {
  // Compare one definition at a time to keep large capability diffs out of CI logs.
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), label);

  // Clone the browser data into this realm before comparing object prototypes.
  const definitions = global.structuredClone(actual);

  for (const [id, definition] of Object.entries(expected)) {
    assert.deepEqual(definitions[id], definition, `${label} ${id}`);
  }
}

function verifyScopeTitles(name, entry, scopeTitles) {
  for (const [id, translations] of Object.entries(scopeTitles)) {
    assert.equal(entry.getAPIScopeTitle(id), translations.en, `${name} getAPIScopeTitle ${id} (default)`);
    assert.equal(entry.Scope.getTitle(id), translations.en, `${name} Scope.getTitle ${id} (default)`);

    for (const [locale, title] of Object.entries(translations)) {
      assert.equal(entry.getAPIScopeTitle(id, locale), title, `${name} getAPIScopeTitle ${id} (${locale})`);
      assert.equal(entry.Scope.getTitle(id, locale), title, `${name} Scope.getTitle ${id} (${locale})`);
    }
  }
}

// Resolve every entry from the clean consumer installation, outside the checkout.
const requireFromConsumer = createRequire(path.resolve('package.json'));
const lib = requireFromConsumer('homey-lib');

// Load the staged UMD script without CommonJS so it must expose the browser global.
const script = fs.readFileSync(process.argv[2], 'utf8');
const browser = { self: {} };
vm.runInNewContext(script, browser, { filename: 'webpack/index.js' });

global.self = globalThis;
const entries = {
  webpack: requireFromConsumer('homey-lib/webpack'),
  reactNative: requireFromConsumer('homey-lib/react-native'),
  pages: browser.self.HomeyLib,
};

// The title catalog also covers scopes that apps cannot declare.
const scopeTitles = requireFromConsumer('homey-lib/assets/api/scope-titles.json');
const appScopes = lib.getAppAPIScopes();

verifyScopeTitles('node', lib, scopeTitles);

for (const [name, entry] of Object.entries(entries)) {
  assert.ok(entry, `Missing ${name} entry point`);
  assert.deepEqual(Object.keys(entry).sort(), Object.keys(lib).sort(), `${name} exports`);

  for (const [key, value] of Object.entries(lib)) {
    // Webpack deliberately strips the server-only reviewer.
    const nodeOnly = key === 'AIReviewer' || key === 'AIReviewerEnums';
    const expectedType = nodeOnly ? 'undefined' : typeof value;

    assert.equal(typeof entry[key], expectedType, `${name}.${key}`);
  }

  compareDefinitions(`${name} device classes`, entry.getDeviceClasses(), lib.getDeviceClasses());
  compareDefinitions(`${name} capabilities`, entry.getCapabilities(), lib.getCapabilities());
  compareDefinitions(`${name} API scopes`, entry.getAppAPIScopes(), appScopes);
  verifyScopeTitles(name, entry, scopeTitles);
}
