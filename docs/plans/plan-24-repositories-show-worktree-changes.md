# Plan 24 — Show the changes of linked worktrees

Status: implemented
Date: 2026-12-08
Branch: `fix/repositories-show-worktree-changes`
Baseline: `main` at `7cb75e7bd65dff32a5276485bdb0b07161bb9e10` (3.15.0)
Target: new `src/services/worktreeService.ts`, `src/services/submoduleService.ts`, `src/services/gitCommandService.ts`,
`src/gitOperations.ts`, `src/repositoryManagerPanel.ts`, `src/changeDocuments.ts`, `src/types.ts`, `resources/webview.js`,
`resources/sidebar.js`, `resources/webview.css`, tests, `docs/dashboard-backend.md`, the verify skill's feature map,
`CHANGELOG.md`, `package.json`

## Goal

The user reported on 2026-12-08: "không hiện changes vì tạo working tree" (changes do not show because a worktree was
created). Coding agents (Copilot, Claude Code) put their edits in a linked worktree (`git worktree add`), and the
dashboard only lists the workspace's repository and its submodules. The user confirmed both cases:

1. **A worktree outside the workspace** (for example `../repo.worktrees/x`): the agent's edits never show anywhere.
2. **A worktree inside the repository** (for example `.claude/worktrees/x`): the parent lists the whole folder as one
   untracked change, `.claude/worktrees/x/`, and the edits in it do not show.

Observed on the baseline (scratch repository, `out/` compiled from `7cb75e7`): `getParentRepoInfo` and
`getWorkingTreeChanges('.')` for the parent return `a.txt` (modified), `b.txt` (new) and `.claude/worktrees/x/`
(untracked folder); the worktree's own edit appears nowhere. With the workspace opened directly at a worktree, its
changes are read correctly, so that case is not part of this plan.

**Minimum value:** every linked worktree of the workspace's repository appears in the repository list (dashboard and
Side Bar) with its branch and its own changes, which can be opened as diffs; the parent no longer lists a worktree
inside it as an untracked change.

## Decisions

1. **A read service, `WorktreeService`.** `docs/dashboard-backend.md` already reserves this slot. It runs
   `git worktree list --porcelain -z` in the workspace root and returns the linked worktrees: absolute path, branch
   (or detached), and whether Git marks it `prunable`. It skips the workspace's own worktree (compare real paths),
   bare entries, and prunable or missing folders. Only the workspace repository's worktrees are listed. Worktrees of
   submodules are out of scope.
2. **Listed as repositories after the submodules.** `_listRepositories` becomes: parent, submodules, then worktrees,
   each read with the same `readState` as a submodule (status, change counts, branch, ahead and behind), at most 4 at a
   time. `SubmoduleInfo` gets `worktree?: true`. `path` is the worktree's path relative to the workspace root,
   `../repo.worktrees/x` or `.claude/worktrees/x`, so every place that keys on `path` keeps working. `name` is the
   folder name. Submodule-only fields (`recordedCommit`, `atRecordedCommit`, `url`) stay empty, and submodule actions
   (Align, Update or Init submodule) are not offered on a worktree row.
3. **The path boundary admits listed worktrees only.** `GitCommandService.resolveRepositoryPath` still refuses paths
   that leave the workspace, except a path whose resolved real path equals one of the linked worktrees from the most
   recent listing. `GitOperations` passes that set in after each listing. An unlisted `../anything` is still refused.
   `resolveFilePath` and the other boundary checks stay unchanged inside a worktree.
4. **The parent hides worktrees inside it.** `readState` for the parent and the parent's `getWorkingTreeChanges` add
   `:(exclude)<relative path>` for each linked worktree under the workspace root. The parent's counts, its change list,
   Commit All and Discard All no longer see `.claude/worktrees/x/`. The worktree's own row shows its edits.
5. **Diffs open for outside worktrees.** `ChangeDocumentProvider` (`isInWorkspace`) and the open-diff handlers also
   accept a root that is a listed worktree. The same allow-list as Decision 3 applies, not "any path".
6. **Live changes.** Edits in a worktree inside the workspace already reach the `**/*` watcher. For each outside
   worktree, the panel adds a `createFileSystemWatcher(new RelativePattern(Uri.file(worktree), '**/*'))`. It also
   watches the worktree's Git directory (`.git/worktrees/<name>/`, which holds its index and HEAD). Both feed the
   existing `LiveChanges`. These watchers are recreated when the worktree set changes and disposed with the panel.
   `.git/worktrees/` under the parent already passes `affectsStatus`, so a new or removed worktree refreshes the list.
7. **Row look.** A worktree row shows the folder name, its branch, and a small "worktree" tag with the path as its
   tooltip. It uses the existing row component and `webview.css` tokens, with no new colours. The Side Bar mirror shows
   the same tag. The history graph for a worktree row is the shared repository history with that worktree's HEAD, as
   for any repository.
8. **Version.** New rows in the repository list are a user-visible change, so the version is **3.16.0**. There is one
   `### Fixed` entry: "Changes made in a Git worktree, such as one created by a coding agent, now show in the
   repository list".

## Out of scope

- Creating, removing or pruning worktrees from the dashboard.
- Worktrees of submodules, and worktrees of a repository that is not the workspace's.
- Merging a worktree's branch back. The existing branch actions cover that.

## Acceptance criteria

Each criterion is checked with a real `git worktree add` in a temporary repository (Node suite), not a mock of Git.

- [ ] **Outside worktree listed.** A repository with `git worktree add ../wt -b wto` and an edit there:
      `_listRepositories` (through `GitOperations`) returns a row `{ worktree: true, path: '../wt', currentBranch:
      'wto', hasChanges: true }`, and `getWorkingTreeChanges('../wt')` returns the edit. **Failing first** on the
      baseline: no row, and `resolveRepositoryPath('../wt')` throws.
- [ ] **Inside worktree.** With `.claude/worktrees/x` added and edited, the parent's change list and counts do not
      contain `.claude/worktrees/x/`. The worktree has its own row with its edit. **Failing first:** the parent lists
      the folder.
- [ ] **Boundary held.** `resolveRepositoryPath('../other')`, for a folder that is not a listed worktree, and
      `resolveRepositoryPath('../wt/../other')` still throw. A worktree removed with `git worktree remove` leaves the
      list after the next refresh, and its path is refused again.
- [ ] **Prunable or missing.** A worktree whose folder was deleted without `git worktree prune` is not listed and
      does not make the listing fail.
- [ ] **Commit and discard.** Commit All in the parent with a nested worktree present does not stage
      `.claude/worktrees/x` (no gitlink in the commit). Discard of one file in an outside worktree restores it there
      and leaves the parent untouched.
- [ ] **Diff document.** `ChangeDocumentProvider` returns the committed content for a root that is a listed outside
      worktree. It returns `''` for an unlisted outside root.
- [ ] **Live refresh.** A `LiveChanges` test with a fake clock: an event under the outside worktree path, and one under
      `.git/worktrees/<name>/index`, each cause one refresh.
- [ ] **UI.** A new Playwright snapshot of the dashboard and the Side Bar with a parent, one submodule and two
      worktrees (one inside, one outside). The worktree tag is visible. Submodule actions are absent on worktree rows.
      There is no overflow at 720 px.
- [ ] `npm run lint`, `npm test`, `npm run test:ui` (twice) and `npm run package` pass. Any new `src/test/*Smoke.js`
      is in `package.json`'s `test` script.
- [ ] Commit identity check prints one line.

**Unverified until run in VS Code:** whether watchers on folders outside the workspace fire on this platform, and
the look of the rows with a real agent's worktree (Copilot or Claude Code).

## Risks

| Risk | Handling |
| --- | --- |
| Widening the path boundary lets a crafted webview message reach any folder | Exact match against the last `git worktree list`, compared by real path. The Boundary criterion tests `..` tricks and removed worktrees |
| Many agent worktrees make the list slow (one `git status` each) | Same 4-at-a-time pool as submodules. Prunable entries skipped. Measure the listing time with 10 worktrees in the Node test and record it |
| A worktree on the same branch name as the parent confuses the history graph | The graph is shared history with that worktree's HEAD; no new colour rules. Checked in the UI snapshot |
| Commit All in the parent stages a nested worktree as an embedded repository | Decision 4 excludes it from the parent's status. Covered by the Commit and discard criterion |
| Watchers outside the workspace are not supported everywhere (remote, web) | Without events, the list still refreshes after actions and on a manual refresh. Stated as unverified |
