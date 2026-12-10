# Feature map: Repository Manager

The VS Code extension's feature areas, at the level a user meets them. Each area names the source
paths it owns, so `verify affected` can map a change to the areas it touches.

## Index

`owns:` lists the paths an area is responsible for; `uses:` lists shared code it depends on, so `affected` also
lists the area (marked `via <path>`) when only that shared code changed.

- [changes-and-commit](changes-and-commit.md) — owns: `src/services/commitService.ts`, `src/services/commitMessage.ts`, `src/commitMessageController.ts`, `src/services/discardService.ts`, `src/commands/discardCommands.ts`, `src/services/stashActionService.ts`, `src/services/stashTarget.ts`, `src/services/diffService.ts`, `src/services/localChangesSnapshot.ts`, `src/services/ignoredPaths.ts`, `src/changeDocuments.ts`, `src/liveChanges.ts`, `src/handlers/**`, `resources/webview.js`, `resources/sidebar.js`, `resources/dashboardCommitDialog.js`, `resources/dashboardWorkingTree.js` — uses: `src/gitOperations.ts`, `src/prManager.ts`, `src/openTimings.ts`, `src/services/gitCommandService.ts`, `src/services/branchService.ts`, `src/services/branchColors.ts`, `src/services/historyService.ts`, `src/services/historyActionService.ts`, `src/services/historyRewriteService.ts`, `src/services/conflict*.ts`, `src/services/naturalUndo.ts`, `src/services/usageLog.ts` — Side Bar Changes, the dashboard diff, the commit dialog, Write with Copilot, Discard and Stash.
- [history-and-branches](history-and-branches.md) — owns: `src/services/historyService.ts`, `src/services/historyActionService.ts`, `src/services/historyRewriteService.ts`, `src/services/branchService.ts`, `src/services/referenceService.ts`, `src/services/conflict*.ts`, `src/services/naturalUndo.ts`, `src/services/releaseRange.ts`, `src/services/changeSummary*.ts`, `src/services/changeContextService.ts`, `src/commands/createBranchCommand.ts`, `src/prManager.ts`, `src/handlers/**`, `resources/historyGraph.js`, `resources/webview.js`, `resources/dashboardHistory.js`, `src/services/branchColors.ts`, `src/services/containingBranches.ts`, `src/services/untrackedGuard.ts` — uses: `src/gitOperations.ts`, `src/openTimings.ts`, `src/repositoryManagerPanel.ts`, `src/repositoryTreeProvider.ts`, `src/changeDocuments.ts`, `src/services/commitService.ts`, `src/services/diffService.ts`, `src/services/discardService.ts`, `src/services/gitCommandService.ts`, `src/services/localChangesSnapshot.ts`, `src/services/stashActionService.ts`, `src/services/stashTarget.ts`, `src/services/extensionModels.ts`, `src/services/usageLog.ts` — the history graph, commit detail and comparison, branches and tags, history actions with conflict prediction, undo, change summaries.
- [linked-repositories](linked-repositories.md) — owns: `src/services/submoduleService.ts`, `src/services/worktreeService.ts`, `src/services/gitCommandService.ts`, `src/services/index.ts`, `src/gitOperations.ts`, `src/commands/submoduleCommands.ts`, `src/commands/index.ts`, `src/repositoryTreeProvider.ts` — uses: `src/prManager.ts`, `src/repositoryManagerPanel.ts`, `src/commands/createBranchCommand.ts`, `src/services/branchService.ts`, `src/services/commitService.ts`, `src/services/containingBranches.ts`, `src/services/diffService.ts`, `src/services/discardService.ts`, `src/services/history*Service.ts`, `src/services/referenceService.ts`, `src/services/stash*.ts`, `src/services/usageLog.ts` — linked repositories (submodules) and linked worktrees: the repository list, Align, fetch, pull and push.
- [dashboard-shell](dashboard-shell.md) — owns: `src/extension.ts`, `src/repositoryManagerPanel.ts`, `src/repositoryManagerLauncher.ts`, `src/webview/**`, `src/types.ts`, `src/openTimings.ts`, `resources/webview.css`, `resources/dashboardFormat.js`, `resources/tab-icons/**`, `resources/*icon*`, `package.json`, `.vscodeignore` — uses: `src/commands/**`, `src/handlers/**`, `src/review*.ts`, `src/studio/**`, `src/agent/agentTasksMove.ts`, `src/commitMessageController.ts`, `src/copilotSettings.ts`, `src/modelPreferences.ts`, `src/liveChanges.ts`, `src/changeDocuments.ts`, `src/gitOperations.ts`, `src/prManager.ts`, `src/repositoryTreeProvider.ts`, `src/services/**` — activation, commands, the dashboard tab and the Side Bar mirror, packaging.
- [review](review.md) — owns: `src/review*.ts`, `src/services/review*.ts`, `src/services/securityReview*.ts`, `src/services/aiDirectedText.ts`, `src/services/modelJson.ts`, `src/commands/reviewCommands.ts`, `src/copilotSettings.ts`, `src/modelPreferences.ts`, `src/services/extensionModels.ts`, `resources/review.js`, `resources/review-skills/**` — uses: `src/services/diffService.ts`, `src/services/gitCommandService.ts`, `src/services/localChangesSnapshot.ts`, `src/services/releaseRange.ts`, `src/services/stashTarget.ts`, `src/services/usageLog.ts` — the security and compliance review: snapshot, skills, findings, triage, Fix with Copilot, history.
- [agent](agent.md) — owns: `src/agent/**`, `resources/agent-icon.svg` — uses: `src/services/aiDirectedText.ts`, `src/services/modelJson.ts`, `src/studio/agentMigration.ts` — the agent harness under code steps: router, tools, script approvals; earlier tasks moved to Studio chats.
- [studio](studio.md) — owns: `src/studio/**`, `resources/studioEditor.js`, `resources/studioEditor.css`, `resources/studioChat.js`, `resources/studioChat.css`, `resources/studio/**` — uses: `src/agent/**`, `src/modelPreferences.ts`, `src/services/extensionModels.ts`, `src/services/modelJson.ts` — Agent Studio: workflow files, the engine and its gates, Run Workflow…, the Workflow Editor, the Studio Chat.
- [internal-export](internal-export.md) — owns: `scripts/internal/**` — the export of an internal copy of the repository with placeholders, and the script that fills them.
- [usage](usage.md) — owns: `src/services/usageLog.ts` — the usage log and Show Usage Report.

Docs (`docs/**`, `README.md`, `CHANGELOG.md`, `AGENTS.md`) and tests (`src/test/**`) belong to no
area: `affected` lists them as `unmapped:`. A change to them needs the checks, not a feature flow.

## Baseline preconditions

- `npm ci` has run and still matches `package-lock.json` (`doctor` checks); Node 22 (CI) or 20+.
- `$V doctor` passes. It compiles whenever the working tree differs from the last build.
- For the `ui` check and every UI flow: Chromium (set `PLAYWRIGHT_CHROMIUM_PATH` if Playwright
  does not find it; `doctor` also looks in `/opt/pw-browsers/chromium-<n>/chrome-linux*/chrome`, where cloud sessions keep it).
- Tests make their own Git repositories in the system temporary folder; they need `git` and do not
  touch the working tree, except `ui-snapshots/` (ignored by Git) and `.verify/`.

## Full sweep order

1. `$V check` (every check).
2. dashboard-shell, linked-repositories, history-and-branches, changes-and-commit (the UI test
   `src/test/uiSnapshots.js` drives them in this order).
3. review, agent, studio (also `$V explore studio`), usage, internal-export.

## Entry contract

Every feature file has exactly these sections, in this order: one-sentence summary, `## Sub-features`,
`## How to get to it (user POV)`, `## Driving it`, `## Expected behavior`, `## Suspected bugs`,
`## Open questions`, `## Gotchas`. Only `[confirmed: …]` entries are pass criteria; `[observed]`
entries describe what the code does without a stronger source.
