import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { assertCurrentPromotion, promotedDistTag } from '../promoted-release.mjs';

function createRepository(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'homey-promotion-'));
  t.after(() => {
    rmSync(cwd, { force: true, recursive: true });
  });

  function git(...args) {
    return execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();
  }

  git('init', '-b', 'develop');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  return { cwd, git };
}

test('testing skips untagged, stable, alpha or changed contents and accepts an identical tree', (t) => {
  const { cwd, git } = createRepository(t);
  const version = '4.6.6-beta.0';
  const selection = { branch: 'testing', version, cwd };

  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version }));
  git('add', 'package.json');
  git('commit', '-m', 'Beta');
  assert.equal(promotedDistTag(selection), null);

  git('tag', `v${version}`);
  git('commit', '--allow-empty', '-m', 'Promote unchanged contents');
  assert.equal(promotedDistTag(selection), 'beta');

  for (const invalid of ['4.6.5', '4.6.6-alpha.0', '4.6.6-beta.01']) {
    git('tag', `v${invalid}`);
    assert.equal(promotedDistTag({ ...selection, version: invalid }), null);
  }

  writeFileSync(join(cwd, 'README.md'), 'Updated');
  git('add', 'README.md');
  git('commit', '-m', 'Change after tagging');
  assert.equal(promotedDistTag(selection), null);
});

test('production requires a matching stable release tag', (t) => {
  const { cwd, git } = createRepository(t);
  const version = '4.6.6';
  const selection = { branch: 'production', version, cwd };

  git('commit', '--allow-empty', '-m', 'Stable');
  assert.throws(() => {
    promotedDistTag(selection);
  }, /Cannot resolve/);
  git('tag', `v${version}`);
  assert.equal(promotedDistTag(selection), 'latest');
  assert.throws(() => {
    promotedDistTag({ ...selection, version: '4.6.6-beta.0' });
  }, /stable/);
  assert.throws(() => {
    promotedDistTag({ ...selection, branch: 'develop' });
  }, /Production/);

  writeFileSync(join(cwd, 'README.md'), 'Updated');
  git('add', 'README.md');
  git('commit', '-m', 'Change after tagging');
  assert.throws(() => {
    promotedDistTag(selection);
  }, /do not match/);
});

test('retrying a superseded promotion cannot publish the old commit', (t) => {
  const { cwd, git } = createRepository(t);
  git('remote', 'add', 'origin', cwd);
  git('commit', '--allow-empty', '-m', 'Initial promotion');
  const first = git('rev-parse', 'HEAD');

  for (const branch of ['testing', 'production']) {
    const ref = `refs/heads/${branch}`;
    git('branch', branch, first);
    assertCurrentPromotion(ref, first, cwd);

    git('commit', '--allow-empty', '-m', 'Superseding promotion');
    git('branch', '-f', branch, 'HEAD');
    assert.throws(() => {
      assertCurrentPromotion(ref, first, cwd);
    }, /has moved/);
  }
});
