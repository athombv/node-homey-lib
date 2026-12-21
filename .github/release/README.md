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

### First beta

The legacy testing branch was last used for 2.0.8. Review its unique history
(`git log vX.Y.Z-beta.N..origin/testing`) before promotion. If its tip is still
`5023c6b543ae8bfef869fe489703973919c9415c` and the old changes can be retired,
start a separate promotion branch at the new beta tag. Merge the reviewed testing
history into that branch with `git merge --no-ff -s ours origin/testing`.
This retains the history while deliberately taking all files from the beta tag.
Verify `git diff --exit-code vX.Y.Z-beta.N HEAD` and check that testing has not
moved before merging the promotion into testing. Never force-push testing.
For subsequent betas, promote the tagged commit normally.

### First stable release

1. Review the draft notes and the release branch PR. Resolve the first merge
   with master on the release branch. Keep `webpack/index.js` deleted.
2. Check `git diff --exit-code vX.Y.Z HEAD` and merge to master. Publish the
   reviewed GitHub Release. **Release - Promote to Production** opens the
   production PR only when master matches the published stable tag.
3. For the first conflict with production, merge production into master on a
   clean checkout. Keep the webpack deletion and take `package.json` and
   `package-lock.json` from the exact release tag. Stop on any unexpected
   change. Check `git diff --cached --exit-code vX.Y.Z` before committing,
   then verify the resulting promotion tree against that tag again.
4. Merging to production publishes the verified tarball. The nine dependent
   repositories receive `update-homey-lib` only after npm latest resolves to
   the newly uploaded version. Pages still uses its separate production workflow.

## Recovery

- After a partial version push, inspect develop, the tag, release branch and draft.
  Complete missing draft or PR steps for the same tag before requesting a new version.
- For an interrupted alpha, retry the same workflow run so the original selection is
  reused. A matching published tarball skips upload. Different contents fail closed.
- Retry failed downstream jobs individually. An identical existing npm version
  skips publication and does not repeat downstream notifications.

## Slack after publication

New uploads send a compact deployment notice and request a Developer Platform
dashboard refresh for `homey-lib@<version>`. These jobs run independently of
the nine downstream updates. Dry runs and skipped uploads send nothing.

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
