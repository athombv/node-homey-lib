import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import semver from 'semver';

const selectionPath = '.github/release/alpha-version.json';
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta)\.(0|[1-9]\d*))?$/;

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function parseVersion(version) {
  const match = versionPattern.exec(version);

  if (!match || match[0] !== version) {
    throw new Error('Expected X.Y.Z or X.Y.Z-(alpha|beta).N');
  }

  const [, major, minor, patch, channel] = match;
  return { major, minor, patch, channel, core: `${major}.${minor}.${patch}` };
}

export function selectAlphaVersion(current, action, target, versions, tags = []) {
  const { major, minor, patch, channel, core } = parseVersion(current);
  const taken = new Set([...Object.keys(versions), ...tags]);

  if (action !== 'exact' && target) {
    throw new Error('Only exact accepts a target version.');
  }

  let selected;
  if (action === 'exact') {
    const requested = parseVersion(target);

    if (requested.channel === 'beta') {
      throw new Error('Expected an alpha version or a stable target.');
    }

    if (requested.channel === 'alpha' && versions[target] !== undefined) return target;
    selected = requested.core;
  } else if (action === 'auto' && channel) {
    selected = core;
  } else if (action === 'auto' || action === 'patch') {
    // Older testing releases may have consumed ordinary patch versions.
    let nextPatch = BigInt(patch);
    do {
      nextPatch += 1n;
      selected = `${major}.${minor}.${nextPatch}`;
    } while (taken.has(selected));
  } else if (action === 'major') {
    selected = `${BigInt(major) + 1n}.0.0`;
  } else if (action === 'minor') {
    selected = `${major}.${BigInt(minor) + 1n}.0`;
  } else {
    throw new Error('Unknown version action.');
  }

  if (taken.has(selected)) {
    throw new Error(`${selected} is already published or tagged.`);
  }

  if (target.includes('-alpha.')) return target;

  let next = 0n;
  for (const version of taken) {
    if (!version.startsWith(`${selected}-alpha.`)) continue;
    const match = versionPattern.exec(version);
    if (!match) continue;

    const candidate = BigInt(match[5]) + 1n;
    if (candidate > next) next = candidate;
  }

  return `${selected}-alpha.${next}`;
}

export async function readRegistry(name, fetchRegistry = fetch) {
  const response = await fetchRegistry(`https://registry.npmjs.org/${name.replace('/', '%2f')}`, {
    headers: { 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(
      `npm registry returned HTTP ${response.status}. Refusing to guess release state.`,
    );
  }

  const registry = await response.json();
  const versions = registry?.versions;

  if (
    registry?.name !== name ||
    !versions ||
    typeof versions !== 'object' ||
    Array.isArray(versions)
  ) {
    throw new Error(`Invalid registry response for ${name}.`);
  }

  if (Object.keys(versions).length === 0) {
    throw new Error(`Invalid registry response for ${name}. No versions found.`);
  }

  return registry;
}

export function packageIntegrity(tarballPath) {
  const tarball = readFileSync(tarballPath);
  return `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
}

export function shouldPublishPackage({ integrity, version, registry, distTag }) {
  const published = registry.versions[version];

  if (published !== undefined) {
    if (!integrity || published?.dist?.integrity !== integrity) {
      throw new Error(`${version} already exists with different or unverifiable package contents.`);
    }

    return false;
  }

  const tags = registry['dist-tags'];
  if (!semver.valid(tags?.latest)) throw new Error('Cannot verify npm latest.');

  const expectedTag = parseVersion(version).channel ?? 'latest';
  if (distTag !== expectedTag) throw new Error(`Expected npm tag ${expectedTag} for ${version}.`);
  if (!semver.gt(version, tags.latest)) {
    throw new Error(`${version} must advance npm latest (${tags.latest}).`);
  }

  const current = tags[distTag];
  if (current !== undefined && !semver.gt(version, current)) {
    throw new Error(`${version} must advance npm ${distTag} (${current}).`);
  }

  return true;
}

function restoreSelection(source, request) {
  const saved = JSON.parse(readFileSync(selectionPath, 'utf8'));

  if (
    !isDeepStrictEqual(saved.source, source) ||
    (request && !isDeepStrictEqual(saved.request, request))
  ) {
    throw new Error('Saved alpha belongs to a different source or release request.');
  }

  if (
    parseVersion(saved.version).channel !== 'alpha' ||
    typeof saved.alreadyPublished !== 'boolean'
  ) {
    throw new Error('Invalid saved alpha release.');
  }

  return saved;
}

export function verifyMetadata(version) {
  for (const file of ['package.json', 'package-lock.json']) {
    const expected = JSON.parse(git('show', `HEAD:${file}`));
    expected.version = version;
    if (file === 'package-lock.json') expected.packages[''].version = version;

    const actual = JSON.parse(readFileSync(file, 'utf8'));

    if (!isDeepStrictEqual(actual, expected)) {
      throw new Error(`${file} must only change its root version for a release build.`);
    }
  }
}

function prepareGitRelease({ source, version, alreadyPublished }) {
  if (alreadyPublished) return false;

  const { PUBLISH_NEEDED } = process.env;

  if (!['true', 'false'].includes(PUBLISH_NEEDED)) {
    throw new Error('PUBLISH_NEEDED must be true or false.');
  }

  const tag = `v${version}`;
  const ref = `refs/tags/${tag}`;
  git('fetch', '--quiet', '--tags', 'origin', 'refs/heads/develop');

  // A retry can find the original push already completed, even after develop moved.
  if (git('tag', '--list', tag)) {
    const parent = git('show', '-s', '--format=%P', `${ref}^{commit}`);

    if (
      PUBLISH_NEEDED === 'true' ||
      parent !== source.commit ||
      git('cat-file', '-t', ref) !== 'tag'
    ) {
      throw new Error(`${tag} already exists for a different release.`);
    }

    git('diff', '--exit-code', ref, '--');
    return false;
  }

  if (git('rev-parse', 'FETCH_HEAD') !== source.commit) {
    throw new Error('develop has moved. Check npm before starting a new release.');
  }

  const message = `chore(release): ${tag}`;
  git(
    'commit',
    '--only',
    '--allow-empty',
    '-m',
    message,
    '--',
    'package.json',
    'package-lock.json',
  );
  git('tag', '--annotate', tag, '--message', message);
  return true;
}

async function main() {
  const command = process.argv[2];
  const { name, version: current } = JSON.parse(readFileSync('package.json', 'utf8'));
  const source = { name, commit: process.env.GITHUB_SHA };

  if (process.env.GITHUB_REF !== 'refs/heads/develop') {
    throw new Error('Public alpha releases must run from develop.');
  }

  if (git('rev-parse', 'HEAD') !== source.commit) {
    throw new Error('Checkout does not match the selected source commit.');
  }

  if (command === 'prepare') {
    const request = {
      action: process.env.VERSION_ACTION,
      target: process.env.TARGET_VERSION ?? '',
    };
    let selection;

    if (Number(process.env.GITHUB_RUN_ATTEMPT ?? '1') > 1) {
      selection = restoreSelection(source, request);
    } else {
      const { versions } = await readRegistry(name);
      const tags = git('tag', '--list', 'v*')
        .split('\n')
        .map((tag) => {
          return tag.slice(1);
        });
      const version = selectAlphaVersion(current, request.action, request.target, versions, tags);

      // A retry may finish its own Git push, never claim an older publication.
      selection = { source, request, version, alreadyPublished: versions[version] !== undefined };
    }

    const { version, alreadyPublished } = selection;
    console.log(`Selected ${name}@${version} from develop at ${source.commit} for npm tag alpha.`);
    execFileSync(
      'npm',
      ['version', version, '--no-git-tag-version', '--ignore-scripts', '--allow-same-version'],
      { stdio: 'inherit' },
    );
    verifyMetadata(version);
    mkdirSync('.github/release', { recursive: true });
    writeFileSync(selectionPath, JSON.stringify(selection));
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `version=${version}\nalready_published=${alreadyPublished}\n`,
    );
    return;
  }

  const selection = restoreSelection(source);
  const { version, alreadyPublished } = selection;
  verifyMetadata(version);

  if (command === 'status') {
    const integrity = packageIntegrity(process.env.PACKAGE_TARBALL);
    const registry = await readRegistry(name);
    const publish = shouldPublishPackage({ integrity, version, registry, distTag: 'alpha' });

    if (publish && alreadyPublished) {
      throw new Error(`${version} disappeared from npm after selection. Check the registry.`);
    }

    if (publish && git('tag', '--list', `v${version}`)) {
      throw new Error(`v${version} already exists in Git.`);
    }

    appendFileSync(process.env.GITHUB_OUTPUT, `publish=${publish}\n`);
    if (publish) appendFileSync(process.env.GITHUB_OUTPUT, `integrity=${integrity}\n`);
    return;
  }

  if (command === 'prepare-git') {
    const push = prepareGitRelease(selection);
    appendFileSync(process.env.GITHUB_OUTPUT, `push=${push}\n`);
    return;
  }

  throw new Error('Usage: node .github/release/alpha-release.mjs prepare|status|prepare-git');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
