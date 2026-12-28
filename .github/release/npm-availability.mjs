import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const registry = 'https://registry.npmjs.org/homey-lib';

async function readRegistry(url, request) {
  let response;
  try {
    response = await request(url, {
      headers: { 'Cache-Control': 'no-cache' },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) {
      if (url === registry) return await response.json();
      return await response.arrayBuffer();
    }
  } catch (error) {
    if (error.name === 'TimeoutError' || error instanceof TypeError) return;
    throw error;
  }

  if ([404, 408, 429].includes(response.status) || response.status >= 500) return;
  throw new Error(`npm returned HTTP ${response.status} for ${url}.`);
}

async function checkPackage({ version, tag, integrity }, request) {
  const metadata = await readRegistry(registry, request);
  if (!metadata || metadata['dist-tags']?.[tag] !== version) return false;

  // Avoid caching a 404 for a tarball while npm is still processing the upload.
  const dist = metadata.versions?.[version]?.dist;
  if (!dist) return false;

  const tarball = `${registry}/-/homey-lib-${version}.tgz`;
  if (dist.tarball !== tarball || dist.integrity !== integrity) {
    throw new Error(`Registry metadata for homey-lib@${version} differs from the upload.`);
  }

  const bytes = await readRegistry(tarball, request);
  if (!bytes) return false;

  const downloaded = createHash('sha512').update(new Uint8Array(bytes)).digest('base64');
  if (`sha512-${downloaded}` !== integrity) {
    throw new Error(`Downloaded homey-lib@${version} differs from the upload.`);
  }
  return true;
}

export async function waitForPackage(release, { request = fetch, wait = delay, now = Date.now } = {}) {
  const { version, tag, integrity } = release;
  const match = /^(?:\d+\.){2}\d+(?:-(alpha|beta)\.\d+)?$/.exec(version);
  if (!match || (match[1] ?? 'latest') !== tag || !integrity) {
    throw new Error('Expected a Homey Lib version, matching npm tag and uploaded package integrity.');
  }

  const start = now();
  const delays = [5000, 10000, 20000];
  let attempt = 0;
  while (true) {
    if (await checkPackage(release, request)) {
      return Math.round((now() - start) / 1000);
    }

    const remaining = 600000 - (now() - start);
    if (remaining <= 0) {
      throw new Error(`npm did not serve homey-lib@${version} on ${tag} within ten minutes. Retry the availability job.`);
    }

    await wait(Math.min(delays[attempt] ?? 30000, remaining));
    attempt += 1;
  }
}

if (import.meta.main) {
  const { VERSION: version, DIST_TAG: tag, PACKAGE_INTEGRITY: integrity } = process.env;
  const seconds = await waitForPackage({ version, tag, integrity });
  console.log(`Verified homey-lib@${version} on npm ${tag} after ${seconds}s.`);
  appendFileSync(process.env.GITHUB_OUTPUT, `seconds=${seconds}\n`);
}
