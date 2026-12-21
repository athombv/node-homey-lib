import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const tagPattern =
  /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(alpha|beta)\.(?:0|[1-9]\d*))?$/;
const production = 'refs/remotes/origin/production';
const legacyCommit = 'ec21a238ec4921dba13a34142bf13215865400c0';

function viewRelease(repository, tagName) {
  const fields = 'tagName,author,body,url,isDraft,isPrerelease,publishedAt';
  const json = execFileSync(
    'gh',
    ['release', 'view', tagName, '--repo', repository, '--json', fields],
    { encoding: 'utf8' },
  );
  return JSON.parse(json);
}

async function verifyPublication(name, version, channel, fetchRegistry) {
  const response = await fetchRegistry(`https://registry.npmjs.org/${name.replace('/', '%2f')}`, {
    headers: { 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`Cannot verify ${name} on npm (HTTP ${response.status}).`);
  }

  const registry = await response.json();
  const published = registry?.versions?.[version];

  if (registry?.name !== name || published?.name !== name || published?.version !== version) {
    throw new Error(`Cannot verify ${name}@${version} on npm.`);
  }

  if (registry['dist-tags']?.[channel] !== version) {
    throw new Error(`${name}@${version} is not the current npm ${channel} version.`);
  }
}

export async function selectAnnouncement(
  env,
  {
    cwd = process.cwd(),
    fetchRegistry = fetch,
    readRelease = viewRelease,
    resolveCommit = (ref) => {
      return execFileSync('git', ['rev-parse', `${ref}^{commit}`], { cwd, encoding: 'utf8' }).trim();
    },
  } = {},
) {
  const { GITHUB_REF, GITHUB_REPOSITORY, OPERATION, RELEASE_TAG } = env;

  if (GITHUB_REF !== 'refs/heads/develop') {
    throw new Error('Run the Slack workflow from develop.');
  }

  if (OPERATION !== 'slack-preview' && OPERATION !== 'slack-resend') {
    throw new Error('Select slack-preview or slack-resend.');
  }

  if (!GITHUB_REPOSITORY) throw new Error('Missing GitHub repository.');

  function git(...args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  }

  const manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
  const resend = OPERATION === 'slack-resend';
  let tagName = RELEASE_TAG;

  if (!tagName) {
    const source = JSON.parse(git('show', `${production}:package.json`));
    tagName = `v${source.version}`;
  }

  const match = tagPattern.exec(tagName);

  if (!match || match[0] !== tagName) {
    throw new Error('Expected vX.Y.Z, vX.Y.Z-alpha.N or vX.Y.Z-beta.N.');
  }

  const channel = match[1] ?? 'latest';

  if (!RELEASE_TAG && channel !== 'latest') {
    throw new Error('Production must contain a stable release.');
  }

  if (resend && channel === 'beta' && !env.BETA_NOTES?.trim()) {
    throw new Error('Include what changed and what to test for a selected beta.');
  }

  if (!resend && channel === 'latest') {
    // The last legacy release has a production tag but no GitHub Release.
    if (
      tagName === 'v2.56.0' &&
      resolveCommit(production) === legacyCommit &&
      resolveCommit(`refs/tags/${tagName}`) === legacyCommit
    ) {
      return {
        tagName,
        url: `https://github.com/${GITHUB_REPOSITORY}/tree/${tagName}`,
        body: 'This version predates GitHub Releases. No release notes are available.',
        legacyPreview: true,
      };
    }

    return await readRelease(GITHUB_REPOSITORY, tagName);
  }

  const version = tagName.slice(1);
  const tag = `refs/tags/${tagName}^{commit}`;
  const tagged = JSON.parse(git('show', `${tag}:package.json`));

  if (tagged.name !== manifest.name || tagged.version !== version) {
    throw new Error(`${tagName} must contain ${manifest.name}@${version}.`);
  }

  if (resend) await verifyPublication(manifest.name, version, channel, fetchRegistry);

  if (channel !== 'latest') {
    const article = channel === 'alpha' ? 'an' : 'a';
    return {
      tagName,
      url: `https://github.com/${GITHUB_REPOSITORY}/tree/${tagName}`,
      body:
        channel === 'beta' && env.BETA_NOTES?.trim()
          ? env.BETA_NOTES.trim()
          : `This is ${article} ${channel} build. Use the exact version below to try it.`,
    };
  }

  if (git('rev-parse', `${tag}^{tree}`) !== git('rev-parse', `${production}^{tree}`)) {
    throw new Error(`Production contents do not match ${tagName}.`);
  }

  const release = await readRelease(GITHUB_REPOSITORY, tagName);

  if (
    release.tagName !== tagName ||
    release.isDraft !== false ||
    release.isPrerelease !== false ||
    !release.publishedAt
  ) {
    throw new Error(`A published stable GitHub Release is required for ${tagName}.`);
  }

  return release;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const release = await selectAnnouncement(process.env);
  process.stdout.write(JSON.stringify(release));
}
