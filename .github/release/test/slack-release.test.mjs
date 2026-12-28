import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { render } from '../../slack/release.mjs';

const root = new URL('../../../', import.meta.url);
const fixture = readFileSync(new URL('.github/slack/fixtures/standard.json', root), 'utf8');
const release = JSON.parse(fixture);

test('local previews label the same Homey Lib release as the publish workflow', () => {
  function runRenderer(env) {
    const output = execFileSync(process.execPath, ['.github/slack/release.mjs'], {
      cwd: root,
      encoding: 'utf8',
      env,
      input: fixture,
    });
    return JSON.parse(output);
  }

  const production = runRenderer({});
  const preview = runRenderer({ SLACK_IS_PREVIEW: 'true' });
  const version = release.tagName.slice(1);
  const npmUrl = `https://www.npmjs.com/package/homey-lib/v/${version}`;

  assert.equal(production.channel, undefined);
  assert.equal(preview.channel, undefined);
  assert.equal(
    production.text,
    `athombv/node-homey-lib: homey-lib@${version} was published to npm. ${release.url}`,
  );
  assert.match(preview.text, /^\[TEST\]/);
  assert.equal(production.blocks[0].text.text, `🚀 Homey Lib v${version} released`);
  assert.equal(preview.blocks[0].text.text, `🧪 Preview: Homey Lib v${version}`);
  assert.deepEqual(preview.blocks.slice(1), production.blocks.slice(1));

  const [, context, , notes, , install, actions] = production.blocks;
  assert.ok(context.elements[0].text.includes(`@${release.author.login}`));
  assert.match(notes.text, /\*\*Full diff\*\*:/);
  assert.ok(install.text.text.includes(`npm install homey-lib@${version}`));
  assert.equal(actions.elements[0].url, release.url);
  assert.equal(actions.elements[1].url, npmUrl);
});

test('empty notes and missing authors fall back to the default text and GitHub actor', () => {
  const { blocks } = render({ ...release, author: null, body: '  ' }, { actor: 'maintainer' });

  assert.ok(blocks[1].elements[0].text.includes('<https://github.com/maintainer|@maintainer>'));
  assert.equal(blocks[3].text, 'No release notes were provided.');
});

test('oversized changelogs link back to the complete release within the markdown limit', () => {
  const { blocks } = render({ ...release, body: 'line\n'.repeat(3000) });
  const notes = blocks[3].text;

  assert.ok(notes.length <= 11_500);
  assert.match(notes, /Changelog truncated/);
  assert.ok(notes.includes(release.url));
});

test(`beta notifications link to the GitHub Release and credit the announcer`, () => {
  const fixture = new URL(`.github/slack/fixtures/beta.json`, root);
  const prerelease = JSON.parse(readFileSync(fixture, 'utf8'));
  const version = prerelease.tagName.slice(1);
  const actor = 'maintainer';
  const message = render(prerelease, { actor });
  const preview = render(prerelease, { actor, isPreview: true });

  assert.equal(message.channel, undefined);
  assert.equal(
    message.text,
    `athombv/node-homey-lib: homey-lib@${version} was published to npm. ${prerelease.url}`,
  );
  assert.equal(message.blocks[0].text.text, `🚀 Homey Lib v${version} published to npm`);
  assert.equal(preview.blocks[0].text.text, `🧪 Preview: Homey Lib v${version}`);
  assert.match(preview.text, /^\[TEST\]/);
  assert.deepEqual(preview.blocks.slice(1), message.blocks.slice(1));

  const [, context, , notes, , install, actions] = message.blocks;
  assert.ok(
    context.elements[0].text.includes('Announced by <https://github.com/maintainer|@maintainer>'),
  );
  assert.equal(notes.text, prerelease.body);
  assert.ok(install.text.text.includes(`npm install homey-lib@${version}`));
  assert.equal(actions.elements[0].text.text, 'GitHub Release');
  assert.equal(actions.elements[0].url, prerelease.url);
  assert.equal(actions.elements[1].url, `https://www.npmjs.com/package/homey-lib/v/${version}`);

  const empty = render({ ...prerelease, body: '' });
  assert.equal(empty.blocks[3].text, 'No prerelease notes were provided.');
});

test('alpha availability stays compact in previews and announcements', () => {
  const tagName = 'v1.2.3-alpha.4';
  const release = { tagName, body: 'Do not post this changelog' };
  for (const isPreview of [true, false]) {
    const payload = render(release, { isPreview });
    assert.equal(payload.text.startsWith('[TEST]'), isPreview);
    assert.ok(payload.text.includes('Homey Lib v1.2.3-alpha.4'));
    assert.equal(payload.blocks.length, 1);
    assert.equal(payload.blocks[0].text.verbatim, true);
    assert.equal(payload.blocks[0].text.text, payload.text);
    assert.doesNotMatch(JSON.stringify(payload), /Do not post|github.com/);
    assert.equal(payload.unfurl_links, false);
  }
});
