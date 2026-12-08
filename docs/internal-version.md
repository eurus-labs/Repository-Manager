# Internal version

A script exports a copy of this repository in which every reference to the project's owner, its people and other
outside information is a placeholder. A second script fills the placeholders from a config file. The public
repository stays as it is; the export runs again for each release. The copy carries no Git history.

## Export

Run in the public repository, with a folder that does not exist or is empty (the export never deletes or
overwrites, and the folder must be outside the repository):

```
node scripts/internal/export.js --out ../internal-copy                       # placeholders kept: can be shared
node scripts/internal/export.js --out ../internal-copy --config my.json      # placeholders filled
```

The export copies only tracked files (no `.git`, `node_modules`, `out` or local files), drops what the rules name,
replaces outside references with placeholders, and then searches every copied text file and path for a list of
terms that must not appear. A hit fails the export with `file:line` and leaves the folder for inspection. A config
value that holds a listed term is refused before anything is written. The rules and the list are in
`scripts/internal/rules.json`, which stays in the public repository.

### What the copy leaves out

- `docs/plans/` and `docs/agent-harness.md`;
- `.claude/settings.json`, and the line of `AGENTS.md` that names the shared skills;
- the changelog's older versions: it keeps `[Unreleased]` and the newest release;
- the export script and its rules.

Text elsewhere may still name a dropped document (for example a comment that cites a plan); the link is dead in
the copy.

## Config

`internal.config.json` at the copy's root is a JSON object of strings. `internal.config.example.json` shows every key.

| Key | Replaces | Required |
| --- | --- | --- |
| `ORG` | the project's owner as a GitHub owner, wherever one stands alone | yes |
| `REPO_URL` | the repository's URL: `repository`, `homepage`, the README's download link; `bugs.url` is `REPO_URL` + `/issues` | yes |
| `SKILLS_REPO` | the skill repository: the default of `repositoryManager.studio.skillSources`, the input placeholder, the docs | no: empty makes the default `[]` and the placeholder `owner/repository` |
| `PUBLISHER` | `publisher` in `package.json` | no: empty keeps `repository-manager` |

An unknown key, a value that is not a string, or a value with spaces, quotes, backslashes or line breaks is an
error. A missing required key leaves its placeholder and is reported. No key ever holds a listed term.

## Apply, and apply again

```
node scripts/internal/apply.js [--config <file>]    # default: internal.config.json
node scripts/internal/apply.js --check              # renders nothing; exits non-zero and lists unfilled keys
```

Placeholders are written `{{KEY}}`. The export saves the placeholder version of every file that contains one under
`.internal/template/<same path>` and lists them in `.internal/manifest.json`. `apply.js` renders each template into
its real path, so a changed config updates every property, with no search for old values, and it touches no file
outside the manifest.

**Edit a templated file in `.internal/template/`, not in place:** the next apply overwrites the real file from the
template. Files without placeholders are ordinary files.

The copy has no history of its own. `npm test` runs an integration check inside a repository, so initialise one in the
copy and commit before running it. `npm run package` there uses `vsce package --no-rewrite-relative-links`, because
`vsce` rewrites the README's relative links only for GitHub and GitLab hosts and otherwise refuses to package.

`.internal/` and `internal.config*.json` stay out of the VSIX (`.vscodeignore`), as does `scripts/`.

## Not covered

The extension's name, display name, command IDs, setting keys and icons are not renamed. Changes made inside the
copy are not merged back: regenerate the copy from the public repository.
