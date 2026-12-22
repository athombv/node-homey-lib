import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertNoPendingStableRelease,
  resolveReleaseVersion,
} from '../release-version.mjs';

function select(overrides) {
  return resolveReleaseVersion({
    channel: 'beta',
    action: 'auto',
    production: '4.6.4',
    current: '4.6.4',
    versions: ['4.6.4'],
    tags: ['v4.6.4'],
    ...overrides,
  });
}

test('auto and patch skip legacy beta versions already occupying a stable version', () => {
  for (const action of ['auto', 'patch']) {
    assert.equal(select({ action, versions: ['4.6.5'] }), '4.6.6-beta.0');
    assert.equal(select({ action, channel: 'stable', tags: ['v4.6.5'] }), '4.6.6');
  }
  assert.equal(select({ action: 'minor' }), '4.7.0-beta.0');
  assert.equal(select({ action: 'major', channel: 'stable' }), '5.0.0');
});

test('auto advances the current prerelease across npm and git or finalizes its core', () => {
  const base = { current: '4.7.0-beta.3', versions: ['4.7.0-beta.4'], tags: ['v4.7.0-beta.10'] };
  assert.equal(select(base), '4.7.0-beta.11');
  assert.equal(select({ ...base, channel: 'stable' }), '4.7.0');
  assert.equal(select({ ...base, action: 'patch' }), '4.7.1-beta.0');
  assert.equal(select({ current: '4.7.0-alpha.9' }), '4.7.0-beta.0');
});

test('exact accepts a core or a new beta, rejecting occupied, older and invalid targets', () => {
  const exact = { action: 'exact', target: '4.7.0', versions: ['4.7.0-beta.2'] };
  assert.equal(select(exact), '4.7.0-beta.3');
  assert.equal(select({ ...exact, target: '4.7.0-beta.5' }), '4.7.0-beta.5');
  assert.equal(select({ ...exact, channel: 'stable' }), '4.7.0');

  for (const target of [
    '',
    '4.6.4',
    '4.7.0-alpha.1',
    '4.7.0-beta.2',
    '4.7.0-beta.0',
    'v4.7.0',
    '4.07.0',
    '4.7.0\n',
  ]) {
    assert.throws(() => {
      select({ ...exact, target });
    });
  }
  assert.throws(() => {
    select({ ...exact, channel: 'stable', target: '4.7.0-beta.3' });
  });
  assert.throws(() => {
    select({ ...exact, tags: ['v4.7.0'] });
  });
  assert.throws(() => {
    select({ ...exact, action: 'minor' });
  });
  assert.throws(() => {
    select({ channel: 'alpha' });
  });
});

test('a pending stable release on develop blocks the next version', () => {
  assertNoPendingStableRelease('4.6.4', ['v4.6.4', 'v4.7.0-beta.1']);
  assert.throws(() => {
    assertNoPendingStableRelease('4.6.4', ['v4.7.0']);
  }, /Finish releasing/);
});
