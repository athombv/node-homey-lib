import { execFileSync } from 'node:child_process';

export function checkPromotion({ base, head, headSha, cwd = process.cwd() }) {
  function git(...args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  }

  if (base === 'production' && head !== 'master') {
    throw new Error('Production promotions must come from master.');
  }

  const { version } = JSON.parse(git('show', `${headSha}:package.json`));
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Promotions require a stable X.Y.Z version.');
  }

  const tag = `v${version}`;
  const ref = `refs/tags/${tag}`;
  if (!git('tag', '--list', tag)) {
    throw new Error(`Missing stable tag ${tag}.`);
  }

  if (base === 'master' && head !== 'develop') {
    if (head !== `release/${tag}` || git('rev-parse', '--verify', `${ref}^{commit}`) !== headSha) {
      throw new Error(`The promotion branch must be release/${tag} at the tagged commit.`);
    }
  }

  // The PR head can match the release while a merge adds changes from the base branch.
  const taggedTree = git('rev-parse', '--verify', `${ref}^{tree}`);
  if (git('rev-parse', `${headSha}^{tree}`) !== taggedTree) {
    throw new Error(`The pull request source differs from ${tag}.`);
  }
  if (git('rev-parse', 'HEAD^{tree}') !== taggedTree) {
    throw new Error(`Merging into ${base} would change the contents of ${tag}.`);
  }
}

if (import.meta.main) {
  checkPromotion({
    base: process.env.GITHUB_BASE_REF,
    head: process.env.GITHUB_HEAD_REF,
    headSha: process.env.PR_HEAD_SHA,
  });
}
