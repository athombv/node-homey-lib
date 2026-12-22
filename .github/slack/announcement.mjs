import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listReleases } from '../release/changelog.mjs';

const tagPattern =
  /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(alpha|beta)\.(?:0|[1-9]\d*))?$/;
const production = 'refs/remotes/origin/production';
const legacyCommit = 'ec21a238ec4921dba13a34142bf13215865400c0';

function viewRelease(repository, tagName) {
  const release = listReleases(repository).find((item) => {
    return item.tag_name === tagName;
  });
  if (!release) throw new Error(`No GitHub Release found for ${tagName}.`);

  return {
    tagName: release.tag_name,
    isDraft: release.draft,
    isPrerelease: release.prerelease,
    publishedAt: release.published_at,
    url: release.html_url,
    author: release.author,
    body: release.body,
  };
}

export function reviewedRelease(release, tagName) {
  const match = tagPattern.exec(tagName);
  if (!match || match[0] !== tagName || match[1] === 'alpha') {
    throw new Error('Expected a stable or beta release tag.');
  }
  const beta = match[1] === 'beta';
  const channel = beta ? 'beta' : 'stable';
  if (
    release.tagName !== tagName ||
    release.isDraft !== false ||
    release.isPrerelease !== beta ||
    !release.publishedAt ||
    !release.body?.trim()
  ) {
    throw new Error(`Expected a published ${channel} GitHub Release with notes for ${tagName}.`);
  }
  return release;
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
  }

  const version = tagName.slice(1);
  const tag = `refs/tags/${tagName}^{commit}`;
  const tagged = JSON.parse(git('show', `${tag}:package.json`));

  if (tagged.name !== manifest.name || tagged.version !== version) {
    throw new Error(`${tagName} must contain ${manifest.name}@${version}.`);
  }

  if (resend) await verifyPublication(manifest.name, version, channel, fetchRegistry);

  if (channel === 'alpha') return { tagName };

  if (resend && channel === 'latest' && git('rev-parse', `${tag}^{tree}`) !== git('rev-parse', `${production}^{tree}`)) {
    throw new Error(`Production contents do not match ${tagName}.`);
  }

  const release = await readRelease(GITHUB_REPOSITORY, tagName);
  if (resend) return reviewedRelease(release, tagName);
  return release;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'published') {
    const { GITHUB_REPOSITORY, RELEASE_TAG } = process.env;
    const release = viewRelease(GITHUB_REPOSITORY, RELEASE_TAG);
    process.stdout.write(JSON.stringify(reviewedRelease(release, RELEASE_TAG)));
  } else {
    process.stdout.write(JSON.stringify(await selectAnnouncement(process.env)));
  }
}
