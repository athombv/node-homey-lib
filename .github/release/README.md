# Homey Lib release checks

In Actions choose **📦 Release - Create Version** on `develop`.
Keep **dry_run** enabled for the first run. Verify the selected commit and package before disabling it.
Use **🛠️ Development - Build Branch** for an installable artifact from a feature branch.

- Choose `alpha`, `beta` or `stable`. Automatic selection uses the next patch or continues
  the current prerelease core. Choose a bump or an exact version to override it.
- Inspect the source commit, version, tag and npm destination in the run summary.
  A dry run reserves no version and cannot verify npm publishing permissions.
- Stable preparation checks production against its tag, npm latest and pending promotions.
  The read-only preview stops on visible stable drafts, but GitHub can hide draft releases from
  tokens without push access. Confirm there are no pending stable drafts before a live release.
  The final legacy tag `v2.56.0` predates GitHub Releases. Its original commit
  alone is exempt from the published GitHub Release requirement.

Run `node --test .github/release/test/*.test.mjs` with Node 24 after `npm ci`.

## Release from develop

The entry point stays in `deploy.yml` for npm trusted publishing. Select **develop**.
Older refs can still contain the former live Deploy action. Check the workflow on
the selected ref before running it. During migration, freeze legacy production pushes.

| Channel | With dry run disabled | Publication |
|---|---|---|
| Alpha | Build an isolated version commit and tag. Leave develop unchanged. | Upload to npm alpha, then push the tag. |
| Beta | Push the version commit and tag atomically, then create an editable GitHub prerelease draft. | Promote that tag to testing for npm beta. |
| Stable | Commit the version on develop, push its tag and release branch atomically, create a draft GitHub Release and open a PR to master. | Merge to master, publish the reviewed GitHub Release, then merge the production PR for npm latest. |

Use merge commits to preserve tag ancestry. Check the merged tree against the tag
before approving any promotion. Keep generated locales and other changes out of
release merges. If the contents change, stop and investigate. The publishing workflow
compares the entire tree again on testing and production.

### Editing a changelog

1. **📦 Release - Create Version** creates a GitHub draft for a real beta or stable
   version. Both optional checkboxes default to off. A version dry run skips draft
   creation, AI generation, tag changes and notifications.
2. **Generate a developer changelog with AI** asks Copilot to propose concise
   developer-facing bullets in place of GitHub's generated notes. Wait for this job
   before editing. The comparison uses the preceding beta tag of the same version
   if available. A first beta and a stable release compare against the previous
   stable tag. Alpha tags are ignored.
3. Edit the Markdown directly in the linked GitHub draft. You can replace it
   completely. Keep the tag and release type unchanged. Use
   **📦 Release - Slack Notifications** with `slack-preview` and the exact tag
   to see the result in the Slack test channel. A preview sends a real test message.
4. For a selected beta or stable release, publish the reviewed GitHub notes
   before merging the npm promotion. Slack reads the published body after
   npm verification. It adds installation instructions and links.

**📦 Release - Generate Changelog** on develop previews the proposed text for a
specific beta or stable tag in the Actions summary. This also works for historical
tags without a GitHub Release. Disable `dry-run` only to intentionally replace
an existing draft. The workflow refuses to update published releases and checks
for changes to the draft and tag before saving. If AI generation fails, edit the
draft yourself or rerun the generator for the same tag.

The workflow uses the organization secret `COPILOT_GITHUB_TOKEN`. Edit
`.github/workflows/generate-changelog.md` and run `gh aw compile generate-changelog`
to refresh its checked-in lock file.

### Beta promotion

Select **Announce this beta in Slack** when preparing a beta to record
`Announce-Beta: true` on its annotated tag. Publish the draft as a **prerelease**
with nonempty notes before promoting it to testing. If you skip this step for a
selected beta, publication stops before npm upload. Publish the reviewed notes
and rerun the failed jobs. Other betas can keep their draft private and proceed
without a testing-channel post. Beta drafts do not block stable releases.


Promote the exact tagged commit into `testing` with a merge commit. A maintenance
merge with a stable package version skips npm publication. Only a tagged
`X.Y.Z-beta.N` with matching contents can publish to npm beta.

### Stable promotion

1. Review the draft notes and the PR from `release/vX.Y.Z` to `master`. Keep the
   release branch at the tagged commit, even if develop moves on.
2. On Node 24, **✅ CI - Test** compares both the PR source and GitHub's proposed
   merge with the tag. This also applies to direct develop-to-master promotions.
   If a check fails, investigate the difference before proceeding. Never move a
   published tag to resolve a conflict.
3. Merge to `master` and publish the reviewed GitHub Release.
   **📦 Release - Promote to Production** opens the production PR when master
   matches the stable tag.
   CI accepts only `master` as its source and verifies both trees again.
4. Merging to `production` publishes the verified tarball. The eight dependent
   repositories receive `update-homey-lib` only after npm latest resolves to
   the new version and the tarball matches the upload. The mobile app uses its
   own monthly Dependabot updates. Pages still uses its separate production workflow.

## Recovery

- After a partial version push, inspect develop, the tag, release branch and draft.
  Complete missing draft or PR steps for the same tag before requesting a new version.
- For an interrupted alpha, retry the same workflow run so the original selection is
  reused. A matching published tarball skips upload. Different contents fail closed.
- Retry failed downstream jobs individually. An identical existing npm version
  skips publication and does not repeat downstream notifications.

## Slack after publication

After each new upload, the availability job waits up to ten minutes for the
correct npm tag and verifies the downloaded tarball against the upload's SHA-512
digest. Only then can the deployment notice, dashboard refresh, announcement and
stable dependency updates run. Dry runs and skipped uploads send nothing.

If npm processing takes longer, use **Re-run failed jobs** after checking the tag.
This retries availability without publishing again. The delivery summary shows
which jobs succeeded, failed or were skipped. The dashboard job links to its
exact run in the private platform repository and waits for its result.

- **Alpha** sends one availability link without a changelog to `#testing-homey-developer-platform`.
- **Beta** updates the dashboard. Selected betas also post the published GitHub
  prerelease notes. Use `slack-resend` with the exact tag to send the current
  npm beta manually after publishing its GitHub prerelease.
- **Stable** posts the changelog from the published GitHub Release.

`slack-preview` sends a real message to the development Slack test channel.
While production and the legacy `v2.56.0` tag still point to the original commit,
the default preview links to its source and labels the missing release notes.
`slack-resend` sends to the testing channel after verifying npm and Git.
Stable resends always require a published GitHub Release.
For a local preview with no Slack traffic use
`node .github/slack/release.mjs < .github/slack/fixtures/standard.json`.
Retry a failed dashboard refresh with **💬 Slack - Refresh Developer Platform Dashboard**
on develop. Neither recovery workflow republishes the package.
