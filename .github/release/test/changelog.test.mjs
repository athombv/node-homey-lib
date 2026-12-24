import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkUnchanged, draftContext, draftPayload, proposedNotes, releaseRange } from '../changelog.mjs';
import { announcePromotion } from '../promoted-release.mjs';
import { reviewedRelease } from '../../slack/announcement.mjs';

function history(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'homey-lib-changelog-'));
  t.after(() => {
    rmSync(cwd, { force: true, recursive: true });
  });
  function git(...args) {
    execFileSync('git', args, { cwd, stdio: 'pipe' });
  }
  function tag(version, ...options) {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'homey-lib', version }));
    git('add', 'package.json');
    git('commit', '-m', version);
    git('tag', '--annotate', `v${version}`, '--message', `chore(release): v${version}`, ...options);
  }

  git('init', '-b', 'develop');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  return { cwd, git, tag };
}

test('draft edits keep the tag and link to the new review URL', (t) => {
  const { cwd, tag } = history(t);
  tag('1.0.0');
  tag('1.0.1');
  const range = releaseRange('v1.0.1', cwd);
  const draft = { ...draftPayload(range, 'Original'), id: 12, html_url: 'https://example.com/untagged-old' };
  const context = draftContext(range, draft, { preview: false });
  const body = '- Improved validation.';
  const script = fileURLToPath(new URL('../changelog.mjs', import.meta.url));
  const env = {
    PATH: `${cwd}:${process.env.PATH}`,
    GITHUB_REF: 'refs/heads/develop',
    GITHUB_REPOSITORY: 'owner/repo',
    GITHUB_SERVER_URL: 'https://example.com',
    GITHUB_OUTPUT: join(cwd, 'outputs'),
    GITHUB_STEP_SUMMARY: join(cwd, 'summary'),
    GH_AW_AGENT_OUTPUT: join(cwd, 'proposal'),
    RELEASE_TAG: range.tag,
    DRY_RUN: 'false',
  };
  writeFileSync(join(cwd, 'release-context.json'), JSON.stringify(context));
  writeFileSync(env.GH_AW_AGENT_OUTPUT, JSON.stringify({ items: [{ type: 'save_draft_notes', body }] }));
  writeFileSync(join(cwd, 'gh'), `#!/bin/sh
if [ "$4" = POST ]; then cat > /dev/null; fi
case "$4 $2" in
  "POST "*/generate-notes) echo '{"body":"Original"}' ;;
  "POST "*/releases|"GET "*/releases/12) echo '${JSON.stringify(draft)}' ;;
  "GET "*/commits/v1.0.1) echo '{"sha":"${range.sha}"}' ;;
  "PATCH "*/releases/12) cat > patch; echo '{"html_url":"https://example.com/untagged-new"}' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });

  execFileSync(process.execPath, [script, 'create'], { cwd, env });
  execFileSync(process.execPath, [script, 'save'], { cwd, env });

  const outputs = readFileSync(env.GITHUB_OUTPUT, 'utf8');
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  const releases = 'https://example.com/owner/repo/releases#release-v1.0.1';
  assert.ok(outputs.includes(`url=${releases}\n`));
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'patch'), 'utf8')), { tag_name: range.tag, body });
  assert.ok(summary.includes('[Review draft](https://example.com/untagged-new)'));
  assert.ok(summary.includes(releases));
  assert.doesNotMatch(outputs + summary, /untagged-old/);
});

test('first beta uses stable, later beta uses its predecessor and stable covers all beta changes', (t) => {
  const { cwd, tag, git } = history(t);
  tag('2.9.0');
  tag('2.10.0');
  git('switch', '-c', 'unrelated');
  tag('2.10.1-beta.8');
  git('switch', 'develop');
  tag('2.10.1-alpha.1');
  tag('2.10.1-beta.0');
  tag('2.10.1-beta.9');
  tag('2.10.1-beta.10');
  tag('2.10.1');
  assert.equal(releaseRange('v2.10.1-beta.0', cwd).previous, 'v2.10.0');
  assert.equal(releaseRange('v2.10.1-beta.9', cwd).previous, 'v2.10.1-beta.0');
  assert.equal(releaseRange('v2.10.1-beta.10', cwd).previous, 'v2.10.1-beta.9');
  assert.equal(releaseRange('v2.10.1', cwd).previous, 'v2.10.0');

  git('tag', 'v3.0.0');
  assert.throws(() => {
    releaseRange('v3.0.0', cwd);
  }, /manifest/);
  assert.throws(() => {
    releaseRange('v2.10.1-alpha.1', cwd);
  }, /stable or beta/);
});

test('both channels create editable drafts and only marked beta tags opt into automatic announcements', (t) => {
  const { cwd, tag } = history(t);
  tag('1.0.0');
  tag('1.0.1-beta.0');
  tag('1.0.1-beta.1', '--message', 'Announce-Beta: true');
  tag('1.0.1');
  for (const version of ['1.0.1-beta.0', '1.0.1-beta.1', '1.0.1']) {
    const range = releaseRange(`v${version}`, cwd);
    const draft = draftPayload(range, 'Notes');
    assert.equal(draft.draft, true);
    assert.equal(draft.prerelease, version.includes('-beta.'));
    assert.equal(draft.tag_name, `v${version}`);
    assert.equal(draft.body, 'Notes');
  }
  assert.equal(announcePromotion('beta', '1.0.1-beta.0', cwd), false);
  assert.equal(announcePromotion('beta', '1.0.1-beta.1', cwd), true);
  assert.equal(announcePromotion('latest', '1.0.1', cwd), true);
});

test('automatic generation refuses a changed draft before or during generation', () => {
  const range = { tag: 'v1.0.0-beta.0', sha: 'original', beta: true };
  const draft = { ...draftPayload(range, 'Original'), updated_at: 'before', id: 12 };
  const context = draftContext(range, draft, { preview: false });
  checkUnchanged(context, draft, range.sha);
  assert.throws(() => {
    draftContext(range, { ...draft, body: 'Edited' }, { draftId: '12', bodyHash: context.hash });
  }, /already changed/);
  for (const change of [
    { body: 'Edited' }, { id: 13 }, { draft: false }, { updated_at: 'after' },
    { prerelease: false }, { tag_name: 'v1.0.0' },
  ]) {
    assert.throws(() => {
      checkUnchanged(context, { ...draft, ...change }, range.sha);
    });
  }
  assert.throws(() => {
    checkUnchanged(context, draft, 'moved');
  }, /tag moved/);
  assert.deepEqual(draftContext(range, undefined, { preview: true }), range);
  assert.throws(() => {
    draftContext(range, undefined, { preview: false });
  }, /matching GitHub Release/);
});

test('AI output must be a single list of changelog bullets', () => {
  const request = { type: 'save_draft_notes', body: '- Fixed dropdowns.\n- Added a capability.' };
  assert.equal(proposedNotes({ items: [request] }), request.body);
  for (const items of [[], [request, request], [{ ...request, body: 'Can you try this?' }], [{ ...request, body: '' }]]) {
    assert.throws(() => {
      proposedNotes({ items });
    });
  }
});

test('automatic Slack delivery requires published notes for the exact tag and channel', () => {
  const tag = 'v1.0.0';
  const release = { tagName: tag, isDraft: false, isPrerelease: false, publishedAt: 'today', body: 'Custom notes' };
  assert.equal(reviewedRelease(release, tag).body, release.body);
  assert.equal(reviewedRelease({ ...release, tagName: 'v1.0.0-beta.1', isPrerelease: true }, 'v1.0.0-beta.1').body, release.body);
  for (const change of [{ tagName: 'v2.0.0' }, { isDraft: true }, { isPrerelease: true }, { publishedAt: null }, { body: ' ' }]) {
    assert.throws(() => {
      reviewedRelease({ ...release, ...change }, tag);
    }, /published stable/);
  }
});

test('use the recorded production tag even if it shipped on a separate branch', (t) => {
  const { cwd, git, tag } = history(t);

  tag('1.0.0');
  git('switch', '-c', 'production');
  tag('1.0.1');
  git('switch', 'develop');
  tag('1.1.0-beta.0', '--message', 'Stable-Base: v1.0.1');
  tag('1.1.0-beta.1', '--message', 'Stable-Base: v1.0.1\nAnnounce-Beta: true');
  tag('1.1.0', '--message', 'Stable-Base: v1.0.1');

  assert.equal(releaseRange('v1.1.0-beta.0', cwd).previous, 'v1.0.1');
  assert.equal(releaseRange('v1.1.0-beta.1', cwd).previous, 'v1.1.0-beta.0');
  assert.equal(announcePromotion('beta', '1.1.0-beta.1', cwd), true);
  assert.equal(releaseRange('v1.1.0', cwd).previous, 'v1.0.1');
});

test('rejects invalid stable baselines before computing the changelog', (t) => {
  const { cwd, tag } = history(t);
  tag('1.0.0');
  tag('1.0.1', '--message', 'Stable-Base: v1.0.0-beta.0');
  tag('1.0.2', '--message', 'Stable-Base: v1.0.2');
  tag('1.0.3', '--message', 'Stable-Base: v2.0.0');

  for (const version of ['v1.0.1', 'v1.0.2', 'v1.0.3']) {
    assert.throws(() => {
      releaseRange(version, cwd);
    }, /Invalid production baseline/);
  }
});
