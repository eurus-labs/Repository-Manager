---
name: verify-repository-manager
description: The verification kit of the Repository Manager VS Code extension — its dependency, build, lint, test, UI and packaging checks with commands and pass criteria, a feature map, and a CLI to build fresh, map a diff to feature areas, run the checks and capture evidence. It gives no verdict; verify-change and implement read it, and AGENTS.md says to follow it before reporting a change done.
---

# Repository Manager verification kit

This kit holds the extension's checks, feature map and CLI. It gives no verdict: `verify-change` (or
`implement`, for the changes it makes) runs these checks, fixes the criteria, compares with the base and
gives the verdict. Per AGENTS.md this repository's own kit takes precedence over `verify-change` where both
cover a step.

The extension runs inside VS Code, which an agent cannot start here. Its behavior is driven through the
harnesses the repository already has:

- **Node smoke suites** (`src/test/*Smoke.js`) run the real host code against real Git repositories in
  the system temporary folder, with a scripted `vscode` and scripted models.
- **Playwright UI tests** (`uiSnapshots.js`, `studioEditorUi.js`, `studioChatUi.js`, `studioRunsUi.js`) load the real
  webview pages under their Content Security Policy in Chromium, against the real providers.

A live run in VS Code with Copilot is a person's step; this kit names it but cannot do it.

## Rules

- Always run `$V stop` at the end, also after a failed step (it starts nothing, so it is a no-op here).
- The CLI is `scripts/verify` (Node, standard library). It runs the repository's own npm scripts and `git`. It
  writes `.verify/` (evidence; ignored by Git) and, through the UI tests, `ui-snapshots/` (ignored too). It
  starts no server. The only network use is a best-effort `git fetch origin main` in `doctor` and `affected`.
- Never save an environment variable, token or request header in evidence. `capture` stores only the command,
  its output, the exit code, the tree fingerprint and the time.
- Never run `npm run package` output through `code --install-extension` without the person's say-so: that is
  a live step outside this kit.

## Checks

| Check | Kind | Command | Applies when | Required | Passes when |
| ----- | ---- | ------- | ------------ | -------- | ----------- |
| deps | dependencies | `npm ci --dry-run --ignore-scripts` | `package.json`, `package-lock.json` changed | yes (CI: `npm ci`) | exit 0: the two files agree. Offline, about 1 second |
| compile | build | `npm run compile` | always | yes (CI: `npm test` compiles) | exit 0 |
| lint | lint | `npm run lint` | `src/**/*.ts`, `eslint.config.mjs`, `package.json`, `package-lock.json` changed | yes (CI: `npm test` lints) | exit 0, no ESLint error |
| static-analysis | static analysis | — (CodeQL runs only in GitHub; strict TypeScript is the compile check) | always | no | read the pull request's CodeQL and Analyze results; locally `not run` |
| unit | tests | `npm test` | always | yes (CI gate) | exit 0: every suite in package.json `test` passed; skipped suites listed beside `passed` |
| ui | tests | `npm run test:ui` (needs Chromium) | `resources/**`, `src/webview/**`, `src/handlers/**`, the panel, launcher, requirements, studio and review host files, the UI tests, `package.json`, `package-lock.json` | yes (CI gate) | exit 0 and every UI test in `test:ui` prints "passed" |
| package | build | `npm run package` | `package.json`, `package-lock.json`, `.vscodeignore`, `resources/**`, `src/**`, `CHANGELOG.md`, `README.md` | yes (CI gate) | exit 0 and `DONE  Packaged: <file>.vsix` with the file present |
| commits | conventions | (built into `check`) | commits since the base | yes (AGENTS.md) | one identity, a GitHub no-reply address for author and committer, no AI trailer, footer or session link |

Property-based and formal tools: the repository has none; nothing to record.

## Known failures

Recorded, not accepted: the check still fails. Only a written repository policy accepts a failure.

| Check | On | Finding |
| ----- | -- | ------- |
| ui | `main` at `c002c32` (2026-12-10) | intermittent, not constant: `studioChatUi.js` failed once in a full `test:ui` run at `assert.equal(await light.textContent('#send'), 'Send')` (line ~501; the button still said `Stopping…`) and passed 3 of 3 runs alone. Re-run `node src/test/studioChatUi.js`, report both outcomes, and do not call it a regression without the repeat. A fix would wait for the label with `waitForFunction`. |
| unit | `main` at `c002c32` (2026-12-10) | passes with 2 skipped, not failed: "Container tests SKIPPED" and "Step container test SKIPPED" when neither `docker` nor `podman` answers. The container paths are unverified on such a machine. |

## Isolation

The kit starts no server, port or database. `explore` keeps its run store and workspace in its own
`.verify/explore-<area>-<seed>/`. Tests make their own Git repositories in the system temporary
folder, so runs of different changes may overlap. Two runs in the **same checkout** share `out/` and
`ui-snapshots/`; give each agent its own checkout or worktree.

## Commands

Run everything from the repository root, with `V=.github/skills/verify-repository-manager/scripts/verify`.

| Command | Does |
| ------- | ---- |
| `node $V doctor` | Starts a run and records the tree fingerprint. Fails when `node_modules` is not what `package-lock.json` says, refreshes `origin/main`, compiles if the tree changed since the last build, finds Chromium. |
| `node $V affected [<base> \| <a>..<b>]` | Lists the feature files of the affected areas (`via <path>` for an area reached only through `uses:`), then `unmapped:` paths and the checks that apply. |
| `node $V check [<name>…] [--affected <base>]` | Runs the checks; prints one line per row of `## Checks`; each ends `passed`, `failed`, `not applicable` or `not run`. Exits non-zero when a selected required check is not `passed`. |
| `node $V start`, `url`, `stop` | Print that nothing is started: the extension runs in VS Code. |
| `node $V capture <label> -- <command…>` | Saves the command's output, exit code and tree fingerprint under `.verify/<run-id>/`. |
| `node $V capture <label> --screenshot <url>` | A PNG of a page (for example a `file://` webview page) with the repository's `playwright-core`, else Chrome or Chromium on `PATH`; exit 3 and `not run` when neither yields an image. |
| `node $V report` | Lists the run's captures; `STALE` marks a capture made on an older tree than `doctor` saw. |
| `node $V clean [--keep <n>] [--yes]` | Lists old run folders; deletes only with `--yes`, which you pass only after the person agrees to that list. |
| `node $V explore <area> [--steps N] [--seed S] [--include-observed] [--base REF] [--trust] [--replace]` | Only `studio` has a `## States` section. Compares its commands with the file on the base (`origin/main`) and, if any is new or changed, prints them and exits non-zero without running; `--trust` runs them. Then a seeded random walk over the area's run lifecycle through the real engine (`scripts/studio-run.js`), `Drive` then `Check` per step, each captured under `.verify/explore-<area>-<seed>/`; prints the seed and a replay command, stops at the first failed `Check`, and ends at `[*]`. Only `[confirmed: …]` transitions are walked; with `--include-observed` a failed `[observed]` one is `suspected` and does not change the exit code. Commands run with a scrubbed environment (`PATH`, `HOME`, `LANG`, `LC_*`, `TERM`, `TMPDIR`, `V`, `EXPLORE_DIR`). |

There is no `--video`: the UI tests are Playwright scripts that record no video.

## Procedure

1. `node $V doctor` — stop on any failure. For a dependency bump (a Dependabot branch) run `npm ci` first: an
   old install would run the old tool, so lint and tests would pass or fail for the wrong reason.
2. `node $V affected [<base>]` — read every listed feature file. Report `unmapped:` source paths as a map gap
   (docs and tests are unmapped by design).
3. `node $V check --affected [<base>]`.
4. For each affected area, run the smoke suites and UI tests its feature file names under **Driving it**, each
   through `node $V capture <label> -- node src/test/<name>`. Cover the success, cancel, error and empty paths
   those suites cover; when the change adds behavior, the change must add the test that drives it, and that
   test must fail without the change.
5. When the change touches `src/studio/engine.ts`, `src/studio/steps.ts` or the run lifecycle, also
   `node $V explore studio --include-observed` (after reading the commands, `--trust` while the file is new).
6. `node $V stop`, then `node $V report`; hand the captures to `verify-change` (or `implement`) for the verdict.

## Driving it

- **Host code:** `node src/test/<name>Smoke.js` after `doctor` (they read `out/`). Each prints
  `… passed` or `…: ok` and exits non-zero on the first failed assertion.
- **Webviews:** `npm run test:ui`, or one test: `PLAYWRIGHT_CHROMIUM_PATH=<chromium> node src/test/<name>.js`
  after `doctor`. Screenshots go to `ui-snapshots/`; open the ones the change affects and look at them.
  Tests wait with `waitForFunction` and locators, never fixed sleeps; do the same in new tests.
- **Proving a test can fail:** edit the compiled file in `out/` (or the page in `resources/`) to undo the
  change, run the test, see it fail, restore the file (`node $V doctor` recompiles from source).
- **Live VS Code** (a person): `node $V check package`, then `code --install-extension <vsix>` and Reload Window.
  Needed for anything a scripted `vscode` cannot show: real `CustomTextEditor` undo, Copilot replies, menus.
- **Cloud Chromium:** `doctor` finds `/opt/pw-browsers/chromium-<n>/chrome-linux*/chrome` without setting
  `PLAYWRIGHT_CHROMIUM_PATH`.

## Gotchas

- **Stale base.** A fresh or shallow clone can hold an old `origin/main`; `commits` then also judges commits that
  are already on `main` (their committer is `GitHub <noreply@github.com>`, expected for squash merges).
  `doctor` and `affected` fetch `origin/main` first; if the fetch fails, `doctor` says so.
- **Dependency bumps** (Dependabot): the proof is `deps`, then `lint`, `unit`, `ui`, `package` on a clean `npm ci`.
  A major bump can pass `npm ci` and still break `lint` (ESLint 10 dropped `.eslintrc`, PR #207, fixed by
  `eslint.config.mjs` in PR #213), so never judge a bump by `deps` alone.
- **Baseline** (`main`, 2026-12-10, after PR #213): `deps`, `compile`, `lint`, `unit` (78 suites, 2 skipped, see
  Known failures) and `package` pass; `ui` passes when its tests run alone.

## Feature map

`references/features/README.md` is the index, the owned paths (`owns:`), the shared code each area depends on
(`uses:`), the baseline preconditions and the full-sweep order.
