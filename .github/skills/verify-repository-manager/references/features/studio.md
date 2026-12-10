# Studio

Agent Studio: workflows defined in JSON files, run by an engine that asks a person before any step
with an effect, edited as a diagram in the Workflow Editor, and drafted from a goal in the Studio Chat.

## Sub-features
- workflow-file: the `repository-manager/workflow@1` format and its validation.
- engine: dependency order, `when`, `forEach`, gates, runs kept and resumed.
- steps: prompt, file.write, gate, code (reviewed after it runs).
- skills: SKILL.md folders from GitHub sources, pinned to a commit, cached, trusted once per source.
- commands: Run Workflow… (library, folder, samples, or a given file), Show Workflow Runs.
- editor: the Workflow Editor for `*.workflow.json`.
- chat: the Studio Chat view (Secondary Side Bar **Studio** → Chat, on the right): goal → plan card (criteria, steps, per-step model) → proposed changes as a diff → Run, Save as workflow, Open in diagram.

## How to get to it (user POV)
- Command Palette → Repository Manager: Run Workflow… → pick a workflow → inputs → consent → gates.
- Open any `*.workflow.json` → Workflow Editor; **Open as JSON** for the text.
- Secondary Side Bar (right) **Studio** → **Chat**: type a goal; **New Studio Chat** and **Studio Chat History** are on the view's title bar.

## Driving it
- Walk: `node $V explore studio [--seed S] [--steps N] [--include-observed]` (see `## States`); until this file is on `origin/main` the base comparison lists every command as new, so read them and add `--trust`.
- Node: `studioEngineSmoke.js` (the release-notes sample with a scripted model, and synthetic steps for loops, fan-in and conditions), `studioCommandsSmoke.js`
  (the commands with a scripted vscode), `workflowEditSmoke.js`, `studioChatSmoke.js` (planner, conversation rules, per-step
  models, and the chat host with a scripted `vscode.lm`), `studioSkillsSmoke.js` (a scripted GitHub), `studioCodeStepSmoke.js`
  (a real Git repository and check, scripted tool calls), `agentMigrationSmoke.js` (agent tasks to Studio chats), `studioSharingSmoke.js` (Export and Import's requirements and checks), `studioFetchSmoke.js` (Import from a URL against a local server), `studioRecoverySmoke.js` (a code step cut short by a closed window), `studioRunsSmoke.js` (what the Runs view measures and shows), `studioRunsLiveSmoke.js` (the Runs view following a run: redraw rate, hidden, disposal, Stop), `studioEditorLiveSmoke.js` (the diagram following a run: states, earlier version, Stop, disposal) — `$V capture <label> -- node src/test/<name>`.
- Chromium: `src/test/studioEditorUi.js` (real page and provider, fake text document); screenshots `ui-snapshots/30*`–`32*` and `33*`–`34*` (a run live in the diagram, dark and light).
  `src/test/studioChatUi.js` (real chat page and provider, scripted `vscode.lm`); screenshots `ui-snapshots/40*`–`47*` (46 and 47: a run in progress) and `55-studio-chat-run-streaming` (the model's text as it arrives, with tokens).
  `src/test/studioRunsUi.js` (the Runs view, real provider and RunStore); screenshots `ui-snapshots/50*`–`53*` (53: a running run with Stop; `53-studio-run-failed-actions` and `53-studio-run-skip-refused`: Retry and Skip). The chat's failed card is `54-studio-chat-run-failed-actions` and `54-studio-chat-run-skip-refused`. Runs 50 and 52 show real start times, so they differ between runs.

## Expected behavior
- Workflows are user-defined, declarative and shared as one JSON file; the visual editor writes that file. [confirmed: user, 2026-11-07]
- The engine asks before any step that writes, runs a command or sends, showing exactly what will happen; a workflow, an imported workflow or the AI cannot remove that gate. [confirmed: spec docs/agent-studio.md]
- Nothing is written before approval; a rejection stops the run. [confirmed: test src/test/studioEngineSmoke.js]
- `file.write` refuses paths outside the workspace, by text or through a symbolic link. [confirmed: test src/test/studioEngineSmoke.js]
- `${…}` references and conditions are parsed, never evaluated as JavaScript, and cannot read the prototype. [confirmed: test src/test/studioEngineSmoke.js]
- A waiting run resumes after a restart, from Show Workflow Runs. [confirmed: test src/test/studioCommandsSmoke.js]
- A workflow file that still uses a removed requirements step is reported with "was removed in 3.15.0" and what to use instead; Run stays refused until it is replaced. [confirmed: plan 23; test src/test/studioEngineSmoke.js]
- The only sample is release-notes (group, draft, check, a gate, file.write); Run Workflow… lists it under Sample. [confirmed: plan 23; test src/test/studioCommandsSmoke.js, src/test/studioEngineSmoke.js]
- The editor's edits go through the text document (undo, save) and two quick edits never undo each other. [confirmed: test src/test/studioEditorUi.js]
- Run from the editor saves first and does not run when the save fails. [confirmed: test src/test/studioEditorUi.js]
- A cancelled run is not resumed after a restart; only a waiting run continues. To pause, stop at a gate. Since 3.15.0 a stopped or failed run can be taken up again with Retry or Skip, from the step it ended at (next entries). [confirmed: user, 2026-11-09; the "for good" part was replaced by the Retry/Skip rule, user, 2026-12-10]
- CI runs `studioEditorUi.js` with the other UI tests. [confirmed: user, 2026-11-09]
- The chat asks only for the goal; the AI proposes the criteria, which the person edits on the plan card before Run; a run freezes them. [confirmed: user, 2026-11-09]
- A model is chosen for drafting in the composer, and per step on the plan card; a model the file names that this VS Code lacks is replaced for the run only, after asking. [confirmed: user, 2026-11-09]
- A change the AI proposes to an existing plan is shown as a diff and changes nothing until Accept; a dropped step shows as removed. [confirmed: test src/test/studioChatSmoke.js]
- A plan with problems (no criteria, unknown step, broken reference) cannot run; the planner gets one repair turn. [confirmed: test src/test/studioChatSmoke.js]
- Skills come from GitHub repositories, pinned to a commit and cached; a source is trusted once before use; their scripts are never run, and skills that use scripts are marked. [confirmed: user, 2026-11-09]
- + Skill asks for the source first (one, all, or a GitHub repository added by name or URL, trusted before it is kept); Manage Skill Sources adds or removes one. [confirmed: user, 2026-11-12; test src/test/studioSkillsSmoke.js]
- Skill sources may be on a GitHub Enterprise server (URL or host/owner/name), read through its /api/v3 and signed in with VS Code's GitHub Enterprise account; when that account is not set up for the server, the person is offered to set it up, once. [confirmed: user, 2026-11-13; test src/test/studioSkillsSmoke.js]
- GitHub sign-in is asked at most once, only when a repository refuses an anonymous read; a Cancel is not asked again. [confirmed: user bug report, 2026-11-13; test src/test/studioSkillsSmoke.js]
- The planner may attach only skills it was offered or the plan already had. [confirmed: test src/test/studioSkillsSmoke.js]
- A workflow is shared as a file by Export Workflow… / Import Workflow…; Export writes `requires` (extension, steps, models, skills, scripts), computed, never by hand. [confirmed: user, 2026-11-15; test src/test/studioCommandsSmoke.js]
- Import warns when the file's `requires` does not match the workflow and keeps the computed one; it shows what the workflow does and what is missing here, runs nothing, and asks before replacing a library workflow (or keeps both). [confirmed: user, 2026-11-15; test src/test/studioCommandsSmoke.js, src/test/studioSharingSmoke.js]
- A shared workflow may carry `about`: authors, license (SPDX), homepage (https), keywords. [confirmed: user, 2026-11-15; test src/test/studioSharingSmoke.js]
- The Chat exports the accepted plan through the same Export; Import takes a file or an https URL (redirects re-checked, 5 at most, 15 s, 1 MB) through the same checks and question. [confirmed: user, 2026-11-15; test src/test/studioCommandsSmoke.js, src/test/studioFetchSmoke.js, src/test/studioChatSmoke.js]
- A code step's writes are journaled before they reach the disk; when VS Code closed while it ran, the next start puts its files back (never one changed since), marks the run failed as interrupted, and keeps changes already waiting for review. [confirmed: user, 2026-11-15; test src/test/studioRecoverySmoke.js]
- The Runs view's completion rate is done ÷ finished (done, failed, stopped); running and waiting runs are counted apart; done is not shown as correct code: verification of accepted code steps and retries are separate. Execution and waiting-for-a-person times are separate, and a time the log lacks is "no data", never inferred. [confirmed: user, 2026-11-15; test src/test/studioRunsSmoke.js]
- A failed or stopped run offers Retry and Skip for the step it ended at (Runs detail, chat card, and Retry on the failed notification), using the workflow the run saved; Retry asks again at a gate or effect; Skip is refused when a later step reads the step's output. [confirmed: user, 2026-11-22 (plan 11); test src/test/studioEngineSmoke.js, src/test/studioCommandsSmoke.js, src/test/studioChatSmoke.js, src/test/studioRunsSmoke.js]
- The running step on the chat card shows "Model answering… N characters" and a collapsed Live output with the last 2,000 characters as plain text; finished steps and the run show tokens ("≈": the model's tokenizer, not billing). The streamed text is never logged or saved. Real Copilot streaming and token counts are unverified outside VS Code. [observed: plan 12 approved by the user; test src/test/studioEngineSmoke.js, src/test/studioChatSmoke.js, src/test/studioRunsSmoke.js, src/test/studioChatUi.js]
- A code step works on the current branch; it creates a branch only when the plan names one (asked for by the person), and only from a clean tree. [confirmed: user, 2026-11-12]
- A code step changes only its paths, runs only approved scripts as checks, and waits for review; Retry and Stop undo its changes. [confirmed: test src/test/studioCodeStepSmoke.js]
- A failed or unverified code step is never accepted by a plain Accept: the button says Accept Anyway or Accept as Unverified. [observed: src/studio/studioCommands.ts, drive]
- New work starts in the Studio chat, in the Secondary Side Bar on the right, as Copilot's; the Agent's Tasks view is gone. [confirmed: user, 2026-11-12]
- The chat's model menu lists every chat model VS Code offers and fills in when they load (it was empty when read only at start). [confirmed: user, 2026-11-12; test src/test/studioChatSmoke.js]
- A run started from the chat shows each step with a word and sign, the running step's clock and last 5 activity lines, and an Activity list; Send reads Stop and ends the run at once, without asking, undoing the running step's changes; a late log line never turns a finished step back to running. [confirmed: user, 2026-11-17; test src/test/studioChatSmoke.js, src/test/studioChatUi.js]
- An open workflow diagram follows the newest running or waiting run of its workflow id: each step has a word and a sign (never colour alone), a banner shows the run, the step count and the start time with Stop (while running) and Open in Runs, a failed step shows its error, and when the file differs from the run's copy the banner says "earlier version" and lists the steps the file no longer has. Editing stays possible. [confirmed: user, 2026-11-28 (plan 10); test src/test/studioEditorLiveSmoke.js, src/test/studioEditorUi.js]
- The Runs view follows runs while it is shown (at most one redraw per 250 ms, none while hidden), and a running run has Stop; Stop (`StudioRuns.stop`) cancels the run being driven like the notification's Cancel. [confirmed: user, 2026-11-28 (plan 10); test src/test/studioRunsLiveSmoke.js, src/test/studioCommandsSmoke.js, src/test/studioRunsUi.js]
- Earlier agent tasks become Studio chats when 3.0.0 starts: remaining steps become code steps on the task's branch; a step under review keeps its changes and is named; nothing is deleted. [confirmed: user, 2026-11-12; test src/test/agentMigrationSmoke.js]
- Once saved as a workflow file, the file is the plan: edits there show in the chat, and an accepted change is written to it. [confirmed: test src/test/studioChatSmoke.js]
- Skip marks the step skipped and the steps reached only through an edge from it are skipped too, so skipping a stopped approval gate ends the run `done` without asking at the later step and without writing; `done` here does not mean those steps ran. [confirmed: user, 2026-12-10; spec docs/agent-studio.md (plan 11); test src/test/studioEngineSmoke.js]

## States
A run of the two-step workflow of `studioRunsSmoke.js` (a gate "ask", then `file.write` "write"), driven through the real engine and a run store on disk by `scripts/studio-run.js`, one command per process (so a waiting run is also resumed from disk).

```mermaid
stateDiagram-v2
    [*] --> WaitingAsk
    WaitingAsk --> WaitingWrite: approve
    WaitingAsk --> StoppedAtAsk: reject
    WaitingWrite --> Done: approve
    WaitingWrite --> StoppedAtWrite: reject
    StoppedAtAsk --> WaitingAsk: retry
    StoppedAtWrite --> WaitingWrite: retry
    StoppedAtAsk --> DoneSkipped: skip
    StoppedAtWrite --> DoneSkipped: skip
    Done --> [*]: read log
    DoneSkipped --> [*]: read log
```

Setup: `node "$(dirname "$V")/studio-run.js" begin`

| From | Event | To | Drive | Check | Source |
| ---- | ----- | -- | ----- | ----- | ------ |
| WaitingAsk | approve | WaitingWrite | `node "$(dirname "$V")/studio-run.js" approve` | `node "$(dirname "$V")/studio-run.js" expect status=waiting waiting=write file=no` | [confirmed: test src/test/studioRunsSmoke.js] |
| WaitingAsk | reject | StoppedAtAsk | `node "$(dirname "$V")/studio-run.js" reject` | `node "$(dirname "$V")/studio-run.js" expect status=stopped at=ask file=no` | [confirmed: test src/test/studioEngineSmoke.js] |
| WaitingWrite | approve | Done | `node "$(dirname "$V")/studio-run.js" approve` | `node "$(dirname "$V")/studio-run.js" expect status=done file=yes` | [confirmed: test src/test/studioRunsSmoke.js] |
| WaitingWrite | reject | StoppedAtWrite | `node "$(dirname "$V")/studio-run.js" reject` | `node "$(dirname "$V")/studio-run.js" expect status=stopped at=write file=no` | [confirmed: test src/test/studioEngineSmoke.js] |
| StoppedAtAsk | retry | WaitingAsk | `node "$(dirname "$V")/studio-run.js" retry` | `node "$(dirname "$V")/studio-run.js" expect status=waiting waiting=ask file=no` | [confirmed: user, 2026-11-22 (plan 11); test src/test/studioEngineSmoke.js] |
| StoppedAtWrite | retry | WaitingWrite | `node "$(dirname "$V")/studio-run.js" retry` | `node "$(dirname "$V")/studio-run.js" expect status=waiting waiting=write file=no` | [confirmed: user, 2026-11-22 (plan 11); test src/test/studioEngineSmoke.js] |
| StoppedAtAsk | skip | DoneSkipped | `node "$(dirname "$V")/studio-run.js" skip` | `node "$(dirname "$V")/studio-run.js" expect status=done file=no` | [confirmed: user, 2026-12-10; spec docs/agent-studio.md (plan 11); test src/test/studioEngineSmoke.js] |
| StoppedAtWrite | skip | DoneSkipped | `node "$(dirname "$V")/studio-run.js" skip` | `node "$(dirname "$V")/studio-run.js" expect status=done file=no` | [confirmed: user, 2026-12-10; spec docs/agent-studio.md (plan 11); test src/test/studioEngineSmoke.js] |
| Done | read log | [*] | `node "$(dirname "$V")/studio-run.js" log` | `node "$(dirname "$V")/studio-run.js" log \| grep -q '"type":"finish","status":"done"'` | [confirmed: test src/test/studioRunsSmoke.js] |
| DoneSkipped | read log | [*] | `node "$(dirname "$V")/studio-run.js" log` | `node "$(dirname "$V")/studio-run.js" log \| grep -q '"type":"finish","status":"done"'` | [confirmed: user, 2026-12-10; spec docs/agent-studio.md (plan 11); test src/test/studioEngineSmoke.js] |

## Suspected bugs
- None found.

## Open questions
- None.

## Gotchas
- `explore studio` needs `out/` from `$V doctor`; its driver `scripts/studio-run.js` writes only under `$EXPLORE_DIR` (`.verify/explore-studio-<seed>/`). It does not cover code steps, reviews, gates with `when`, or the chat and Runs views: those stay with the smoke suites and UI tests above.
- A path chosen by the person as an input may be anywhere on disk, but a path written in the file (`file.write`) must stay in the workspace.
- Live Copilot calls are scripted in tests.
