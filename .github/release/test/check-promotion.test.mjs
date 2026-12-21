import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkPromotion } from '../check-promotion.mjs';

function releaseFixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'homey-promotion-pr-'));
  t.after(() => {
    rmSync(cwd, { force: true, recursive: true });
  });

  function git(...args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  }

  git('init', '-b', 'master');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('commit', '--allow-empty', '-m', 'Base');
  git('branch', 'production');
  git('switch', '-c', 'develop');
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  git('add', 'package.json');
  git('commit', '-m', 'Release');
  git('tag', '-a', 'v1.2.3', '-m', 'Release');
  git('branch', 'release/v1.2.3');

  const headSha = git('rev-parse', 'HEAD');
  const pr = { base: 'master', head: 'release/v1.2.3', headSha, cwd };
  return { git, pr };
}

test('advancing develop leaves the release branch and both merge results pinned', (t) => {
  const { git, pr } = releaseFixture(t);
  writeFileSync(join(pr.cwd, 'later.txt'), 'Later work');
  git('add', 'later.txt');
  git('commit', '-m', 'Another development merge');

  git('switch', 'master');
  git('merge', '--no-ff', pr.head, '-m', 'Promote release');
  checkPromotion(pr);

  const production = {
    ...pr,
    base: 'production',
    head: 'master',
    headSha: git('rev-parse', 'HEAD'),
  };
  git('switch', 'production');
  git('merge', '--no-ff', 'master', '-m', 'Promote master');
  checkPromotion(production);

  assert.throws(() => {
    checkPromotion({ ...production, head: 'develop' });
  }, /must come from master/);
});

test('rejects renamed or moved release branches even with unchanged contents', (t) => {
  const { git, pr } = releaseFixture(t);
  checkPromotion({ ...pr, head: 'develop' });
  assert.throws(() => {
    checkPromotion({ ...pr, head: 'release/v1.2.4' });
  }, /tagged commit/);

  git('commit', '--allow-empty', '-m', 'Unexpected commit');
  assert.throws(() => {
    checkPromotion({ ...pr, headSha: git('rev-parse', 'HEAD') });
  }, /tagged commit/);
});

test('rejects extra changes from the base branch or promotion source', (t) => {
  const { git, pr } = releaseFixture(t);
  git('switch', 'master');
  writeFileSync(join(pr.cwd, 'extra.txt'), 'Unexpected change');
  git('add', 'extra.txt');
  git('commit', '-m', 'Change on master');
  git('merge', '--no-ff', pr.head, '-m', 'Merge with extra changes');
  assert.throws(() => {
    checkPromotion(pr);
  }, /Merging into master/);

  assert.throws(() => {
    checkPromotion({
      ...pr,
      base: 'production',
      head: 'master',
      headSha: git('rev-parse', 'HEAD'),
    });
  }, /source differs/);
});

test('rejects a missing stable tag and a prerelease on the way to master', (t) => {
  const { git, pr } = releaseFixture(t);
  git('tag', '-d', 'v1.2.3');
  assert.throws(() => {
    checkPromotion(pr);
  }, /Missing stable tag v1\.2\.3/);

  writeFileSync(join(pr.cwd, 'package.json'), JSON.stringify({ version: '1.2.3-beta.0' }));
  git('commit', '-am', 'Beta');
  git('tag', 'v1.2.3-beta.0');
  assert.throws(() => {
    checkPromotion({ ...pr, head: 'develop', headSha: git('rev-parse', 'HEAD') });
  }, /stable X.Y.Z/);
});
