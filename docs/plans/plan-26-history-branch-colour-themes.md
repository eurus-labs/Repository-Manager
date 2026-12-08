# Plan 26 — Distinct branch colours and colour themes

Status: implemented
Date: 2026-12-08
Branch: `feat/history-branch-colour-themes`
Baseline: `main` at `7cb75e7bd65dff32a5276485bdb0b07161bb9e10` (3.15.0)
Target: `resources/historyGraph.js`, `resources/webview.js`, `resources/webview.css`, new `src/services/branchColors.ts`,
the history handler that sends commits to the dashboard, `src/repositoryManagerPanel.ts`, `package.json` (settings),
tests, `docs/dashboard-backend.md`, the verify skill's `history-and-branches.md`, `CHANGELOG.md`

## Goal

The user asked on 2026-12-08: "Mở rộng bộ màu cho branch, tạo thêm theme, không được để 2 branch cùng màu" (more
branch colours, more themes, never two branches with the same colour).

**How it works on the baseline:**

- `toneForName` (`resources/historyGraph.js:48`) hashes a branch name into 7 tones, 1 to 7. Tone 0 is reserved for a
  detached HEAD.
- Two branches collide often: about 39% with 3 branches, 85% with 5.
- The tones are fixed hex values in `webview.css:1666-1673` (`graph-lane-0..7`), the same in light and dark themes.
- `webview.js` caps every tone with `% 8` (lines 1830, 2298, 2441).

**The user decided:**

1. Each branch is given a colour and keeps it. A new branch takes a colour no other branch has. When there are more
   branches than colours, a colour is reused from the branch with the least recent commit.
2. Themes: Default extended to 16 colours, Pastel, and Vivid / High contrast. Each has a light and a dark variant.
3. Users may define their own palette in a setting.

The plan 22 rule stays: a branch keeps its own colour, and shared history uses main, then master, then alphabetical
order.

**Minimum value:** with no more branches than colours, no two branches of a repository share a colour in the graph,
labels or "Contained in" chips. A branch's colour does not change on refresh, reload, paging, or when other branches
are created or deleted. The colour theme is chosen in settings and applies live.

## Decisions

1. **The host assigns tones, from the full branch list.**
   - A pure function `assignBranchTones({ names, previous, size, lastCommit, priority })` lives in new
     `src/services/branchColors.ts`.
   - It runs whenever the dashboard loads history for a repository. `names` come from
     `git for-each-ref refs/heads refs/remotes`, with `origin/x` folded into `x` as `branchNameOfRef` does today.
     `<remote>/HEAD` and tags are skipped.
   - `lastCommit` is each branch's newest committer date (`%(committerdate:unix)`; a local and remote pair takes the
     newer one).
   - Branches not on the loaded page are included, so uniqueness covers the whole repository, not one page.
2. **The algorithm:**
   1. Start from `previous` (the stored map). Drop names that no longer exist, which frees their tones. Drop tones
      above `size`.
   2. Assign each unassigned name in priority order:
      - the checked-out branch first;
      - then `main` and `master`;
      - then the others by `lastCommit`, newest first, with ties by name.
   3. Each name takes its old hash tone (`toneForName` widened to `size`) if that tone is free. Otherwise it takes the
      next free tone, counting up from the hash tone and wrapping around. A branch therefore keeps the colour it has
      today whenever no colliding branch claimed it first.
   4. **No tone is free** (more branches than colours): the name takes the tone whose current holders have the oldest
      newest `lastCommit`, with ties going to the lowest tone. Only in this case do two branches share a colour.
   5. Tones run from 1 to `size`; tone 0 stays reserved for a detached HEAD's line.
   6. The function is deterministic: the same input gives the same map.
3. **Persistence.**
   - The map is stored in `workspaceState` as `repositoryManager.branchColors`: `{ [repository real path]: { size,
     tones: { [name]: tone } } }`.
   - It is written only when it changes, and survives reloads.
   - Deleting a branch frees its tone at the next assignment. Renaming is a delete plus a create.
4. **The webview reads the map and does not compute it.**
   - The history payload carries `branchTones` (the map) and `toneCount`.
   - `toneForName(name)` becomes `toneFor(name)`: the map entry if present, otherwise the widened hash. The fallback
     covers author avatars, which need no uniqueness, and names the host does not know yet.
   - Every `% 8` in `webview.js` is removed; tones go up to `toneCount`.
   - The plan 22 lane rules (`laneNameOf`, `sharedName`, switching at labels) keep working, on the new tones.
5. **Themes.**
   - New setting `repositoryManager.history.colorTheme`: `default` | `pastel` | `vivid` | `custom`, default `default`.
   - Each built-in theme has 16 tones plus tone 0. Each has a light variant (`body.vscode-light`) and a dark variant
     (`body.vscode-dark`), defined as `--graph-tone-0..16` custom properties in `webview.css`.
   - `graph-lane-N` reads `var(--graph-tone-N)` for N from 0 to 32.
   - **Default:** tones 1 to 7 keep today's dark colours (`accent`, `#a48bf0`, `info`, `error`, `#d48fd5`, `#6fc2e8`,
     `#a9c36b`, in that order), so existing users see their branches unchanged where there was no collision. Tones 8
     to 16 are new, in the same style.
   - **VS Code high-contrast themes** (`body.vscode-high-contrast`, `.vscode-high-contrast-light`) use the Vivid
     colours whichever built-in theme is chosen.
6. **Colour quality, checked by a test.**
   - Every tone of every built-in theme variant has a contrast of at least 3:1 (WCAG 1.4.11, non-text) against its
     background: dark `#1f1f1f`, light `#ffffff`, high-contrast `#000000` and `#ffffff`.
   - Within one variant, every pair of tones is at least ΔE2000 10 apart for Default and Vivid, and at least 7 apart
     for Pastel.
   - Tone 0 is exempt from the pair check but not from the contrast check.
7. **Custom palette.**
   - New setting `repositoryManager.history.customColors`: an array of `#rrggbb` strings, 2 to 32 entries, used only
     when `colorTheme` is `custom`. The same list is used in light and dark themes.
   - The host validates it. Invalid entries are dropped with one warning (`vscode.window.showWarningMessage`, which
     names them). Fewer than 2 valid entries falls back to Default with a warning.
   - The webview checks each colour's contrast against the computed editor background. Colours below 3:1 are listed
     in one warning sent to the host, but they are still used.
   - Custom colours are applied with `document.documentElement.style.setProperty('--graph-tone-N', …)`: CSSOM is
     allowed under the current CSP, which has no inline styles.
   - `size` is the number of valid entries.
8. **Live changes.** Changing either setting re-sends the palette and, when `size` changes, the reassigned map. The
   graph re-renders without a reload. With the same `size`, the assignment does not change; only the colours do.
9. **Version.** This is a user-visible feature: an `### Added` (themes and custom colours) and a `### Changed`
   (distinct colours) entry. They go under the next minor version: `3.16.0` if it is unreleased when this merges,
   otherwise the minor after it.

## Out of scope

- Colouring the Side Bar's branch list.
- Line patterns (dashed, dotted): the user chose colour reuse instead.
- Uniqueness across different repositories. Each repository has its own map.

## Acceptance criteria

- [ ] **Distinct.** `branchColorsSmoke.js` unit-tests `assignBranchTones`:
  - 16 names with `size` 16 get 16 different tones;
  - two names that collide under the baseline hash get different tones;
  - **failing first**: with the baseline `toneForName`, those two names give the same `graph-lane` class in a dashboard
    render test.
- [ ] **Stable.**
  - The same input twice gives the same map.
  - Adding a branch changes no existing tone.
  - Deleting one frees its tone, and the next new branch can take it.
  - A new service instance over the stored `workspaceState` gives the same map.
  - The checked-out branch and `main` keep their hash tone when it is free.
- [ ] **Exhausted.** With 17 names and `size` 16, the 17th takes the tone of the branch with the oldest `lastCommit`.
      Every other pair is distinct.
- [ ] **Size change.** Going from 16 to 5 (custom): every tone is ≤ 5, and holders of tones 1 to 5 keep theirs. With the
      same size and another theme, the map is unchanged.
- [ ] **Whole repository.** A real repository with 12 branches, only 3 on the first loaded page: the assignment covers
      all 12, and loading the next page changes no tone.
- [ ] **Palette quality.** A smoke test parses `webview.css` and checks Decision 6 for every built-in variant. It also
      checks that no `% 8` and no hard-coded lane hex remains in `webview.js`.
- [ ] **Custom.** Invalid entries give one warning naming them. One valid entry falls back to Default. 32 entries render
      `graph-lane-32`. A low-contrast colour is reported and still used.
- [ ] **Live.** Changing `colorTheme` re-renders the open graph with the new colours (dashboard test with a fake
      configuration event).
- [ ] **UI.** Snapshots of the history graph with about 10 branches in Default, Pastel and Vivid, in light and dark,
      plus one custom palette. The snapshot test asserts that no two branch labels on screen share a `graph-lane`
      class. No overflow at 720 px.
- [ ] Plan 22 graph tests still pass (lane colours switch at labels, shared history main > master > alphabetical).
- [ ] `npm run lint`, `npm test`, `npm run test:ui` (twice) and `npm run package` pass. New `src/test/*Smoke.js` files
      are in `package.json`'s `test` script.
- [ ] Commit identity check prints one line.

**Unverified until run in VS Code:** the colours under real VS Code themes other than the four reference backgrounds,
and the warning messages' wording in the UI.

## Risks

| Risk | Handling |
| --- | --- |
| Existing users see branches change colour | Default's tones 1 to 7 keep today's colours, and each branch first tries its old hash tone; only the colliding branch of a pair moves |
| `for-each-ref` over many remote branches slows the history load | One process per load, no per-branch calls; measure with 500 branches in the Node test and record the time |
| 16 pastel colours that pass 3:1 on white are hard to tell apart | The ΔE threshold for Pastel is 7, below the others; its light variant may be deeper than "pastel"; the test makes any failure explicit |
| The webview falls back to the hash before the map arrives and colours flicker | The map travels in the same payload as the commits it colours |
| Two repositories open in one window share a stored map | The map is keyed by the repository's real path |
