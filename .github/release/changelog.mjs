import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const tagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/;

function git(args, cwd = process.cwd()) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }).trimEnd();
}

function api(path, method = 'GET', data) {
  const args = ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`, '--method', method];
  if (data) args.push('--input', '-');
  return JSON.parse(execFileSync('gh', args, { input: JSON.stringify(data), encoding: 'utf8' }));
}

function digest(text) {
  return createHash('sha256').update(text ?? '').digest('hex');
}

export function releaseRange(tag, cwd = process.cwd()) {
  const match = tagPattern.exec(tag);
  if (!match || match[0] !== tag) throw new Error('Expected a stable or beta tag.');

  const sha = git(['rev-parse', '--verify', `refs/tags/${tag}^{commit}`], cwd);
  const manifest = JSON.parse(git(['show', `${sha}:package.json`], cwd));
  if (manifest.name !== 'homey-lib' || tag !== `v${manifest.version}`) {
    throw new Error('Release tag does not match the Homey Lib manifest.');
  }

  // Production may have shipped from a separate branch. Preserve its tag for later previews.
  const baseline = git(
    ['for-each-ref', '--format=%(contents:trailers:key=Stable-Base,valueonly)', `refs/tags/${tag}`],
    cwd,
  );
  const beta = match[4] !== undefined;
  const core = tag.split('-')[0];

  if (
    baseline &&
    (!tagPattern.test(baseline) ||
      baseline.includes('-') ||
      baseline.localeCompare(core, 'en', { numeric: true }) >= 0)
  ) {
    throw new Error('Invalid production baseline on release tag.');
  }

  const tags = git(['tag', '--merged', sha, '--sort=-version:refname', '--list', 'v*'], cwd);
  const previous =
    tags.split('\n').find((candidate) => {
      const parts = tagPattern.exec(candidate);
      if (!parts || candidate === tag) {
        return false;
      }

      if (parts[4] !== undefined) {
        return beta && candidate.startsWith(`${core}-beta.`) && BigInt(parts[4]) < BigInt(match[4]);
      }

      return !baseline && candidate.localeCompare(core, 'en', { numeric: true }) < 0;
    }) || baseline;

  if (!previous) {
    throw new Error(`No earlier release tag in the history of ${tag}.`);
  }

  const base = git(['rev-parse', '--verify', `refs/tags/${previous}^{commit}`], cwd);
  return { tag, sha, previous, base, beta };
}

export function draftPayload(range, notes) {
  return {
    tag_name: range.tag,
    name: range.tag,
    body: notes,
    draft: true,
    prerelease: range.beta,
  };
}

// GitHub can rotate the temporary untagged URL whenever a draft is edited.
function releasesUrl(tag) {
  return `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/releases#release-${tag}`;
}

function createDraft(range) {
  const notes = api('releases/generate-notes', 'POST', {
    tag_name: range.tag,
    previous_tag_name: range.previous,
  });
  const draft = api('releases', 'POST', draftPayload(range, notes.body));
  const result = [
    `url=${releasesUrl(range.tag)}`,
    `draft_id=${draft.id}`,
    `body_hash=${digest(draft.body)}`,
  ];
  appendFileSync(process.env.GITHUB_OUTPUT, result.join('\n') + '\n');
}

export function draftContext(range, release, { preview, draftId, bodyHash }) {
  if (!release && preview) return range;
  if (!release || release.tag_name !== range.tag || release.prerelease !== range.beta) {
    throw new Error('Expected a matching GitHub Release with the correct prerelease flag.');
  }
  if (!preview && !release.draft) throw new Error('Only draft notes can be changed.');
  const hash = digest(release.body);
  if (draftId && (String(release.id) !== draftId || hash !== bodyHash)) {
    throw new Error('The newly created draft has already changed. Review it manually.');
  }
  return { ...range, id: release.id, hash, updated: release.updated_at };
}

export function listReleases(repository) {
  // Draft releases are available in the paginated list to maintainers.
  const pages = execFileSync('gh', [
    'api', '--paginate', '--slurp', `repos/${repository}/releases?per_page=100`,
  ], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  return JSON.parse(pages).flat();
}

function prepareEvidence(range, preview) {
  const { GITHUB_REPOSITORY, DRAFT_ID: draftId, BODY_HASH: bodyHash } = process.env;
  const releases = listReleases(GITHUB_REPOSITORY);
  const matches = releases.filter((release) => {
    return release.tag_name === range.tag;
  });
  if (matches.length > 1) throw new Error('Ambiguous release tag.');
  const context = draftContext(range, matches[0], { preview, draftId, bodyHash });
  const previous = releases.find((release) => {
    return !release.draft && release.tag_name === range.previous;
  });

  writeFileSync('release-context.json', JSON.stringify(context));
  writeFileSync('previous-release.md', previous?.body || 'No previous release notes.');
  writeFileSync('commits.txt', git(['log', '--format=%h %s', `${range.base}..${range.sha}`]));
  writeFileSync('changed-files.txt', git(['diff', '--name-status', range.base, range.sha]));
  const patch = git([
    'diff', '--no-ext-diff', '--unified=6', range.base, range.sha, '--',
    'lib/', 'assets/', 'index.js', 'react-native/', 'test/', 'package.json',
  ]);
  writeFileSync('changes.patch', patch || 'No library changes.');
  console.log(`Prepared ${range.previous} → ${range.tag} for review.`);
}

export function proposedNotes(output) {
  const requests = output.items.filter((item) => {
    return item.type === 'save_draft_notes';
  });
  if (requests.length !== 1) throw new Error('Expected exactly one proposed changelog.');
  const body = requests[0].body.trim();
  const invalidLine = body.split('\n').some((line) => {
    return line.trim() && !/^- \S/.test(line);
  });
  if (!body || body.length > 25000 || invalidLine) {
    throw new Error('Expected a short list of Markdown bullets.');
  }
  return body;
}

export function checkUnchanged(context, release, sha) {
  const current = draftContext(context, release, { preview: false });
  if (current.id !== context.id || current.updated !== context.updated || current.hash !== context.hash) {
    throw new Error('Draft edited during generation. Review the proposal in the summary.');
  }
  if (context.sha !== sha) throw new Error('The selected tag moved during generation.');
}

function saveProposal(tag, preview) {
  const context = JSON.parse(readFileSync('release-context.json', 'utf8'));
  if (!tagPattern.test(tag) || context.tag !== tag) throw new Error('Unexpected release context.');
  const body = proposedNotes(JSON.parse(readFileSync(process.env.GH_AW_AGENT_OUTPUT, 'utf8')));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Proposed changelog for ${tag}\n\n${body}\n`);
  if (preview || process.env.GH_AW_SAFE_OUTPUTS_STAGED === 'true') return;

  const path = `releases/${context.id}`;
  const sha = api(`commits/${tag}`).sha;
  const release = api(path);
  checkUnchanged(context, release, sha);

  const updated = api(path, 'PATCH', { tag_name: tag, body });
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n[Review draft](${updated.html_url}) · [GitHub Releases](${releasesUrl(tag)})\n`);
}

if (import.meta.main) {
  const { RELEASE_TAG: tag, GITHUB_REF, DRY_RUN } = process.env;
  if (GITHUB_REF !== 'refs/heads/develop') throw new Error('Select develop.');
  const preview = DRY_RUN !== 'false';
  switch (process.argv[2]) {
    case 'create':
      if (preview) throw new Error('Draft creation is disabled for dry runs.');
      createDraft(releaseRange(tag));
      break;
    case 'prepare':
      prepareEvidence(releaseRange(tag), preview);
      break;
    case 'save':
      saveProposal(tag, preview);
      break;
    default:
      throw new Error('Expected create, prepare or save.');
  }
}
