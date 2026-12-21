import { readFileSync } from 'node:fs';

const { name: packageName } = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
);

const sender = {
  username: 'Homey Developer Platform',
  icon_url:
    'https://raw.githubusercontent.com/athombv/node-homey/38c39cefe7d0a162fa82a1ee1b16e64ad6715adc/assets/templates/app/widgets/public/homey-logo.png',
};

export function render(release, { isPreview = false, actor = 'homey-bot' } = {}) {
  const packageVersion = release.tagName.replace(/^v/, '');
  const isPrerelease = /-(alpha|beta)\.\d+$/.test(packageVersion);
  const npmUrl = `https://www.npmjs.com/package/${packageName}/v/${packageVersion}`;
  if (/-alpha\.\d+$/.test(packageVersion)) {
    const prefix = isPreview ? '[TEST] Preview' : '🧪 Alpha available';
    const text = `${prefix} · <${npmUrl}|Homey Lib v${packageVersion}>`;
    return {
      ...sender,
      text,
      blocks: [{ type: 'section', text: { type: 'mrkdwn', verbatim: true, text } }],
      unfurl_links: false,
      unfurl_media: false,
    };
  }

  const legacyPreview = isPreview && release.legacyPreview === true;
  const sourceLink = isPrerelease || legacyPreview;
  let attribution = isPrerelease ? 'Announced by' : 'Published by';
  if (legacyPreview) attribution = 'Previewed by';
  const user = isPrerelease ? actor : release.author?.login || actor;
  const repositoryUrl = release.url.split(/\/(?:releases\/tag|tree)\//)[0];
  const repository = new URL(repositoryUrl).pathname.slice(1);
  const fallback = isPrerelease
    ? 'No prerelease notes were provided.'
    : 'No release notes were provided.';
  const githubNotes = release.body?.trim() || fallback;
  const slackNotes = githubNotes.replace(/^\*\*Full Changelog\*\*:/m, '**Full diff**:');
  const notes = truncateMarkdown(slackNotes, release.url, { isPrerelease });
  const title = `Homey Lib v${packageVersion}`;
  const outcome = isPrerelease ? 'published to npm' : 'released';
  const heading = isPreview ? `🧪 Preview: ${title}` : `🚀 ${title} ${outcome}`;

  return {
    ...sender,
    text: isPreview
      ? `[TEST] ${repository}: preview of the ${packageName}@${packageVersion} npm release notification. ${release.url}`
      : `${repository}: ${packageName}@${packageVersion} was published to npm. ${release.url}`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: heading,
          emoji: true,
        },
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `<${repositoryUrl}|${repository}>  •  <${npmUrl}|${packageName}@${packageVersion}>  •  ${attribution} <https://github.com/${user}|@${user}>`,
          },
        ],
      },
      { type: 'divider' },
      {
        type: 'markdown',
        text: notes,
      },
      { type: 'divider' },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Install*\n\`\`\`npm install ${packageName}@${packageVersion}\`\`\``,
        },
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: sourceLink ? 'Source tag' : 'GitHub Release' },
            url: release.url,
          },
          {
            type: 'button',
            text: { type: 'plain_text', text: 'View on npm' },
            url: npmUrl,
          },
        ],
      },
    ],
  };
}

function truncateMarkdown(markdown, releaseUrl, { isPrerelease }) {
  const maxMarkdownLength = 11_500;
  if (markdown.length <= maxMarkdownLength) {
    return markdown;
  }

  const link = isPrerelease ? 'View the source tag' : 'View the complete release notes';
  const suffix = `\n\n_[Changelog truncated. ${link}](${releaseUrl})._`;
  const maxContentLength = maxMarkdownLength - suffix.length;
  let splitAt = markdown.lastIndexOf('\n', maxContentLength);
  if (splitAt < maxContentLength / 2) {
    splitAt = maxContentLength;
  }

  return `${markdown.slice(0, splitAt).trimEnd()}${suffix}`;
}

if (import.meta.main) {
  const release = JSON.parse(readFileSync(0, 'utf8'));
  const payload = render(release, {
    isPreview: process.env.SLACK_IS_PREVIEW === 'true',
    actor: process.env.GITHUB_ACTOR,
  });
  process.stdout.write(JSON.stringify(payload));
}
