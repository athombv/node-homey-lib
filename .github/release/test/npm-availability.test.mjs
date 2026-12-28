import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { waitForPackage } from '../npm-availability.mjs';

const registry = 'https://registry.npmjs.org/homey-lib';
const bytes = Buffer.from('published tarball');
const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

function fixture(version = '2.56.1-alpha.0', tag = 'alpha') {
  const release = { version, tag, integrity };
  const tarball = `${registry}/-/homey-lib-${version}.tgz`;
  const metadata = {
    'dist-tags': { [tag]: version },
    versions: { [version]: { dist: { integrity, tarball } } },
  };
  const delays = [];
  let elapsed = 0;
  const options = {
    now() {
      return elapsed;
    },
    async wait(ms) {
      delays.push(ms);
      elapsed += ms;
      assert.ok(elapsed <= 600000);
    },
    async request(url) {
      if (url === registry) return Response.json(metadata);
      assert.equal(url, tarball);
      return new Response(bytes);
    },
  };
  return { release, metadata, options, delays };
}

test('verifies the exact upload for alpha, beta and stable', async () => {
  for (const [version, tag] of [['1.2.3-alpha.0', 'alpha'], ['1.2.3-beta.1', 'beta'], ['1.2.3', 'latest']]) {
    const { release, options } = fixture(version, tag);
    assert.equal(await waitForPackage(release, options), 0);
    await assert.rejects(waitForPackage({ ...release, tag: 'other' }, options), /matching npm tag/);
  }
});

test('waits for the right tag before downloading and retries an unavailable tarball', async () => {
  const { release, options, delays } = fixture();
  const { request } = options;
  let downloads = 0;
  options.request = async (url) => {
    if (url === registry) {
      if (delays.length === 0) throw new TypeError('network unavailable');
      if (delays.length === 1) return new Response(null, { status: 503 });
      if (delays.length === 2) return new Response(null, { status: 429 });
      if (options.now() < 187000) return Response.json({ 'dist-tags': { latest: '2.56.0' } });
    } else {
      assert.ok(options.now() >= 187000);
      downloads += 1;
      if (downloads === 1) return new Response(null, { status: 404 });
    }
    return await request(url);
  };

  assert.equal(await waitForPackage(release, options), 245);
  assert.deepEqual(delays, [5000, 10000, 20000, 30000, 30000, 30000, 30000, 30000, 30000, 30000]);
  assert.equal(downloads, 2);
});

test('times out on a different tag even when the version is available', async () => {
  const { release, metadata, options } = fixture();
  metadata['dist-tags'] = { alpha: '2.56.1-alpha.1', beta: release.version };
  await assert.rejects(waitForPackage(release, options), /within ten minutes/);
  assert.equal(options.now(), 600000);
});

test('stops immediately on a permanent failure or a different package', async () => {
  const { release, metadata, options, delays } = fixture();
  const dist = metadata.versions[release.version].dist;
  const { tarball } = dist;
  dist.tarball = 'https://example.com/other.tgz';
  await assert.rejects(waitForPackage(release, options), /Registry metadata/);
  dist.tarball = tarball;
  dist.integrity = 'sha512-wrong';
  await assert.rejects(waitForPackage(release, options), /Registry metadata/);
  dist.integrity = integrity;
  options.request = async (url) => {
    if (url === registry) return Response.json(metadata);
    return new Response('different bytes');
  };
  await assert.rejects(waitForPackage(release, options), /Downloaded homey-lib/);
  options.request = async () => {
    return new Response(null, { status: 403 });
  };
  await assert.rejects(waitForPackage(release, options), /HTTP 403/);
  assert.deepEqual(delays, []);
});
