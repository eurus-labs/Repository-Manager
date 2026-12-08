# Plan 25 — Export an internal copy with placeholders and a config script

Status: implemented
Date: 2026-12-08
Branch: `feat/internal-export-script`
Baseline: `main` at `7cb75e7bd65dff32a5276485bdb0b07161bb9e10` (3.15.0)
Target: new `scripts/internal/` (export script, apply script, rules, example config), new `src/test/internalExportSmoke.js`,
`package.json` (`test` script only), `.vscodeignore`, new `docs/internal-version.md`, `CHANGELOG.md`

## Goal

The user asked on 2026-12-08 for an internal version that holds no Eurus Labs data: every reference to Eurus Labs, to
the user's name, or to other outside information becomes a placeholder. A script then fills those properties from a
config file. The user decided:

- **Form:** a script exports a copy. The public repository stays as it is, and the export runs again for each release.
- **Dropped entirely from the copy:** `docs/plans/`, the CHANGELOG's older versions, `.claude/settings.json` together
  with the Skills bullet in `AGENTS.md`, and `docs/agent-harness.md`.

What the baseline holds (from `git grep -i eurus`, excluding `package-lock.json`, which has none):

- **`package.json`:** `repository.url`, `bugs.url`, `homepage`, and the default of
  `repositoryManager.studio.skillSources` (`eurus-labs/skills`).
- **Text:** the README download link, `docs/agent-studio.md` (4 lines), `src/studio/skills.ts` (a comment), and
  `src/studio/studioChat.ts:195` (an input placeholder).
- **Tests:** `src/test/studioSkillsSmoke.js` (URLs of `eurus-labs/skills`) and `src/test/uiSnapshots.js` (the author
  `Eurus Unit`, `eurus@example.com`).
- **Process files:** `AGENTS.md`, `.claude/settings.json`, and the CHANGELOG, which names "Thanh Hoang" and
  Eurus7895.
- **Git history:** every commit is by Eurus. The copy carries no history.

**Minimum value:** one command produces a folder with no Eurus Labs data, whose outside properties are placeholders
or values from a config file. That folder builds, tests and packages as the public repository does, and changing the
config and running the apply script again updates every property.

## Decisions

1. **Two scripts, in Node with no new dependencies**, under `scripts/internal/`:
   - `export.js --out <dir> [--config <file>]` runs in the public repository.
   - `apply.js [--config <file>] [--check]` ships inside the copy. It also stays in the public repository, so the
     smoke test can run it.

   Both are plain CommonJS, run with `node`. Each prints what it did and exits non-zero on any problem.
2. **The config file is JSON**, `internal.config.json` at the copy's root. `internal.config.example.json` ships beside
   it, with every key and a one-line `_comment`. Keys (all strings):

   | Key | Replaces | Required |
   | --- | --- | --- |
   | `ORG` | `eurus-labs` / `Eurus7895` as a GitHub owner | yes |
   | `REPO_URL` | `https://github.com/eurus-labs/Repository-Manager` (repository, homepage and the README link; `bugs.url` is `REPO_URL` + `/issues`) | yes |
   | `SKILLS_REPO` | `eurus-labs/skills` (the setting's default, the input placeholder, docs) | no: empty makes the setting default `[]` and the input placeholder `owner/repository` |
   | `PUBLISHER` | `package.json` `publisher` (`repository-manager` today) | no: empty keeps `repository-manager` |

   An unknown key, or a value that is not a string, is an error. A missing required key leaves its placeholder and is
   reported.
3. **Placeholders are `{{KEY}}`.** `export.js` writes the copy with placeholders, then runs `apply.js` with the given
   config. Without `--config`, the copy keeps every placeholder: this is the version that can be shared.
4. **Re-running `apply.js` always works from templates.** The export saves the placeholder version of every file that
   contains a placeholder under `.internal/template/<same path>`, and records the file list in
   `.internal/manifest.json`. `apply.js` renders each template into its real path. Running it again with a changed
   config updates every property, with no search for old values. `--check` renders nothing: it exits non-zero and
   lists each `{{KEY}}` still unfilled for the current config. `docs/internal-version.md` (copied into the copy) states
   that templated files are edited in `.internal/template/`, not in place.
5. **The rules are data, in the public repository only.** `scripts/internal/rules.json` lists:
   - **Removals:** `docs/plans/`, `docs/agent-harness.md`, `.claude/settings.json`, and `scripts/internal/export.js`
     with `rules.json` itself.
   - **Edits:** the CHANGELOG is cut to its header, `## [Unreleased]` and the newest released version. The Skills
     bullet of `AGENTS.md`, and the sentence naming the `reasoning` plugin of eurus-labs/Skills, are removed.
   - **Replacements**, longest first:
     - the values in Decision 2 become placeholders;
     - test-fixture identities become neutral constants, not placeholders, so tests stay fixed: `Eurus Unit` →
       `Test User`, `eurus@example.com` → `test@example.com`, and in `studioSkillsSmoke.js` `eurus-labs/skills` →
       `example-org/skills`. Any assertion that depends on them is updated in the copy by the same rule (for example,
       the initials).
   - **The leak list,** case-insensitive: `eurus`, `Eurus7895`, `56497078`, `hoang`, `musubi`.

   Neither `rules.json` nor `export.js` ships in the copy, so the leak list is not exported.
6. **What is copied.** Only `git ls-files` output (tracked files): no `.git`, `node_modules`, `out`, `.claude/worktrees`
   or local files. Binary files (by extension: png, ico, vsix; and any file with a NUL byte) are copied unchanged and
   are not searched. Today, no tracked binary contains the leak terms; the smoke test checks the copied PNGs with a
   byte search. `--out` must not exist, or must be an empty folder; the export never deletes or overwrites anything.
7. **The leak check is part of the export.** After writing (and after apply, when there is a config), the export
   searches every copied text file, `.internal/` included, for the leak list. It fails with `file:line` for each hit,
   and leaves the folder for inspection. A config value that itself contains a leak term (for example `ORG` set to
   `eurus-labs`) is refused before anything is written.
8. **The public repository changes as little as possible.** It gains only `scripts/internal/`,
   `docs/internal-version.md` (how to export, the keys, re-applying, what is dropped), the smoke test, and its entry in
   `package.json`'s `test` script. `.vscodeignore` excludes `scripts/**`, so the VSIX does not change. No extension
   behaviour changes, so the version is not bumped. One `### Added` line goes under `## [Unreleased]`, or under
   `## [3.16.0]` if plan 24 has merged by then: "A script exports an internal copy with placeholders for project
   links, filled from a config file (`docs/internal-version.md`)".

## Out of scope

- Renaming the extension (`name`, `displayName`, command IDs, setting keys) or replacing icons.
- Publishing or pushing the copy anywhere, or creating its Git repository.
- Merging back changes made inside the copy. The copy is regenerated from the public repository.
- The verify skill's commit-identity policy (GitHub no-reply addresses) inside the copy.

## Acceptance criteria

- [ ] **Shareable copy.** `node scripts/internal/export.js --out <tmp>/plain` (no config) succeeds. Then:
  - `grep -rniI -e eurus -e hoang -e musubi -e 56497078 <tmp>/plain` prints nothing;
  - `docs/plans`, `docs/agent-harness.md`, `.claude/settings.json`, `scripts/internal/export.js` and
    `scripts/internal/rules.json` are absent;
  - the CHANGELOG holds only `[Unreleased]` and `[3.15.0]` (or the newest release at the time);
  - `apply.js --check` there exits non-zero and lists `ORG` and `REPO_URL`.
- [ ] **Configured copy builds.** With the example config filled (`ORG=acme`, `REPO_URL=https://git.acme.test/tools/rm`,
      `SKILLS_REPO=acme/skills`), in the exported folder (with `node_modules` linked or installed):
      `npm run lint`, `npm test`, and `npm run package` pass. The VSIX's `package.json` shows the acme URLs and
      `["acme/skills"]`. Run once by the coder and report the output; the smoke test covers the rest.
- [ ] **Re-apply.** Change `ORG` to `acme2` and run `apply.js` again: every former `acme` property becomes `acme2`, no
      file outside the manifest changes (compare hashes), and `--check` exits 0.
- [ ] **Empty optional keys.** With `SKILLS_REPO` empty, the setting's default is `[]` and the input placeholder is
      `owner/repository`. With `PUBLISHER` empty, it stays `repository-manager`.
- [ ] **Refusals.**
  - `--out` names a non-empty folder → exit non-zero, and nothing in it changes;
  - an unknown config key → exit non-zero;
  - `ORG` = `eurus-labs` → exit non-zero before writing;
  - a leak planted in a tracked fixture (a test-only copy of the repository) → the export fails and names its
    `file:line`.
- [ ] **Smoke test.** `src/test/internalExportSmoke.js` covers every criterion above except "builds" (which takes too
      long). It runs against a temporary clone of the working tree, is listed in `package.json`'s `test` script, and
      is seen failing first: the export script missing.
- [ ] **Public repository unchanged in behaviour.** `npm run lint`, `npm test`, `npm run test:ui` (twice) and
      `npm run package` pass. `unzip -l` of the VSIX lists nothing under `scripts/`.
- [ ] Commit identity check prints one line.

**Unverified:** whether the internal team's own Git host and publisher work with VS Code's links (the URLs are only
text in `package.json`).

## Risks

| Risk | Handling |
| --- | --- |
| A new Eurus reference lands in the public repository later and leaks into the next export | The leak check fails the export with `file:line`; the fix is one more rule in `rules.json` |
| A replacement hits text it should not (for example `eurus` inside a word) | Rules are exact strings, longest first; the leak check plus `npm test` in the configured copy catch breakage |
| Someone edits a templated file in place, and the next apply overwrites it | `docs/internal-version.md` says to edit the template; `apply.js` prints which files it rendered |
| Test fixtures change meaning when renamed | Neutral constants applied to the fixtures and their assertions together; the configured copy's `npm test` must pass |
| The user's private email ends up in the leak list | The leak list holds only terms already public in this repository; no email address is added |
