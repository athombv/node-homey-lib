import { appendFileSync, readFileSync } from 'node:fs';

const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'));
const {
  GITHUB_REPOSITORY: repository,
  GITHUB_SHA: commit,
  GITHUB_REF_NAME: branch,
  DIST_TAG: distTag,
  DRY_RUN,
  PUBLISH_NEEDED,
  GIT_RELEASE,
} = process.env;

const spec = `${name}@${version}`;
const tag = `v${version}`;
const baseUrl = `https://github.com/${repository}`;
const npmUrl = `https://www.npmjs.com/package/${name}`;
const dryRun = DRY_RUN === 'true';
const preparing = branch === 'develop' && distTag !== 'alpha';
const published = !dryRun && !preparing;

let tagDetails = `[${tag}](${baseUrl}/tree/${tag})`;
let outcome;
let next;

if (dryRun) {
  tagDetails = `\`${tag}\` (target only)`;
  outcome = 'Dry run passed. Git and npm are unchanged. Publishing authentication was not tested.';
  if (distTag === 'latest') {
    outcome += '\n\n**Draft releases unverified.** GitHub can hide drafts from the read-only preview token. Check for drafts before releasing.';
  }

  next = `Check the source commit. To keep this number, select \`exact\` and enter \`${version}\` when ready to release.`;
} else if (preparing) {
  outcome = 'Version committed and tagged. npm publication awaits promotion.';
  if (distTag === 'beta') {
    const draft = `[draft prerelease on GitHub Releases](${process.env.RELEASE_URL})`;
    const review = process.env.ANNOUNCE_BETA === 'true'
      ? `Review and publish the ${draft} as a prerelease for Slack.`
      : `The ${draft} is editable. No testing channel announcement was requested.`;
    next = `${review} Promote the exact contents of \`${tag}\` to \`testing\` to publish the beta on npm.`;
  } else {
    next = `Review the [draft on GitHub Releases](${process.env.RELEASE_URL}) and the [promotion PR](${process.env.PROMOTION_URL}) before promoting to production.`;
  }
} else {
  if (PUBLISH_NEEDED === 'true') {
    outcome = 'npm accepted the publication. Registry processing may take a few minutes.';
  } else {
    outcome = 'Identical package already published. npm tags are unchanged.';
  }

  if (distTag === 'alpha' && GIT_RELEASE !== 'true') {
    tagDetails = `\`${tag}\` (not verified by this run)`;
  }

  next = 'Verify the exact version on npm and try the command below.';
}

const summary = [
  `## ${spec}`,
  '',
  outcome,
  '',
  `- Source branch \`${branch}\` at [${commit}](${baseUrl}/commit/${commit})`,
  `- Git tag ${tagDetails}`,
  `- npm tag \`${distTag}\` · [View on npm](${published ? `${npmUrl}/v/${version}` : npmUrl})`,
  '',
  '### Next step',
  '',
  next,
  '',
  published ? '### Try this version' : '### After publication',
  '',
  '```sh',
  `npm install ${spec}`,
  '```',
  '',
];

appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n'));
