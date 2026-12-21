# Homey Lib release checks

In Actions choose **Release - Create Version (dry run only)** on `develop`.
This preview is separate from the existing Deploy workflow. It can only simulate publication.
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
