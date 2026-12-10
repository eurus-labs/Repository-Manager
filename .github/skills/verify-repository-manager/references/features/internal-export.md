# Internal export

A script exports a copy of the repository whose outside references are placeholders; a second script fills them from a config file (`docs/internal-version.md`).

## Sub-features
- export: `node scripts/internal/export.js --out <empty folder outside the repository> [--config <file>]` copies tracked files, drops what `scripts/internal/rules.json` names, replaces outside references with `{{KEY}}` placeholders, then scans every copied file and path for the leak terms.
- apply: `node scripts/internal/apply.js [--config <file>]` renders the saved templates in `.internal/template/` into their real paths; `--check` lists unfilled keys.
- config: `internal.config.json` keys `ORG`, `REPO_URL` (required), `SKILLS_REPO`, `PUBLISHER` (optional).

## How to get to it (user POV)
- A maintainer, in a terminal at the public repository: `node scripts/internal/export.js --out ../internal-copy`; then, in the copy, `node scripts/internal/apply.js`. Not reachable from VS Code.

## Driving it
- Node: `$V capture internal-export -- node src/test/internalExportSmoke.js` (works on a temporary clone of the working tree and exports into temporary folders; about 2 s; prints `internal export smoke passed`).
- By hand: export into a new folder under the system temporary folder, never next to the repository, then `node scripts/internal/apply.js --check` inside it.

## Expected behavior
- The export never deletes or overwrites: the output folder must not exist or be empty, and must be outside the repository. [confirmed: spec docs/internal-version.md]
- The copy holds only tracked files: no `.git`, `node_modules` or `out`. [confirmed: test src/test/internalExportSmoke.js]
- The copy leaves out `docs/plans/`, `docs/agent-harness.md`, `.claude/settings.json`, the AGENTS.md line that names the shared skills, and the export script and its rules. [confirmed: spec docs/internal-version.md]
- The changelog in the copy keeps `[Unreleased]` and the newest release only. [confirmed: test src/test/internalExportSmoke.js]
- A leak term found in a copied file or path fails the export with `file:line` and leaves the folder for inspection; a config value that holds a listed term is refused before anything is written. [confirmed: spec docs/internal-version.md]
- `apply.js --check` exits non-zero and names every unfilled key while placeholders are open. [confirmed: test src/test/internalExportSmoke.js]
- Applying a changed config updates every templated file from `.internal/template/` and touches no file outside the manifest. [confirmed: test src/test/internalExportSmoke.js]
- An unknown config key, a non-string value, or a value with spaces, quotes, backslashes or line breaks is an error. [confirmed: spec docs/internal-version.md]

## Suspected bugs
- None found.

## Open questions
- None.

## Gotchas
- Edit a templated file in `.internal/template/`, not in place: the next apply overwrites the real file.
- Inside an exported copy the smoke test prints `skipped: this is an exported copy`; that is a skip, not a pass of the export.
- It changes no extension behavior, so no UI test covers it.
