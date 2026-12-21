import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectAnnouncement } from '../../slack/announcement.mjs';
import { render } from '../../slack/release.mjs';

function fixture(t, name = 'example') {
  const cwd = mkdtempSync(join(tmpdir(), 'homey-announcement-'));
  t.after(() => {
    rmSync(cwd, { force: true, recursive: true });
  });

  function git(...args) {
    execFileSync('git', args, { cwd, stdio: 'pipe' });
  }

  function tag(version, tagName = `v${version}`) {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name, version }));
    git('add', 'package.json');
    git('commit', '-m', version);
    git('tag', tagName);
  }

  git('init', '-b', 'develop');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');

  const env = {
    GITHUB_REF: 'refs/heads/develop',
    GITHUB_REPOSITORY: 'example/repo',
    OPERATION: 'slack-preview',
  };
  const registry = { name, versions: {}, 'dist-tags': {} };
  const release = {
    tagName: 'v1.0.0',
    url: 'https://github.com/example/repo/releases/tag/v1.0.0',
    body: 'Release notes',
    isDraft: false,
    isPrerelease: false,
    publishedAt: '2026-01-01T00:00:00Z',
  };

  function publish(channel, version) {
    registry.versions[version] = { name, version };
    registry['dist-tags'][channel] = version;
  }

  async function select(options = {}) {
    return await selectAnnouncement(env, {
      cwd,
      fetchRegistry: async (url) => {
        assert.equal(url, `https://registry.npmjs.org/${name.replace('/', '%2f')}`);
        return Response.json(registry);
      },
      readRelease: (repository, tagName) => {
        assert.equal(repository, env.GITHUB_REPOSITORY);
        assert.equal(tagName, release.tagName);
        return release;
      },
      ...options,
    });
  }

  return { cwd, git, tag, env, registry, release, publish, select };
}

test('stable defaults to production, even when develop has moved', async (t) => {
  const { tag, git, env, release, publish, select } = fixture(t);
  tag('1.0.0');
  git('update-ref', 'refs/remotes/origin/production', 'HEAD');
  tag('2.0.0-beta.1');
  release.isDraft = true;
  assert.deepEqual(await select(), release);

  env.OPERATION = 'slack-resend';
  publish('latest', '1.0.0');
  await assert.rejects(select(), /published stable GitHub Release/);
  release.isDraft = false;
  assert.deepEqual(await select(), release);

  git('update-ref', 'refs/remotes/origin/production', 'HEAD');
  env.RELEASE_TAG = 'v1.0.0';
  await assert.rejects(select(), /Production contents/);
});

test('beta previews show editable notes and resends require the published prerelease and current npm tag', async (t) => {
  const { tag, env, registry, release, publish, select } = fixture(t);
  tag('2.0.0-beta.1');
  env.RELEASE_TAG = 'v2.0.0-beta.1';
  release.tagName = env.RELEASE_TAG;
  release.isPrerelease = true;
  release.isDraft = true;
  release.body = '- Fixed missing translations.';
  assert.equal((await select()).body, release.body);

  env.OPERATION = 'slack-resend';
  await assert.rejects(select(), /Cannot verify/);
  publish('beta', '2.0.0-beta.1');
  await assert.rejects(select(), /published beta/);
  release.isDraft = false;
  release.isPrerelease = false;
  await assert.rejects(select(), /published beta/);
  release.isPrerelease = true;
  release.body = '  ';
  await assert.rejects(select(), /with notes/);
  release.body = '- Fixed Dutch translations.';
  assert.equal((await select()).body, release.body);
  publish('beta', '2.0.0-beta.2');
  await assert.rejects(select(), /current npm beta/);
  registry.name = 'other';
  await assert.rejects(select(), /Cannot verify/);
  await assert.rejects(
    select({
      fetchRegistry: async () => {
        return new Response('', { status: 503 });
      },
    }),
    /HTTP 503/,
  );
});

test('rejects mismatched manifests, unsafe tags, unsupported operations and non-develop runs', async (t) => {
  const { tag, env, select } = fixture(t);
  tag('4.0.0', 'v4.0.0-alpha.5');
  env.RELEASE_TAG = 'v4.0.0-alpha.5';
  await assert.rejects(select(), /must contain/);
  for (const invalid of ['--help', 'v01.2.3', 'v1.2.3\n', 'v1.2.3-alpha.01', 'v1.2.3^', '1.2.3']) {
    env.RELEASE_TAG = invalid;
    await assert.rejects(select(), /Expected/);
  }
  env.OPERATION = 'publish';
  await assert.rejects(select(), /Select slack-preview/);
  env.GITHUB_REF = 'refs/heads/master';
  await assert.rejects(select(), /from develop/);
});

test('alpha resend requires the current npm alpha tag', async (t) => {
  const { cwd, tag, env, select, publish } = fixture(t, 'homey-lib');
  tag('2.56.1-alpha.0');
  env.RELEASE_TAG = 'v2.56.1-alpha.0';
  const script = fileURLToPath(new URL('../../slack/announcement.mjs', import.meta.url));
  const preview = JSON.parse(execFileSync(process.execPath, [script], { env, cwd }));
  assert.equal(preview.tagName, env.RELEASE_TAG);

  env.OPERATION = 'slack-resend';
  await assert.rejects(select(), /Cannot verify/);
  publish('alpha', '2.56.1-alpha.0');
  assert.deepEqual(await select(), preview);
});

test('only previews of the verified legacy baseline can use the source tag', async (t) => {
  const { tag, git, env, select, publish } = fixture(t, 'homey-lib');
  tag('2.56.0');
  git('update-ref', 'refs/remotes/origin/production', 'HEAD');

  const legacy = 'ec21a238ec4921dba13a34142bf13215865400c0';
  const commits = {
    'refs/remotes/origin/production': legacy,
    'refs/tags/v2.56.0': legacy,
  };
  const options = {
    resolveCommit(ref) {
      return commits[ref];
    },
    readRelease() {
      throw new Error('No GitHub Release');
    },
  };

  const preview = await select(options);
  assert.equal(preview.url, 'https://github.com/example/repo/tree/v2.56.0');
  const message = render(preview, { isPreview: true });
  assert.match(message.text, /^\[TEST\]/);
  assert.match(message.blocks[1].elements[0].text, /Previewed by/);
  assert.match(message.blocks[3].text, /No release notes/);
  assert.equal(message.blocks[6].elements[0].text.text, 'Source tag');

  for (const ref of Object.keys(commits)) {
    commits[ref] = 'different';
    await assert.rejects(select(options), /No GitHub Release/);
    commits[ref] = legacy;
  }

  env.OPERATION = 'slack-resend';
  publish('latest', '2.56.0');
  await assert.rejects(select(options), /No GitHub Release/);
});
