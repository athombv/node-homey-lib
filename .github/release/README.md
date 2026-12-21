# Homey Lib release checks

In Actions choose **Release - Create Version** on `develop`.
Keep **dry_run** enabled for the first run. Verify the selected commit and package before disabling it.
Use **Development - Build Branch** for an installable artifact from a feature branch.

- Choose `alpha`, `beta` or `stable`. Automatic selection uses the next patch or continues
  the current prerelease core. Choose a bump or an exact version to override it.
- Inspect the source commit, version, tag and npm destination in the run summary.
  A dry run reserves no version and cannot verify npm publishing permissions.
- Stable preparation checks production against its tag, npm latest and pending promotions.
  The read-only preview stops on visible drafts, but GitHub can hide draft releases from
  tokens without push access. Confirm there are no drafts before a live release.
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
| Beta | Commit the version on develop and push its tag atomically. | Promote that tag to testing for npm beta. |
| Stable | Commit the version on develop, push its tag and release branch atomically, create a draft GitHub Release and open a PR to master. | Merge to master, publish the reviewed GitHub Release, then merge the production PR for npm latest. |

Use merge commits to preserve tag ancestry. Check the merged tree against the tag
before approving any promotion. Keep generated locales and other changes out of
release merges. If the contents change, stop and investigate. The publishing workflow
compares the entire tree again on testing and production.

### Beta promotion

Promote the exact tagged commit into `testing` with a merge commit. A maintenance
merge with a stable package version skips npm publication. Only a tagged
`X.Y.Z-beta.N` with matching contents can publish to npm beta.

### Stable promotion

1. Review the draft notes and the PR from `release/vX.Y.Z` to `master`. Keep the
   release branch at the tagged commit, even if develop moves on.
2. On Node 24, **CI - Test** compares both the PR source and GitHub's proposed
   merge with the tag. This also applies to direct develop-to-master promotions.
   If a check fails, investigate the difference before proceeding. Never move a
   published tag to resolve a conflict.
3. Merge to `master` and publish the reviewed GitHub Release. **Release - Promote
   to Production** opens the production PR when master matches the stable tag.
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
- **Beta** updates the dashboard. For a selected beta, use **Release - Slack Notifications**
  on develop with the explicit tag and notes describing what changed and what to test.
- **Stable** posts the changelog from the published GitHub Release.

`slack-preview` sends a real message to the development Slack test channel.
While production and the legacy `v2.56.0` tag still point to the original commit,
the default preview links to its source and labels the missing release notes.
`slack-resend` sends to the testing channel after verifying npm and Git.
Stable resends always require a published GitHub Release.
For a local preview with no Slack traffic use
`node .github/slack/release.mjs < .github/slack/fixtures/standard.json`.
Retry a failed dashboard refresh with **Slack - Refresh Developer Platform dashboard**
on develop. Neither recovery workflow republishes the package.
