# Contributing to Athom and Homey

First off all, thank you for taking the time to contribute!

The following is a set of guidelines for contributing to Athom and its packages, which are hosted in the [Athom Organization](https://github.com/athombv) on GitHub. These are just guidelines, not rules. Use your best judgment, and feel free to contact us if you have any questions.

Please join our [community slack](https://slack.athom.com), if you have not done so already.
We also have a [forum](https://forum.athom.com) for general discussions.


## Using the browser or React Native build locally

The npm package and branch build artifacts include the browser bundle and its license.
When using a Git checkout or a local link, run these commands in the Homey Lib checkout
before loading `homey-lib/webpack` or `homey-lib/react-native`.

```sh
npm ci
npm run pack
```

Run `npm run pack` again after changing the source or assets, or switching branches.
Git ignores the generated `webpack/` directory. For a test installation in another project,
use the branch build below.

## Testing a branch build

In GitHub Actions, choose **🛠️ Development - Build Branch**, select the branch and click **Run workflow**.
The branch must contain the workflow and its local validation action. The build runs lint and tests on
Node.js 24, generates the schemas, TypeScript declarations and webpack bundle, then checks the npm tarball.

Download the `branch-<commit SHA>` artifact from the completed run and unzip it. In a project that uses
Homey Lib, install the extracted tarball with `npm install --no-save /path/to/homey-lib-<version>.tgz`.
The version includes `-branch.<run ID>.<attempt>` so you can identify the build. The workflow leaves
Git and npm releases unchanged.

## Before submitting a bug or feature request

* **Have you actually read the error message**?
* Have you searched for similar issues?
* Have you updated homey, all apps, and the development tools (if applicable)?
* Have you checked that it's not a problem with one of the apps you're using, rather than Homey itself?
* Have you looked at what's involved in fixing/implementing this?
 
Capable programmers should always attempt to investigate and fix problems themselves before asking for others to help. Submit a pull request instead of an issue!

Regular support is provided through our [support staff](support@athom.com).

## A great bug report contains

* Context – what were you trying to achieve?
* Detailed steps to reproduce the error from scratch. Try isolating the minimal amount of code needed to reproduce the error.
* Any applicable log files or ID's.
* Evidence you've looked into solving the problem and ideally, a theory on the cause and a possible solution.

## A great feature request contains

* The current situation.
* How and why the current situation is problematic.
* A detailed proposal or pull request that demonstrates how the problem could be solved.
* A use case – who needs this feature and why?
* Any caveats.

## A great pull request contains

* Minimal changes. Only submit code relevant to the current issue. Other changes should go in new pull requests.
* Minimal commits. Please squash to a single commit before sending your pull request.
* No conflicts. Please rebase off the latest master before submitting.
* Code conforming to the existing conventions and formats. i.e. Please don't reformat whitespace.
* Passing tests in the test folder (if applicable). Use existing tests as a reference.
* Relevant documentation.

## Speeding up your pull request
Merging pull requests takes time. While we always try to merge your pull request as soon as possible, there are certain things you can do to speed up this process.

* Ask developers to review your code changes and post their feedback.
* Ask users to test your changes and post their feedback.
* Keep your changes to the minimal required amount, and dedicated to one issue/feature only.
* If your PR introduces new features or more than just a small fix, please sign our [Contributor License Agreement](https://go.athom.com/cla).
