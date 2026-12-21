import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { packageIntegrity, readRegistry, shouldPublishPackage } from './alpha-release.mjs';

const beta = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.(0|[1-9]\d*)$/;
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function promotedDistTag({ branch, version, cwd = process.cwd() }) {
  // A testing branch may also receive maintenance commits without a release.
  const testing = branch === 'testing';
  if (testing && !beta.test(version)) return null;
  if (!testing && (branch !== 'production' || !stable.test(version))) {
    throw new Error('Production requires a stable X.Y.Z version.');
  }

  const ref = `refs/tags/v${version}^{tree}`;
  const options = { cwd, encoding: 'utf8' };
  const tag = spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], options);

  if (tag.error) throw tag.error;
  if (testing && tag.status === 1) return null;
  if (tag.status !== 0) throw new Error(`Cannot resolve ${ref}.`);

  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], options);
  if (tag.stdout !== tree) {
    if (testing) return null;
    throw new Error(`Production contents do not match v${version}.`);
  }

  return testing ? 'beta' : 'latest';
}

if (import.meta.main) {
  const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const command = process.argv[2];

  if (command === 'check') {
    const distTag = promotedDistTag({ branch: process.env.GITHUB_REF_NAME, version });
    if (distTag) {
      appendFileSync(process.env.GITHUB_OUTPUT, `dist_tag=${distTag}\nversion=${version}\n`);
    } else {
      console.log('Skipping testing push without matching tagged beta contents.');
    }
  } else if (command === 'status') {
    const registry = await readRegistry(name);
    const integrity = packageIntegrity(process.env.PACKAGE_TARBALL);
    const publish = shouldPublishPackage(integrity, version, registry);
    if (!publish) console.log('Identical package already published. Leaving npm tags unchanged.');
    appendFileSync(process.env.GITHUB_OUTPUT, `publish=${publish}\n`);
  } else {
    throw new Error('Usage: node .github/release/promoted-release.mjs check|status');
  }
}
