import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  packageIntegrity,
  readRegistry,
  selectAlphaVersion,
  shouldPublishPackage,
} from '../alpha-release.mjs';

test('auto alpha follows the prerelease core, ignoring other channels and cores', () => {
  const versions = {
    '4.0.0-alpha.10': {},
    '4.0.0-alpha.2': {},
    '4.0.0-beta.17': {},
    '4.1.0-alpha.100': {},
  };
  assert.equal(selectAlphaVersion('4.0.0-beta.17', 'auto', '', versions), '4.0.0-alpha.11');
  assert.equal(selectAlphaVersion('4.0.0-alpha.0', 'auto', '', versions), '4.0.0-alpha.11');
  assert.equal(selectAlphaVersion('3.0.0', 'exact', '4.0.0', versions), '4.0.0-alpha.11');
  assert.equal(selectAlphaVersion('3.0.0', 'exact', '4.0.0-alpha.2', versions), '4.0.0-alpha.2');
  assert.equal(
    selectAlphaVersion('4.0.0-alpha.0', 'auto', '', { '4.0.0-alpha.9007199254740992': {} }),
    '4.0.0-alpha.9007199254740993',
  );
});

test('patch skips occupied stable versions and explicit bumps use their requested cores', () => {
  const versions = { '4.6.5': {} };
  assert.equal(selectAlphaVersion('4.6.4', 'auto', '', versions), '4.6.6-alpha.0');
  assert.equal(selectAlphaVersion('4.6.4', 'patch', '', versions, ['4.6.6']), '4.6.7-alpha.0');
  assert.equal(selectAlphaVersion('4.6.4', 'auto', '', versions, ['4.6.6-alpha.3']), '4.6.6-alpha.4');
  assert.equal(selectAlphaVersion('4.6.4', 'minor', '', versions), '4.7.0-alpha.0');
  assert.equal(selectAlphaVersion('4.6.4', 'major', '', versions), '5.0.0-alpha.0');

  for (const invalid of [
    '',
    '4.6.5',
    '4.6.5-alpha.3',
    '4.6.6-beta.1',
    '4.6.6-alpha.01',
    '4.6.6\n',
    '--help',
    '$(exit 1)',
  ]) {
    assert.throws(() => {
      selectAlphaVersion('4.6.4', 'exact', invalid, versions);
    });
  }
  assert.throws(() => {
    selectAlphaVersion('4.6.4', 'auto', '4.6.6', versions);
  });
});

test('registry errors, malformed responses and conflicting contents stop publication', async () => {
  for (const status of [403, 404, 429, 503]) {
    await assert.rejects(
      readRegistry('example', async () => {
        return new Response('{}', { status });
      }),
      /Refusing to guess/,
    );
  }

  for (const data of [
    {},
    { name: 'other', versions: {} },
    { name: 'example', versions: {} },
    { name: 'example', versions: [] },
  ]) {
    await assert.rejects(
      readRegistry('example', async () => {
        return Response.json(data);
      }),
      /Invalid registry/,
    );
  }

  const version = '0.0.0-alpha.1';
  for (const metadata of [{}, { dist: { integrity: 'sha512-different' } }]) {
    assert.throws(() => {
      const registry = { versions: { [version]: metadata } };
      shouldPublishPackage({ integrity: 'sha512-original', version, registry, distTag: 'alpha' });
    }, /different or unverifiable/);
  }
});

test('an unpublished version must advance its npm channel and latest', () => {
  const registry = {
    versions: {},
    'dist-tags': { latest: '2.56.0', alpha: '2.56.1-alpha.3', beta: '2.56.1-beta.1' },
  };

  for (const [distTag, version] of [
    ['alpha', '2.56.1-alpha.2'],
    ['beta', '2.56.1-beta.0'],
    ['latest', '2.55.1'],
  ]) {
    assert.throws(() => {
      shouldPublishPackage({ registry, version, distTag });
    }, /must advance npm/);
  }

  const version = '2.56.1-beta.2';
  assert.equal(shouldPublishPackage({ registry, version, distTag: 'beta' }), true);
  assert.throws(() => {
    shouldPublishPackage({ registry, version, distTag: 'latest' });
  }, /Expected npm tag/);

  const first = { versions: {}, 'dist-tags': { latest: '2.56.0' } };
  assert.equal(shouldPublishPackage({ registry: first, version, distTag: 'beta' }), true);
  assert.throws(() => {
    shouldPublishPackage({ registry: { versions: {} }, version, distTag: 'beta' });
  }, /Cannot verify/);
});

test('retrying an older identical tarball leaves newer npm tags alone', () => {
  const version = '2.56.1-beta.0';
  const integrity = 'sha512-original';
  const registry = {
    versions: { [version]: { dist: { integrity } } },
    'dist-tags': { latest: '2.56.1', beta: '2.56.1-beta.1' },
  };

  assert.equal(shouldPublishPackage({ integrity, version, registry, distTag: 'beta' }), false);
});

function createFixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'alpha-release-'));
  t.after(() => {
    rmSync(cwd, { force: true, recursive: true });
  });

  function git(...args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  }

  const name = '@example/package';
  const original = { name, version: '1.2.3-beta.1' };
  const manifest = join(cwd, 'package.json');
  writeFileSync(manifest, JSON.stringify(original));
  writeFileSync(
    join(cwd, 'package-lock.json'),
    JSON.stringify({
      ...original,
      lockfileVersion: 3,
      packages: { '': original },
    }),
  );
  git('init', '-b', 'develop');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('add', 'package.json', 'package-lock.json');
  git('commit', '-m', 'Source');
  git('init', '--bare', 'remote.git');
  git('remote', 'add', 'origin', join(cwd, 'remote.git'));
  git('push', 'origin', 'develop');

  const source = git('rev-parse', 'HEAD');
  const tarball = join(cwd, 'artifact.tgz');
  const version = '1.2.3-alpha.1';
  const tag = `v${version}`;
  const versions = { '1.2.3-alpha.0': {} };
  writeFileSync(tarball, 'fixture');
  writeFileSync(
    join(cwd, 'mock.mjs'),
    `
    globalThis.fetch = async (url) => {
      if (url !== 'https://registry.npmjs.org/@example%2fpackage') throw new Error(url);
      return Response.json(JSON.parse(process.env.REGISTRY));
    };
  `,
  );

  function run(command, options = {}) {
    const script = fileURLToPath(new URL('../alpha-release.mjs', import.meta.url));
    const output = join(cwd, 'output');
    const env = {
      ...process.env,
      GITHUB_OUTPUT: output,
      GITHUB_REF: 'refs/heads/develop',
      GITHUB_SHA: source,
      GITHUB_RUN_ATTEMPT: '1',
      VERSION_ACTION: 'auto',
      TARGET_VERSION: '',
      PACKAGE_TARBALL: tarball,
      REGISTRY: JSON.stringify({ name, versions, 'dist-tags': { latest: '1.2.2' } }),
      npm_config_offline: 'true',
      ...options,
    };
    writeFileSync(output, '');
    execFileSync(process.execPath, ['--import', './mock.mjs', script, command], {
      cwd,
      env,
      stdio: 'pipe',
    });
    return readFileSync(output, 'utf8').trim();
  }

  function publishFixture() {
    versions[version] = { dist: { integrity: packageIntegrity(tarball) } };
  }

  return { git, run, source, tag, version, tarball, manifest, publishFixture };
}

test('alpha commits only metadata and recognizes a completed retry', (t) => {
  const { git, run, source, tag, version, tarball, publishFixture } = createFixture(t);
  const options = { PUBLISH_NEEDED: 'true' };
  const selection = run('prepare');

  assert.equal(selection, `version=${version}\nalready_published=false`);
  assert.equal(run('status'), `publish=true\nintegrity=${packageIntegrity(tarball)}`);
  assert.equal(git('rev-parse', 'HEAD'), source);
  assert.equal(git('tag', '--list'), '');

  assert.equal(run('prepare-git', options), 'push=true');
  assert.equal(git('log', '-1', '--format=%s'), `chore(release): ${tag}`);
  assert.equal(git('diff', '--name-only', 'HEAD^'), 'package-lock.json\npackage.json');
  assert.equal(git('cat-file', '-t', tag), 'tag');
  assert.equal(git('rev-parse', `${tag}^{commit}`), git('rev-parse', 'HEAD'));
  assert.equal(git('ls-remote', '--tags', 'origin'), '');

  publishFixture();
  git('push', 'origin', `refs/tags/${tag}`);
  assert.equal(git('rev-parse', 'origin/develop'), source);
  git('checkout', '--detach', source);
  git('tag', '-d', tag);
  assert.equal(run('prepare', { GITHUB_RUN_ATTEMPT: '2' }), selection);
  assert.equal(run('status'), 'publish=false');
  assert.equal(run('prepare-git', { ...options, PUBLISH_NEEDED: 'false' }), 'push=false');
  assert.equal(git('rev-parse', 'HEAD'), source);
});

test('retries can repair a missing tag but a fresh run never claims a published version', (t) => {
  const { run, version, publishFixture } = createFixture(t);
  const retry = { GITHUB_RUN_ATTEMPT: '2' };
  const exact = { VERSION_ACTION: 'exact', TARGET_VERSION: version };
  const options = { PUBLISH_NEEDED: 'false' };

  run('prepare');
  publishFixture();
  assert.throws(() => {
    run('prepare', { ...retry, ...exact });
  }, /different source or release request/);
  run('prepare', retry);
  assert.equal(run('status'), 'publish=false');
  assert.equal(run('prepare-git', options), 'push=true');

  const fresh = createFixture(t);
  fresh.publishFixture();
  assert.match(fresh.run('prepare', exact), /already_published=true/);
  assert.equal(fresh.run('prepare-git', options), 'push=false');
});

test('alpha refuses other branches, metadata drift, a moved develop or conflicting tag', (t) => {
  const { git, run, source, tag, manifest } = createFixture(t);
  assert.throws(() => {
    run('prepare', { GITHUB_REF: 'refs/heads/feature' });
  }, /from develop/);

  run('prepare');
  const valid = readFileSync(manifest, 'utf8');
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(valid), description: 'drift' }));
  assert.throws(() => {
    run('status');
  }, /only change its root version/);
  writeFileSync(manifest, valid);

  git('commit', '--allow-empty', '-m', 'Concurrent change');
  git('push', 'origin', 'develop');
  git('checkout', '--detach', source);
  assert.throws(() => {
    run('prepare-git', { PUBLISH_NEEDED: 'true' });
  }, /develop has moved/);
  git('tag', tag, source);
  assert.throws(() => {
    run('status');
  }, /already exists in Git/);
});
