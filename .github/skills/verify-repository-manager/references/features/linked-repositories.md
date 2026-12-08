# Linked repositories

The parent repository and its linked repositories (submodules): the list, the recorded commits, and
Align, fetch, pull and push across them.

## Sub-features
- repository-list: parent and linked repositories, branch, drift and recorded markers, change badges.
- align: check out the commits the parent records (Sync/Align), from the dashboard or the Command Palette.
- worktrees: each linked worktree of the workspace's repository (inside or outside the workspace folder) is a row after the submodules, with a "worktree" tag, its branch and changes.
- remote: fetch (and background fetch), pull, push.

## How to get to it (user POV)
- Side Bar → Repositories; the Align icon in its title; dashboard Fetch / Pull / Push.
- Command Palette → Repository Manager: Align Linked Repositories with Recorded Commits.

## Driving it
- Node: `syncRecordedHandlerSmoke.js`, `pullChangesSmoke.js`, `backgroundFetchSmoke.js`, `autoFetchPanelSmoke.js`,
  `repositoryListSmoke.js`, `worktreeSmoke.js`, `worktreePanelSmoke.js`, `liveChangesSmoke.js` — `$V capture <label> -- node src/test/<name>`.
- Chromium: `src/test/uiSnapshots.js` (Side Bar, repository buttons); screenshots `ui-snapshots/01*`, `25-worktrees-dashboard.png`, `25-worktrees-sidebar.png`.

## Expected behavior
- Dismissing the Sync modal leaves the repository untouched; if the parent records a different commit meanwhile, nothing is reset. [confirmed: test src/test/syncRecordedHandlerSmoke.js]
- Sync checks out an already-fetched recorded commit without network access and reloads the moved repositories' history. [confirmed: test src/test/syncRecordedHandlerSmoke.js]
- Each Align run is recorded once in the usage log, from the dashboard or the Command Palette. [confirmed: test src/test/commitHandlerSmoke.js]
- A linked worktree, inside or outside the workspace, is listed with its branch, change counts and a "worktree" tag, and offers no Align, Reset to recorded or alignment badge; prunable and missing worktrees are not listed. [confirmed: user, 2026-12-08, plan 24] [confirmed: test src/test/worktreeSmoke.js]
- The workspace's repository does not list a worktree folder inside it as an untracked change, and Commit All records no gitlink for it. [confirmed: test src/test/worktreeSmoke.js]
- Repository paths outside the workspace are accepted only for a listed worktree, by exact real path; a removed worktree's path is refused again at the next listing. [confirmed: test src/test/worktreeSmoke.js]
- Live refresh follows edits in an outside worktree (own watchers) and the worktree's index and HEAD. [confirmed: test src/test/liveChangesSmoke.js, src/test/worktreePanelSmoke.js] [observed: watchers outside the workspace were not run in VS Code]

## Suspected bugs
- None found.

## Open questions
- None.

## Gotchas
- Worktree tests use a real `git worktree add` (one inside the workspace, one beside it); a worktree whose folder was deleted without `git worktree prune` is prunable and skipped.
- Tests build parent and linked repositories with `git submodule add` from local paths; they need `protocol.file.allow=always`, which the tests set themselves.
