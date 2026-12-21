import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import semver from 'semver';

import { readRegistry } from './alpha-release.mjs';

function stableCore(version) {
  return semver.valid(version) === version && /^\d+\.\d+\.\d+$/.test(version);
}

export function assertNoPendingStableRelease(production, mergedTags) {
  for (const tag of mergedTags) {
    const version = tag.replace(/^v/, '');
    if (stableCore(version) && semver.gt(version, production)) {
      throw new Error(`Finish releasing ${tag} before creating another version.`);
    }
  }
}

export function resolveReleaseVersion({
  channel,
  action,
  target = '',
  current,
  production,
  versions,
  tags,
}) {
  if (!['beta', 'stable'].includes(channel)) throw new Error('Select beta or stable.');
  if (!['auto', 'patch', 'minor', 'major', 'exact'].includes(action)) {
    throw new Error('Unknown version action.');
  }
  if (!stableCore(production)) throw new Error('Production must contain a stable version.');
  if (!current || semver.valid(current) !== current) {
    throw new Error('Invalid development version.');
  }
  if (action !== 'exact' && target) throw new Error('Use exact to specify a target version.');

  const occupied = new Set(versions);
  for (const tag of tags) {
    if (tag.startsWith('v')) occupied.add(tag.slice(1));
  }

  const currentCore = current.split('-')[0];
  const continuePrerelease = action === 'auto' && current !== currentCore;
  let core = currentCore;
  let exactBeta = false;

  if (action === 'exact') {
    exactBeta = channel === 'beta' && /^\d+\.\d+\.\d+-beta\.\d+$/.test(target);
    if (!target || semver.valid(target) !== target || (!stableCore(target) && !exactBeta)) {
      throw new Error('Specify X.Y.Z or a matching X.Y.Z-beta.N for a beta.');
    }
    core = target.split('-')[0];
  } else if (!continuePrerelease) {
    const bump = action === 'auto' ? 'patch' : action;
    core = semver.inc(currentCore, bump);

    // Legacy releases can already occupy the next stable patch.
    while (bump === 'patch' && occupied.has(core)) {
      core = semver.inc(core, 'patch');
    }
  }

  if (!stableCore(core) || occupied.has(core)) {
    throw new Error(
      `Version ${core} already exists or is invalid. Choose an unused release target.`,
    );
  }

  let version = core;
  if (channel === 'beta') {
    let next = 0n;
    for (const candidate of [...occupied, current]) {
      if (!candidate.startsWith(`${core}-beta.`)) continue;
      const number = candidate.slice(`${core}-beta.`.length);
      if (!/^(0|[1-9]\d*)$/.test(number)) continue;

      const successor = BigInt(number) + 1n;
      if (successor > next) next = successor;
    }

    if (exactBeta && BigInt(target.split('.').at(-1)) < next) {
      throw new Error(`Choose a new beta version at or above ${core}-beta.${next}.`);
    }
    version = exactBeta ? target : `${core}-beta.${next}`;
  }

  if (!semver.gt(version, production) || semver.lt(version, current)) {
    throw new Error(
      `Target ${version} must advance production ${production} and not regress ${current}.`,
    );
  }
  return version;
}

if (import.meta.main) {
  const [channel, action, target] = process.argv.slice(2);
  const current = JSON.parse(readFileSync('package.json', 'utf8'));
  const production = JSON.parse(execFileSync('git', ['show', 'origin/production:package.json']));
  const mergedTags = execFileSync('git', ['tag', '--merged', 'HEAD'], { encoding: 'utf8' });
  assertNoPendingStableRelease(production.version, mergedTags.split('\n'));

  const tags = execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' });
  const { versions } = await readRegistry(current.name);
  const next = resolveReleaseVersion({
    current: current.version,
    production: production.version,
    channel,
    action,
    target,
    versions: Object.keys(versions),
    tags: tags.split('\n'),
  });

  const distTag = channel === 'stable' ? 'latest' : 'beta';
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `current=${current.version}\nbaseline=${production.version}\nnext=${next}\ntag=v${next}\ndist_tag=${distTag}\n`,
  );
}
