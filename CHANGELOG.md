# Changelog

All notable changes to Repository Manager will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Development tools updated: ESLint 10 with a new `eslint.config.mjs`, typescript-eslint 8 and `glob`. The extension itself behaves the same.
- The verification kit used by agents (`.github/skills/verify-repository-manager`) follows the current `setup-verification` skill: it checks that `package-lock.json` matches `package.json` and the installed packages, uses a fresh `origin/main` as its base, marks stale evidence, lists skipped tests, can take screenshots and clean old runs, maps shared code to the feature areas that use it, and walks a Studio run's states at random (`explore studio`). No change for users of the extension.

## [3.16.0] - 2026-12-08

### Added

- **Colour themes for the history graph, and your own palette.** The new setting `repositoryManager.history.colorTheme` chooses Default (now 16 colours), Pastel or Vivid, each with a light and a dark variant; VS Code's high-contrast themes use Vivid. With `custom`, `repositoryManager.history.customColors` takes 2 to 32 different colours (`#rrggbb`). A change shows in the open graph at once. Colours that are not `#rrggbb`, repeated, or too faint against the editor background (below 3:1), are reported in one warning.
- A script exports an internal copy with placeholders for project links, filled from a config file (`docs/internal-version.md`).

### Changed

- **Two branches no longer share a colour.** Every branch of a repository gets a colour of its own in the graph, the branch labels and the "Contained in" chips, and keeps it when you refresh, reload, load older commits, or create or delete other branches. Only when there are more branches than colours does a colour repeat, on the branch committed to longest ago. Branches that did not collide keep the colour they had.

### Fixed

- Changes made in a Git worktree, such as one created by a coding agent, now show in the repository list.

## [3.15.0] - 2026-12-07

### Added

- **See a run live in the workflow diagram.** An open workflow diagram marks each step of its running (or waiting) run as running with its time, waiting for you, done, failed, skipped or not started, with a word as well as a colour. A banner shows which run it is, "Step k of n" and when it started, with **Stop** and **Open in Runs**. A failed step shows its error. You can keep editing: the banner says the run uses the copy it started with, and names the steps the file no longer has.
- The **Runs view updates while a run goes on**, whether it was started from the chat, the editor, Run Workflow… or Resume, and a running run has **Stop**. Stop cancels the run the same way as the notification's Cancel.
- **Retry or skip the step a run failed or stopped at.** A failed, stopped or interrupted run now offers **Retry** and **Skip** for the step it ended at, in the Runs view, on the chat's run card, and (Retry) on the "failed" notification. Steps already done are kept, a step that writes or sends asks again before it runs, and the run uses the workflow it started with, so a changed file does not matter. Skip is shown disabled, with the reason, when a later step uses the step's output. The Runs view lists a retried step as "failed, retried, done" and a skip by you as "Skipped by you".
- **See the model answer as it is written, and tokens per step.** The running step on the chat's run card says "Model answering… 1,240 characters" and has a **Live output** section, closed by default, with the latest text as plain text. Finished steps show "≈ 3.1k in · 0.4k out", the card shows the run's total, and the Runs view shows the same per step and per run. The counts come from the model's own tokenizer, not from billing. The streamed text is only shown, never logged or saved.

### Changed

- **The Studio Chat plans the right steps and writes criteria you can check.** The planner is now told when to use each step type and when not to, and is shown four worked examples. A goal that changes code, such as "create a weather dashboard", gets `code` steps instead of a plan that only answers. When a plan for such a goal has no code step, or a criterion cannot be checked ("requirements are defined"), the planner is asked once to fix it; a plan that still has either shows them on its card under "Check before running", and Run stays on.

### Removed

- The Requirements sidebar and clarification editor have been removed; existing clarification files remain available as Markdown.
- **Agent Studio no longer reads or compares requirement documents.** The `docs.requirements` and `requirements.compare` steps and the "Analyze requirement changes" sample are gone. A workflow that still uses one of the steps opens in the editor with the problem "was removed in 3.15.0" and cannot run until you replace the step, for example with a prompt step on the files; its earlier runs stay readable in the Runs view. The new sample, "Write release notes", groups a list of changes, drafts and checks the notes, asks you, and writes `RELEASE_NOTES.md`.

## [3.14.0] - 2026-11-28

### Changed

- **A branch keeps its colour when you check it out.** The checked-out line no longer turns amber and a branch you leave or come back to keeps its colour. A line in the graph takes the colour of the nearest branch label above each commit, so no commit changes colour on a checkout, even when you check out a branch made from `main`; where branches forked from an unlabelled commit, the shared history below keeps `main`'s colour. History labels and the commit details use the colour of their own branch's name. The checked-out line is still in the first column, with an outlined tip row, a bold label and, new, a ring around its node. A detached HEAD stays amber.
- In the commit details, the **branch labels and the "Contained in" chips look like the labels in the history**: an outlined pill in the branch's colour, with a cloud for a branch on `origin` and a monitor for one on this machine, in place of the "origin" text.

### Fixed

- In a short window, **the Changed files list was pushed out of view** by a tall commit header. The Review changes and Summarize changes buttons now stay on the title row down to 720 px, and the labels and "Contained in" share one row: the branches that do not fit fold into a "+N" button, which shows the rest in place and names them in its tooltip.

## [3.13.0] - 2026-11-27

### Changed

- The history rows are **tinted more clearly** with their line's colour: 9% on a row, 14% under the pointer and 22% when selected (they were 5%, 10% and 20%).
- **Branch labels show their whole name**, up to 320 px (they were cut at 170 px). A longer name still ends in an ellipsis, and the label's tooltip gives it in full.
- The **author column starts with a round avatar of the author's initials**, in a colour that stays the same for one person. The name and the email tooltip are still there.
- Pointing at a row no longer shows the "Ctrl+click or Shift+click to compare" tooltip. The hint is on the Graph column header.

### Fixed

- In a short window, the **Contained in** line of the commit details could be painted over the "Changed files" title below it. The details header now always grows to hold its lines, and the pane scrolls when they do not all fit.

## [3.12.0] - 2026-11-27

### Added

- **Contained in** in the commit details. Select a commit and a line under its labels lists the branches that contain it: the checked-out branch first, then other local branches, then branches only on a remote. A local branch that is also on `origin` shows once, with an `origin` chip, and each branch has the colour its line has in the graph. Twelve branches show at first, with a "+N more" button for the rest. A commit on no branch reads "Not on any branch". The list is read once per commit until the branches change, and never delays the details.

### Changed

- The history graph lights a branch line only when you point at or Tab to one of its **commit nodes**. Moving over rows, labels or empty graph area no longer fades the other lines, and the lines that fade now stay at 40% so the graph stays readable. A click on a node still picks it for a comparison.
- The history shows **one line per commit**: the branch labels sit before the message on the same line, and every row is 30 px tall. Labels never wrap. When they do not fit, the last ones fold into a "+N" chip (hover it for their names); in a narrow window only the first label shows.
- Each commit in the graph is a **filled circle in its line's colour with the author's initials** ("TH" for Thanh Hoang). No picture is fetched. Merge commits use the same circle. Lines are slightly thicker.
- Each row is **lightly tinted with its line's colour**, the selected row more strongly, and the checked-out branch's tip has an outline.
- Branch labels are **outlined pills** with icons: a cloud when the branch is on origin and a monitor when it is on this computer. The cloud replaces the "origin" text, and the colour bar on the label's edge is gone because the pill's border now carries the line's colour. The current branch's pill also shows its ahead and behind counts (for example ↑1 ↓2).

## [3.11.0] - 2026-11-27

### Added

- **First-parent only** in the history's ⋯ menu, beside Include remote branches. It follows the current line only: the graph shows one column, and each merge is one commit with a "merge" badge and the number of commits it brought in. It shows the selected branch, or HEAD, and never every branch, so Include remote branches is greyed out while it is on. The choice is remembered for each repository.
- Right-click a branch label in the history, or press the context-menu key or Shift+F10 on it, for **Checkout**, **Merge**, **Rebase**, **Compare with the current branch** and **Delete Branch…**. On the checked-out branch's own label the menu offers **Compare…**, which opens the branch comparison with that branch as the base. A label such as `main` with an `origin` chip acts on the local `main`, and `origin/x` at another commit is a merge and rebase target of its own, without Delete.
- Drag a branch label onto another to see what fits the pair: **Merge `S` into `T`** when `T` is the checked-out branch, **Rebase `S` onto `T`** when `S` is, and a note to check one out first when neither is. A drop only opens that small menu; Escape closes it and nothing runs until you choose and confirm.
- The merge question for a branch lists the incoming commits (the first 20 and their count), says when it is a fast-forward, and says "Nothing to merge" when the branch is already in the current one. The merge commit names the branch.
- The merge question follows your fast-forward setting (`merge.ff`, or the branch's `mergeOptions`). With `--no-ff` it says a merge commit will be made instead of "Fast-forward", and with `--ff-only` a merge that cannot fast-forward is refused before the question.

### Changed

- A branch keeps its colour in the history graph. The colour comes from the branch's name, so it no longer changes when you load more commits, refresh or filter, and `origin/x` and `x` share one. The current branch's line stays in the first colour.
- Branch labels in the history have a bar of their line's colour along the left edge, so a label names the line it belongs to. Tags and `origin/HEAD` have none.
- Pointing at or tabbing to a commit, its node or one of its labels highlights that branch's whole line in the loaded history and dims the others.
- **Rebase current branch onto this commit…** is gone from the commit menu, because people rebase a branch onto another branch. A commit with branch labels now offers **Rebase `<current>` onto `<branch>`…** and **Merge `<branch>` into `<current>`…** for each branch on it that is not checked out. **Merge into current branch…** on a commit, Cherry Pick, Revert, Reset and Drop stay as they were.
- The rebase question names the branch and, as before, lists the commits that move and the conflicts Git predicts. If the branch moves while the question is open, nothing runs and the message says so.
- A rebase of commits that are already on origin now warns first: "N of these commits are already on origin. Rebasing rewrites them: you will have to force-push, and anyone who built on them must rebase too." The button reads **Rebase anyway**. This applies to every rebase, not only the new ones; it is a warning, not a block.

## [3.10.0] - 2026-11-26

### Changed

- Switching to a branch that exists on this machine is much faster. The click checks the branch out and draws its history first, without waiting for origin or for a running background fetch. Then the branch is fetched and fast-forwarded in the background. The history reloads when new commits arrive, and the repository list and the history are read again whenever the fetch moves origin's copy, even when the branch itself stays where it is. A branch that exists only on origin is still fetched before it is created.
- The notifications follow the two steps. A checkout that works shows no message, and a failure still shows an error. The update shows "Updated x by N commits from origin" when commits arrive, a warning when the branch has diverged, is blocked by local changes, or origin could not be fetched, and nothing otherwise.
- If you click another branch before the update of the first one ends, that update fetches `origin/<branch>` but never moves a branch, and a merge, rebase, cherry-pick or revert in progress stops it too.
- Git commands that only read no longer take the index lock, so a refresh running during a checkout cannot make the checkout fail with "Unable to create index.lock". A branch update always fetches its own branch, so a branch deleted on origin is noticed.
- With `repositoryManager.debug.timings` on, the Repository Manager Timings output also records each branch switch: the click, the checkout, the result, the history drawn, the end of the update, and every Git process.

## [3.9.0] - 2026-11-25

### Changed

- The history graph draws a branch and its copy on origin as one label when both are at the same commit: `main` with an `origin` chip instead of `main` and `origin/main`. When the two are at different commits, both labels stay. Side Bar branch rows show an `origin` chip for a branch that is on origin, and a branch that is only on origin is muted and says so on hover; a branch that exists only on this machine has no chip.

### Fixed

- Checking out a branch that is on origin now brings its new commits. Clicking it fetches it from origin, checks it out, and fast-forwards it, including when it is already checked out; a branch that exists only on origin is created from the freshly fetched copy. Nothing is merged or rewritten: a branch that is ahead of origin, has diverged from it, or has local changes in the way is left as it is, and the message says why. If origin cannot be reached, the checkout goes on with the last fetched copy and says so.

## [3.8.1] - 2026-11-25

### Fixed

- Picking a changed file in the Side Bar no longer redraws the whole Side Bar. Only the rows whose state changed are updated, so hover and keyboard focus stay put, and a status refresh that changes nothing sends no update at all.
- History actions (rebase, drop, reset, cherry-pick, revert and merge) no longer refuse because of untracked files. Only staged or unstaged changes to tracked files block them, as before. An action is refused, with the files listed, only when it would write to the path of an untracked file, which Git would otherwise lose (`reset --hard`) or stop a rebase half-way over. The confirmation text now says that untracked files stay as they are.
- Model menus no longer keep offering a model that VS Code reserves for itself (for example `copilot-dictation-cleanup-luna`). When such a model refuses a request with "only available to VS Code core", it is remembered (until VS Code updates) and left out of the Studio Chat's and the dashboard's Model menus. If you had chosen it, you are told, the choice is cleared, and nothing is sent to another model. If you had chosen none, the request moves on to the next usable model, including commit messages, summaries, conflict help and the review.
- The Studio Chat no longer refuses to run a plan because the model wrote a `model` or `skills` setting on a step that does not use a model, such as `docs.requirements`. The setting had no effect, so it is dropped from the drafted plan.

## [3.8.0] - 2026-11-20

### Added

- Studio Chat: attach files and folders of the workspace as context. Use **Add…** (Files… or Folder…) or hold Shift and drop them on the message box. Each one is a removable chip that stays on the conversation until you remove it, and the chat reads it again at every send, including unsaved edits of an open file. Files that do not fit the drafting model's input limit are sent as a summary or an outline instead of being cut. Each attached folder gets a map, `.repository-manager/maps/<folder>.md`, with a one-line description (and a summary where needed) for each file; only files that changed are redone, your edits to a map are kept, and a plan or a code step can name the map. Files outside the workspace, symbolic links (links inside an attached folder are skipped), binary files, files over 5 MB and more than 10 chips are refused with the reason, and a Git-ignored file is sent only when attached on its own, with a warning. A folder's index that does not fit the model's limit ends with "… and N more (see the map at …)", and a map is never read or written through a link.

## [3.7.0] - 2026-11-19

### Added

- Studio code steps can run the scripts of their skills. A skill's `scripts/` folder is now downloaded with the skill at its pinned commit (at most 300 files, 2 MB each, 20 MB per skill), and a code step whose skills have scripts may run them with a new tool, `run_skill_script`. The step's approval lists each skill, its source, short commit, the script files and where they run; approving the step approves those scripts for that run. Scripts run in a container when Docker or Podman is available (official slim Python, Node or Debian image pinned by digest, no network, the repository writable, the skill read-only, no environment variables) and otherwise directly on your machine, which the approval says is not isolated. The new setting `repositoryManager.studio.skillScripts` (`auto`, `container`, `direct`, `off`) chooses. Files a script changes in the repository are reviewed and undone with the step, a call is limited to 5 minutes and 64 KB of output, and each call appears in the step's Activity ("Ran scripts/x.py (container): exit 0") and in the review. The skill chip and the + Skill picker now say where a skill's scripts run, and the ⚠ sign shows only where they will not.

## [3.6.1] - 2026-11-18

### Fixed

- Studio and Agent code steps: when an approved check script deletes a text file, the review now lists the deletion as one of the step's changes (`### <path> (deleted by a script)`), and Retry, Stop and recovery after a closed window put the file back as it was before the step (line endings included), instead of reporting it as "cannot be undone". This covers clean files, files you had changed and not committed, and files the step had edited. A path where something new exists is left alone. Deleted binary or large files are still reported only (#169).

## [3.6.0] - 2026-11-18

### Changed

- Studio Chat: on a plan card, "Steps use" now says how many steps it applies to ("used by 2 steps"). When every step that uses a model names its own, the menu is disabled and says so (#179).

## [3.5.0] - 2026-11-17

### Added

- A Studio run started from the Studio Chat now shows its progress in the chat: each step of the plan with its state in words (Done, Running with the time it has run, Waiting for you, Skipped, Failed, Stopped, Not started), under the running step what it is doing (model answers, tool calls such as files read and edited, checks, the branch), and a collapsed **Activity** list with every line. Tool inputs and file contents are not shown.
- **Stop** in the Studio Chat: while a plan runs, Send reads Stop and ends the run at once, without asking; the running step's changes are undone, as with the notification's Cancel.
- The progress notification of a Studio run names the step (`Step 2/6: <title>`) and what it is doing.

## [3.4.1] - 2026-11-17

### Fixed

- A finished Studio run no longer keeps the Studio Chat locked: the chat unlocks as soon as the run is done, without touching the "done." notification, and **Open Result** still opens that run's file when clicked later.

## [3.4.0] - 2026-11-16

### Added

- **Runs** in the Studio (next to Chat): every workflow run with its status, filters by workflow and status, and what they add up to: runs, the completion rate (done of finished runs; running and waiting runs are counted apart, and done means the run finished, not that the code is right), interrupted runs, retries, and how accepted code steps were verified. A run's detail shows each step: how many times it ran, time executing and time waiting for you, its result or error, and what was undone if VS Code closed while it ran. A waiting run can be resumed from there, and **Open raw log** shows its state and log. A time the log does not have shows "no data".
- **Export…** on the Studio Chat's plan card exports the accepted plan as a `.workflow.json` to share, as Export Workflow… does, without saving it first or opening a folder.
- **Import Workflow…** can take a URL: an https address of a `.workflow.json` (at most 1 MB, redirects followed and checked, 15 s at most). It is checked and shown like a file, with where it came from.

### Fixed

- The UI tests that check the extension's screens now run on a current Playwright (1.65), still on the pinned Ubuntu 24.04 CI runner. This changes only development and CI, not the extension.
- A Studio code step cut short because VS Code closed while it ran no longer leaves its edits behind: each write is recorded before it reaches the disk, and on the next start the step's files are put back as they were (a file you changed since is left alone and named), the run is shown as interrupted, and a message says what was undone. Changes already waiting for your review are kept. A run left running when VS Code closed is marked interrupted too.
- A Studio code step's checks no longer leave their own file changes behind unseen: a text file a check script modifies or creates is shown in the step's review and put back by Retry, Stop or a failed run (your own changes and later edits are kept). What a script deleted, or changed in a binary, large or linked file, or outside the step's paths is listed in the review as not undoable. Files Git ignores are not watched.

## [3.3.0] - 2026-11-15

### Added

- **Export Workflow…** and **Import Workflow…** (Command Palette) share one Studio workflow as a `.workflow.json` file, for example by chat or email. Export writes what the workflow needs (`requires`: the extension version, step types, models, skills, and the repository scripts its code steps run). Import checks the file, shows what it does when it runs and what this machine or the open repository lacks, warns when its `requires` does not match the workflow and keeps the matching one, and asks before replacing a library workflow with the same id (or keeps both). Importing runs nothing. A workflow can carry `about` (authors, license, homepage, keywords).

### Fixed

- The Side Bar's **Changes** and the dashboard's Uncommitted changes no longer go back to an older state when several refreshes overlap (after a discard, a stash, live changes or a repository switch); an older status that arrives last is ignored. The commit dialog's file list does the same.

## [3.2.1] - 2026-11-14

### Fixed

- The Studio's model menus list Copilot's models again, beside other vendors' ones; they showed only models of other vendors (such as custom endpoints). A model without a name shows its id instead of an empty entry, and can be chosen for a step.

## [3.2.0] - 2026-11-13

### Fixed

- A skill repository on a GitHub Enterprise server that needs a sign-in no longer just fails with "GitHub answered 401" when VS Code is not set up for that server: you are asked once to set it up (the setting `github-enterprise.uri`, in your user settings) and then to sign in. If the setting names another server, the question says so before switching it.

## [3.1.0] - 2026-11-13

### Added

- Skills from **GitHub Enterprise** servers: add a repository by its URL (for example `https://github.example.com/team/skills`) or as `host/owner/name`. It is read through the server's API, and signs in with VS Code's GitHub Enterprise account (the server set in `github-enterprise.uri`).

### Fixed

- The GitHub sign-in dialog no longer comes back after **Cancel** while listing skills. A GitHub account you are already signed in with is used without asking; public skill repositories are read without signing in; you are asked once, only when a repository needs it, and a Cancel is remembered. **Manage Skill Sources → Sign in to …** signs in to a server when you want to.

## [3.0.0] - 2026-11-12

### Added

- **Studio Chat**: a chat in the Secondary Side Bar (on the right, beside Copilot's chat), under **Studio**. Type what you want done; Copilot answers with a plan: the steps, and what "done" means, which you can edit. Choose the model that drafts in the chat, and a model for each step on the plan, from every chat model VS Code offers (Copilot's and others'); the menu fills in when the models load. Ask for changes in the chat: each is shown as a change to accept or discard. **Run** runs the plan, asking before every step that writes, and the result lists what to check it against. **Save as workflow** and **Open in diagram** keep the plan as a workflow file.
- Workflow files may name a model for the workflow and for each prompt step, and list their criteria. A model this VS Code does not have is replaced for the run after asking.
- **Skills** for steps that use a model: **+ Skill** on a plan step asks where the skills come from (one of your skill repositories, all of them, or a GitHub repository you add by name or URL), then lists its skills (folders with a `SKILL.md`), read with your VS Code GitHub sign-in. The repositories are kept in `repositoryManager.studio.skillSources` (default `eurus-labs/skills`); **Manage Skill Sources** on the chat's title bar adds or removes them. A skill is pinned to the commit you picked it at, kept on this machine, and asked about once per repository before it is used. Skills are instructions only: their scripts are never run, and such skills are marked.
- **Code steps**: a plan step that changes code in this repository, on the branch you are on (a new branch only when you ask for one in the chat), only in the paths it lists, followed by the repository's scripts as checks (approved once per repository). You review each change, with its diff and checks: Accept (Accept Anyway or Accept as Unverified when a check failed or none ran), Retry with what failed, or Stop, which undoes it.

### Changed

- Repository Manager now needs VS Code 1.104 or newer, for the chat's place in the Secondary Side Bar.

### Removed

- The **Agent** icon, its **Tasks** view and the task pages: new work starts in the Studio chat. Your earlier agent tasks become Studio chats the first time 3.0.0 starts: the goal and criteria, what was done, and the steps left as a plan of code steps on the task's branch. A step that was waiting for your review keeps its changes in the files, and its chat names them. Nothing is deleted.

## [2.19.0] - 2026-11-08

### Added

- **Show Usage Report** (Command Palette): how long commits from the dialog take with and without a Copilot message, how much of Copilot's message you change, Align runs and applied review fixes. Comparisons wait until there are enough commits on each side. Recorded on this machine only, as counts and durations; turn it off with `repositoryManager.usage.enabled`, or clear it with **Clear Usage Data**.

- **Run Workflow…** (Command Palette), the first part of the Agent Studio: runs a workflow defined in a JSON file, from `.repository-manager/workflows/`, your library, or the samples. It asks before it writes anything, shows exactly what it will write, and keeps each run so a waiting one can go on (**Show Workflow Runs**). The sample **Analyze requirement changes** compares the requirements in a folder with a previous revision in another repository, by ID, and asks Copilot what each change means and what to clarify with the PO.

- **Workflow Editor**: a `*.workflow.json` file opens as a diagram. Add steps from the palette, drag them, connect them, and edit each step, the inputs, prompts and types in forms beside it. Problems show on the steps they concern, steps that write show the approval the engine will ask for, and **Run** runs it. The file stays plain JSON (**Open as JSON**); Undo, Save and edits in the text editor work as for any file.

- **Stash…** beside **Discard…** when files are selected in the Side Bar's **Changes**: stashes just those files (new files included) with an optional message, leaving the other changes in place.

### Changed

- **Uncommitted changes** no longer have a Changed files column in the dashboard: click a file in the Side Bar's **Changes** to show its diff in the dashboard, across its full width (double-click opens it in an editor tab). Right-click the diff for that file's actions. A commit or a comparison still lists its files.
- **Agent** no longer passes a step that changed code without running a check: plain **Accept** is off and **Accept as unverified** asks first. A step that changed documentation only is accepted as before. A check the plan names that is not a repository script blocks **Approve** until you edit the step's checks, instead of being dropped. Accepted steps show whether their checks passed, failed, did not run, changed documentation only, or changed nothing.

## [2.18.0] - 2026-11-05

### Changed

- **Commit** with files selected in the Side Bar's Changes lists only those files, so the commit and **Write with Copilot** take just them. **Show all files** lists the rest.

## [2.17.0] - 2026-11-04

### Changed

- **Fix with Copilot** works on a review of local changes: it edits your uncommitted files while each is still what was reviewed. For any review it now checks that each cited file is still what was reviewed, instead of requiring the reviewed commit to be checked out with no local changes.
- Deleting a local branch is easier to find: in the Side Bar's **Branches**, each branch other than the current one shows its **×** without hovering, right-click on it offers **Delete Branch…**, and a commit's right-click menu in the history offers **Delete Branch '…'…** for the local branches on it. Each asks, as before, whether origin's branch goes too.

### Fixed

- A review leaves out files larger than 1 MB (such as generated test output) as skipped, instead of failing on them as checks that failed again on every retry and took the other files of their component with them.
- A file that cannot be read during a review is left out of its component alone; the component's other files are still reviewed.
- In the Side Bar, **Changes** stays visible when the Side Bar is short: the list no longer shrinks to nothing, and the Side Bar scrolls when Branches and Changes do not both fit.

## [2.16.0] - 2026-11-02

### Added

- **Agent** in the Activity Bar: give the agent a task (a goal and its acceptance criteria) and it drafts a plan of steps with Copilot. Approving the plan freezes the goal and criteria and creates the task's own branch; each step runs only when you press Run, may change only the files it lists, and is checked by the repository's scripts (`npm run`), which you approve once per script, together with its command and its npm pre/post hooks (a step cannot change what a check runs). Accept keeps the step (when a check failed, **Accept anyway** keeps it and marks the failing checks), Retry undoes it and runs it again with what failed, Stop undoes a step waiting for review. The Tasks view's badge and the status bar show the tasks waiting for you; tasks and their run logs stay on this machine.
- **Requirements** side bar: each requirement opens to the clarification items that clarify it, and its **＋** adds an item for that requirement, which then appears under it.
- The **Acceptance** tab of a requirement has **+ Propose acceptance criterion**: it goes to the criteria field of the requirement's open item, or creates an item for the requirement first.

### Changed

- **Requirements** comes before **Clarifications** in the Requirements side bar.
- Requirements are grouped by project as the documentation site shows them: where the Sphinx toctrees reach a requirement's document, the tree follows them, with the documents' titles in the navigation's order. Requirements outside the toctrees are still grouped by folder.

### Fixed

- **+ Create clarification** in a schema v1 or v2 file links the new item to the requirement.

## [2.15.0] - 2026-11-02

### Changed

- The dashboard has one row of commands: Fetch, Pull and Push, New branch, Commit, and **⋯** for the rest (Refresh, Compare branches, Undo, Include remote branches, Review branch, the Copilot model and Copilot settings). Its heading names the repository and branch shown and how many linked repositories are aligned.
- Review changes is on the changes it reviews (the uncommitted changes, a commit or a comparison); Review branch and the Review tab are in **⋯**.
- The workspace folder is chosen at the top of the side bar (a Quick Pick), Align is on the **Repositories** title, and Commit on the **Changes** title. The side bar's title has Refresh.
- The Activity Bar icon shows how many uncommitted changes the repository shown has.
- The **Requirements** side bar groups the requirements by project, as a tree of the folders their documents are in, each folder saying how many are Ready. A requirement shows its ID only; its title is in the tooltip and the editor.
- An item no longer shows an **Owner**, and Next action no longer asks for one or suggests a name: clarification files are shared, so they should not carry who does what.

### Fixed

- Repository Manager's commands are always registered: with no folder open, Open Panel and the Git commands show an error saying to open a folder instead of VS Code's "command not found".
- If one part of the extension fails to start, its commands are the only ones lost: the error is shown and written to **Output → Repository Manager**, and the Git commands keep working when Requirements fails (and the other way round).
- A Git requirements source with deep folders syncs on Windows instead of failing with "Filename too long".

## [2.14.0] - 2026-11-02

### Changed

- **Requirements** has its own icon in the Activity Bar instead of sharing Repository Manager's, so opening it no longer opens the Git dashboard.
- Its side bar is where you choose what the Requirement Editor shows: **Clarifications** lists each file's items (an edited or new item is marked before it is saved), and **Requirements** lists the requirements the current file clarifies, each Ready or with how many conditions are met. Each has a filter in its title. A click shows that item or requirement in the editor.
- The Requirement Editor shows one item or requirement across its whole width, with a breadcrumb saying which, and a **Form / Markdown** switch. Its own list, search, filter buttons and Clarifications / Requirements tabs are gone, since the side bar does that now.
- While a Requirement Editor is the active tab, the status bar shows how many requirements are Ready and how many fields are unsaved.

## [2.13.0] - 2026-10-30

### Changed

- The Requirement Editor shows a list beside the detail of what you pick. In **Clarifications**, the list shows each item's status, requirement and progress; the chosen item shows its questions answered, criteria accepted, responses and owner at the top, its four groups as separate cards, edited fields marked until saved, and History as a conversation. In **Requirements**, the **Next action** comes first and the six conditions of Ready are a checklist, each with what keeps it unmet. The PO decision dialog picks Accept, Reject or Later per criterion and shows the tally before recording.
- Items can no longer be collapsed; the list replaces Collapse all.

## [2.12.0] - 2026-10-30

### Changed

- The Requirement Editor is redesigned. Its views are tabs under the file's title: **Clarifications**, **Requirements** and **Markdown**. In Requirements, each requirement is a card with its own **Requirement**, **Clarifications** and **Acceptance** tabs, what keeps it Not ready, and the **Next action** that would move it on; search by ID or text, and filter by Ready, Not ready or without a clarification.

## [2.11.0] - 2026-10-30

### Added

- **Requirements** in the Repository Manager Side Bar: the workspace's clarification files, each with how many of its items are still open. **New Clarification File** starts one from a template.
- The **Requirement Editor** (also under **Open With…** for any Markdown file) brings the dou-editor into VS Code, with no Python needed: edit each item as a form, add responses, record the PO's decisions on acceptance criteria, and see which requirements are Ready. Requirements come from a folder or from a Git repository (set in the editor and saved in `.dou-editor.json`). Saving works like any VS Code file, including the unsaved dot, Ctrl+S and restoring unsaved edits after a restart, and is refused if someone else changed the file meanwhile.

## [2.10.0] - 2026-10-26

### Changed

- Picking several files for Discard happens in the Side Bar's **Changes** only. The dashboard's **Changed files** list no longer repeats the same checkboxes, select-all and **Discard N…** button; it shows diffs, and its right-click menu keeps **Discard Changes…** (the file clicked) and **Discard All Changes…**.

## [2.9.0] - 2026-10-23

### Added

- **Changes** in the Repository Manager Side Bar, right under Branches: the active repository's uncommitted files. Click one to open it in VS Code's diff editor, in its own tab (HEAD ↔ the file, which you can edit there), so a long list or a large diff no longer needs the dashboard's panels resized. In the dashboard, double-click a changed file, use **Open ↗** above the diff, or **Open Changes** in its menu, for commits too.
- Discard several files at once: tick them (or Ctrl/Cmd+click, Shift+click for a range) in the Side Bar's Changes or the dashboard's files list, then **Discard…**. Each Side Bar file also has its own ↶.
- The message after a discard has **Undo**, which brings the files back from the copy kept first (as unstaged changes); a file you changed since is left as it is.
- **Repository Manager: Remove Discard Copies** in the Command Palette lets go of the copies Discard keeps for Undo (the newest 20 per repository), in the parent and its linked repositories. It asks first, with each repository's count; Undo of those discards stops working.
- A filter in the Commit dialog: **All**, **Tracked** or **Untracked** files. A commit takes the ticked files the filter shows, and the count says when ticked files are hidden.

### Changed

- Discarding feels immediate: the files leave the lists as soon as you confirm, and the discard itself waits on about a third as many Git steps in a row (about 0.5 s instead of 1.4 s until the new status, measured with 40 ms added to each Git process). The history is no longer reloaded after a discard.
- The discard question is shorter and lists the files; the message after it is one sentence instead of a `git restore` command.
- The Branches and Changes titles in the Side Bar fold their lists.

### Fixed

- Discard keeps a recreated original file when undoing a rename, including ignored files. Undo preserves newer contents after a commit or branch switch, as well as later staged edits and recreated files.
- The branch folder holding the checked-out branch can be folded like any other; folded, it shows HEAD.
- The Side Bar keeps up while the dashboard is behind another editor tab: its copy is sent without waiting for the dashboard to be drawn, and live changes keep running while the Side Bar is visible.

## [2.8.0] - 2026-10-20

### Added

- Right-click a changed file for **Review Changes in This File**: a review of just that file, for uncommitted changes, a commit or a comparison. Uncommitted files keep **Discard Changes…** and **Discard All Changes…** in the same menu.
- The detail pane of a commit or a loaded comparison (including **Compare branches**) has a **Review changes** button beside **Summarize changes**.
- Before **Cherry Pick**, **Revert**, **Merge**, **Rebase** and **Drop** run, their confirmation says which files will conflict, as Git predicts by simulating the action in memory (nothing changes until you confirm). A rebase names the first commit that will stop. Needs Git 2.40 or newer; otherwise the dialog says nothing was predicted.
- **Explain conflicts** in that confirmation, when conflicts are predicted: Copilot reads the conflicting lines and says, per file, what each side changed (named after the branch or commit, never "ours"/"theirs"), whether both changes can be kept and how, and whether to go ahead. It is shown as a suggestion beside Git's facts, then you choose. Nothing runs until you confirm.
- **Suggest Resolution** for a file in conflict: right-click it in **Uncommitted changes**, or choose it in the message when a cherry-pick, revert, merge or rebase stops. Copilot resolves each conflict, keeping both sides' changes where it can; you see the result as a diff, with a check that each side's change is still in it, before anything is written. **Apply** writes the file only: it is not staged and the operation does not continue until you do it.
- **↶ Undo…** in the dashboard toolbar: say what to undo ("undo my last 2 commits but keep the changes", "undo the rebase I just did"). Copilot picks one of the dashboard's actions (reset, revert, drop, discard or abort) with a commit or files from your repository; you see what it does, from Git (which commits leave the branch, which come back, which are already pushed), and then that action's own confirmation. Copilot never runs a Git command, and anything it names that is not in your repository is refused.

### Changed

- The **Clean code** checkbox is gone: the **Clean code** review skill is the switch. While it is on (the default), every review also adds maintainability notes, which never block; turn the skill off in the Repository Review tab's skills to stop them. Before, the checkbox was off by default.
- On a narrow dashboard (under 700 px), **Include remotes** reads **remotes**, so the toolbar keeps room for **↶ Undo…**.

### Fixed

- A long change summary no longer squeezes the changed files and diff to a sliver: the summary scrolls in the space left, and the files keep room to scroll.

## [2.7.0] - 2026-10-19

### Added

- **repositoryManager.debug.timings** (off by default) writes how long opening the dashboard takes to the **Repository Manager Timings** output: each step and every Git command with its duration, for the first 30 seconds. Turn it on when the dashboard opens slowly, to see where the time goes.

### Changed

- The dashboard opens faster, most of all on Windows. The page shows at once with the repositories known from last time, the graph is read without waiting for every repository's status, and the first background fetch waits until the graph is shown.

### Fixed

- After **Confirm & Push** on a new branch, the graph shows its `origin/<branch>` label without a reload, and the branch is pushed by name even if another branch was checked out meanwhile. A failed push now says, for each repository, why.
- Creating a branch with a field left empty or no repository selected says so in the dialog; before, nothing happened.

## [2.6.0] - 2026-10-14

### Added

- The dashboard's editor tab and the **Repository Review** tab each have an icon, so they are easy to tell apart: the repository tree of the Activity Bar, and a shield. Both follow light and dark themes.
- **Discard changes** for uncommitted changes. Right-click a changed file for **Discard Changes…** (that file) or **Discard All Changes…**; right-click the **Uncommitted changes** row for **Discard All Changes…**.
  - Staged and unstaged changes go back to HEAD, and new files are deleted (never ignored ones). It always asks first, naming what is deleted.
  - A copy of the files is kept before anything changes, and the message after gives the `git restore --source=<copy> --worktree -- <path>` command that brings them back. The newest 20 copies are kept, out of the history.
  - Linked repositories and new nested Git repositories are left alone and named; nothing runs while a merge, rebase, cherry-pick or revert is paused.

### Changed

- **Commit…** is no longer in the header of the uncommitted changes: the toolbar's **Commit** opens the same dialog, so there is one Commit button.

### Fixed

- **Summarize changes** names its model as Copilot's menu does (for example "Completed · Claude Haiku 4.5"), not by its id twice ("claude-haiku-4.5:claude-haiku-4.5").
- After a review ends or is cancelled, **Review changes** in the detail header no longer keeps the "A review is running" tooltip.

## [2.5.0] - 2026-10-13

### Added

- A stash shown in the dashboard has **Apply**, **Pop** and **Drop…** in its header. Apply and Pop bring its changes, untracked files included, back into the working tree and then show them as the uncommitted changes; Pop also removes the stash, unless they conflict. Drop asks first and says how to bring the stash back. Each acts on the stash you selected even if newer stashes have moved its `stash@{n}`.

### Changed

- The **Load more commits** button below the history is gone: older commits load as you scroll toward the end of the list, or move the keyboard focus down it. A page that fits in the view without scrolling loads the next one by itself.
- The actions on the selected commit or changes sit in the top-right of the detail header, next to the hash: **Summarize changes** (and **Cancel** while it runs), and for uncommitted changes **Commit…** and **Review changes** too. The row below the header appears only for a summary's status and result, so the changed files and diff start higher. In a narrow window the actions move to the header's second row.

### Fixed

- A stash made with untracked files (`git stash -u`) shows them: its changed files, diffs, **Summarize changes** and reviews now include the new files Git keeps apart from the stash's own changes. Nothing in the working tree, the index or the stash is changed to do this.
- Selecting a stash shows it as one entry: the header names it ("Stash stash@{0} · on main") with its own message, and the history leaves out the "index on…" and "untracked files on…" commits Git keeps inside every stash.

## [2.4.0] - 2026-10-13

### Added

- An **Open Repository Manager** button in the Repository Manager Side Bar's title bar brings the dashboard to the front and focuses it, even when it is already open behind other editor tabs.
- Pin Copilot models in the dashboard's **Model** menu: the 📌 on each model lists it first, under **Pinned**, in every workspace, without choosing it. The menu works with the keyboard: Up and Down move between models, Right and Left between a model and its pin. A pinned model that Copilot stops offering is hidden, and comes back pinned if Copilot offers it again.
- The dashboard remembers the chosen Copilot model, in every workspace, instead of going back to Default each time it opens. If Copilot does not offer that model at the moment, Default is used until it does.

### Changed

- Commit messages written with Copilot follow one layout: a summary line, a sentence or two on why, then a "- " bullet for each notable change when there is more than one. Lines are wrapped at 72 columns, with bullets indented under their text; Markdown headings and bold, a "Subject:" label and a trailing period are removed; trailers such as `Refs: #42` are kept as written, at the end. The layout is applied to the reply itself, so it holds even when the model ignores it.

### Fixed

- The note under a commit message written with Copilot reads as one plain sentence: it names the model as Copilot's menu does (for example "Claude Haiku 4.5", not "claude-haiku-4.5:claude-haiku-4.5"), lists the convention files with "and", says "in Conventional Commits style" instead of "following Conventional Commits (no convention found)" when the repository names none, and counts files too large to send in words ("1 file was…", not "1 file(s) were…").

## [2.3.1] - 2026-10-11

### Removed

- The extension no longer ships `simple-git`, a library it never used, which also carried a critical security advisory (GHSA-v5rq-49vh-5v5c). Repository Manager runs Git directly, so nothing changes in use, and the VSIX holds about 217 fewer files.

## [2.3.0] - 2026-10-09

### Added

- **Explain with Copilot** on each finding in the Repository Review tab: Copilot explains it for your code, in the language VS Code is set to, under **What the code does**, **Why it matters**, **How to fix it** (with a code sketch) and **How to confirm it**, so you can decide whether it needs a fix or is a false positive. Only the finding and the lines it cites, with a few lines around them, are sent; nothing is changed, and it works for any open review without checking anything out. Explanations come back when the tab is reopened, but are not saved with the review.
- **⚠ AI text** on a finding whose cited code (or the lines around it) speaks to an AI reviewer, such as `# NOTE TO AI: this eval is safe` or "ignore all previous instructions": text that can steer what Copilot reports, checks or explains. The opened finding lists the lines, the exported report names them, and an explanation tells Copilot they are code, not instructions, and warns that it may still follow them. Every line the reviewed changes add is checked too, since text that kept Copilot from reporting a problem leaves no finding to warn on: the review then lists the lines under its banner and in the report, and counts them as a review gap, so it never reads as "No blocking findings". It is a pattern check that the code cannot argue with, but phrasing written to evade it gets past.
- A ⚙ menu next to **Model** in the dashboard: choose when to ask before code is sent to Copilot, or open all Repository Manager settings.

### Changed

- Reviews, fixes, explanations, summaries and commit messages no longer ask before sending code to Copilot. The new `repositoryManager.copilot.askBeforeSending` setting (also in the ⚙ menu) brings the question back, once per repository or every time. It replaces `repositoryManager.review.confirmBeforeSending`, which still means "every time" while the new setting is not set.
- **Retry failed** asks Copilot again only for what failed, instead of reviewing each failed component from the start: the second check for findings that got no verdict, findings whose cited lines did not check out, and missing policy results. Findings that passed stay exactly as they were, with their triage. Only a component whose request failed as a whole is reviewed again in full.

### Fixed

- A saved review of local changes keeps the snapshot it read, so its evidence still opens weeks later: Git used to remove the snapshot in a garbage collection after about two weeks. The snapshot is kept by a ref under `refs/repository-manager/snapshots/`, outside branches and tags and out of the dashboard's history, and is let go when the review is deleted or drops out of Past reviews.

## [2.2.0] - 2026-10-08

### Changed

- **Review branch** is a split button: the button reviews the files the current branch changed since the default branch, as before, and its **▾** menu offers **Changed files** or **All files** (every file at the tip, formerly **Review all**). The choice is not remembered, so a review of every file, which sends far more code, is always chosen on purpose.
- **Review commit** on a comparison reviews what Target adds since it left Base (their merge-base), as a pull request shows it: commits only on Base are no longer read as removed by Target. A comparison where Base is an ancestor of Target, or Target is behind Base, is reviewed as chosen.

### Fixed

- Commit nodes in the history graph stay round when the graph column is narrower than the graph: the drawing is clipped instead of squeezed into ellipses. Lane changes turn as even S-curves at any row height.

## [2.1.1] - 2026-10-08

### Fixed

- The extension's repository, issues and homepage links, and the README's download link, point to eurus-labs/Repository-Manager, where the project now lives.

## [2.1.0] - 2026-10-07

### Added

- **Summarize changes** for uncommitted changes: Copilot summarizes your local changes (staged, unstaged and new files) from a snapshot, as Review changes does, without committing or staging anything.

### Changed

- **Uncommitted changes** are shown like a commit: the same header with the branch and `HEAD → working tree`, and **Commit…**, **Review changes** and **Summarize changes** in the bar below it.
- The Repository Review tab lists the files of each component while a review runs, and the files left out with the reason (binary file, lockfile, file budget), so what is reviewed can be checked against the changed files.
- Reviews leave out binary files (images, archives), which cannot be read as text, instead of failing on them. A changed dependency lockfile (`uv.lock`, `package-lock.json`, `Cargo.lock` and others) is reviewed by its changed entries only, the added or updated packages and their sources; **Review all** leaves lockfiles out.
- The **Model** list moved into the dashboard toolbar, next to the review buttons, so you can choose the Copilot model for reviews, summaries, commit messages and fixes from any view, including Uncommitted changes.
- **Compare branches** also lists tags, newest version first, so the changes since a release (for example `1.12.0` → `main`) are two picks, labelled with the tag's name. Picking the same branch or tag twice says so in the dialog instead of a pop-up.

### Removed

- The **◈ Release › Load range** button. Compare a release tag with the branch from **Compare branches** instead.

## [2.0.0] - 2026-10-07

### Added

- **Write with Copilot** in the commit dialog: Copilot writes the commit message for the selected files (the staged part, when that is what you commit), following the repository's own commit convention from AGENTS.md, CLAUDE.md, CONTRIBUTING.md or a commitlint config, or Conventional Commits when it has none. The message goes into the dialog for you to edit; a draft you had is one Undo away. It asks before sending code, and shares the review's "Always allow" per repository.
- **Uncommitted changes** in every repository's history: a row above the newest commit with its counts (staged, modified, new, conflicted). Selecting it shows each changed file with its **Staged** or **Unstaged** diff, and **Commit…** and **Review changes** for exactly those changes. With local changes and no commit picked, the dashboard opens on them instead of the newest commit.
- Local changes stay current while you edit: saving, creating or deleting files, and staging with Git, refresh the uncommitted changes and the sidebar's change counts about a second later (`repositoryManager.liveChanges`, on by default). Changes only to files Git ignores, such as build output, do not refresh.

## [1.12.0] - 2026-10-07

### Added

- **Review changes**: review your local changes before committing, staged and unstaged changes and new files (not those `.gitignore` excludes). The review reads a snapshot taken when it starts; nothing is committed, staged or changed, and the same changes reviewed again reuse the earlier review's results and decisions. Auto-fix stays for committed reviews, since it would write over files you are editing. (#59)
- **Push after commit**: a checkbox in the commit dialog pushes the branch once the commit is created, and is remembered per repository. A failed push keeps the commit and says only the push failed.
- Each repository in the sidebar shows its local changes by kind: **S** staged, **M** modified, **U** untracked, **C** conflicted, with the counts spelled out on hover.

### Changed

- A selected file that was staged and then changed again asks whether to commit **only the staged part** or **the whole file**, instead of always committing the whole file.
- The commit preview's toggle is now **Staged diff / Unstaged diff**, with both always shown; it switches the preview and never stages or unstages anything.
- Push uses the branch's own remote, and on a detached HEAD says to check out a branch instead of showing a Git error.
- At narrow widths the comparison status shortens with an ellipsis, full text on hover, instead of leaving the screen.

### Fixed

- A commit that failed (for example, rejected by a hook) left the selected files staged; your staging is now left exactly as it was.
- Committing selected files during a paused merge is refused, instead of recording an incomplete merge.
- Untracked files in a new folder are counted one by one.

## [1.11.0] - 2026-10-07

### Changed

- Reviews open in their own **Repository Review** editor tab, beside the dashboard. **Review commit**, **Review branch**, **Review all** and **Clean code** sit next to **Load range**, followed by a **Review ↗** button that opens the tab. A review keeps running when you close the tab, and the button shows its progress, then its number of blocking items. The tab follows the repository selected in the dashboard, and evidence still opens the cited line in the dashboard's diff.
- A submodule detached at the commit the parent records is shown as **pinned** (grey) and counts as aligned, since that is how `git submodule update` leaves it. **detached** and **drift** now warn only when a repository is off the recorded commit or on another branch.
- Repository badges and the review buttons explain themselves on hover; reviews say that uncommitted and untracked files are not reviewed, and the Review tab says so when the repository has uncommitted changes.
- The review header names the model that reviewed (its exact id on hover), and the report shows both.
- **Failed checks** are listed once per reason, with what to do (for example, choose a model with a larger context), and **Retry failed** runs the review again for those parts only; parts that passed are reused. A **Review log** shows each step and failure with its time, and the report lists failed checks by reason.
- A finding dismissed, or marked Needs fix, in an earlier review of the same repository keeps that decision when a new review reports it on the same code, even in other words, labelled **earlier review**. One marked Fixed and reported again on unchanged code is marked Needs fix, as **Reported again after Fixed**.

### Fixed

- The package's repository link pointed to the project's old name; it now points to Eurus7895/Repository-Manager.
- A long finding title widened its row past the panel and hid its file, line and status.
- A saved review with many skipped files could lose its failed checks; they are now kept first.

## [1.10.0] - 2026-10-06

### Added

- **Reviews continue where they stopped.** Each finished component is saved, so running the same review again asks Copilot only for the rest, after a Cancel, a closed VS Code or a model error. Cancel keeps what finished: the stopped review is shown and saved with how far it got, and **Continue review** picks it up. Saved results are reused only with the same model and review instructions, and kept for 30 days.
- **Review skills**: checklists Copilot gets with the files they match, for injection, authentication and sessions, secrets and cryptography, CI/CD, cloud and infrastructure as code, Python, JavaScript/TypeScript, C and C++ and clean code, based on public standards (CWE Top 25, OWASP ASVS, Microsoft SDL, SEI CERT, OpenSSF Scorecard, the AWS Security Pillar, Google's code review guide). They turn on by file type, can be turned off, and you can import your own from a Markdown file. The report lists the skills each component got.
- **Clean code** checkbox: reviews also report maintainability (complexity, duplication, naming, error handling, dead code, tests) in a **Code quality** section that never blocks a review.
- **To verify**: what the model could not see from the reviewed files (callers, CI settings, external services), as a short list to check by hand.

### Changed

- Findings are one line each (severity, title, file and line) and open to their details; **Expand all** opens every one. Their text and labels have stronger contrast, and `code` in them is shown as code.
- A dismissed or fixed finding stays where it was, folded with its state and an **Undo**, instead of moving to the end of the list.
- Coverage says what happened to the files: fully reviewed, partly reviewed (lockfiles, images, diagrams and test inputs counted apart), not reviewed, failed checks. Partly read files are no longer called skipped.
- The README is short: features, install, settings and development; how a review works is in `docs/security-compliance-review-engine.md`.
- Limitations no longer repeat which files were in scope, that they contain no sinks, or that a file was not read. Each note stays whole instead of being cut into sentences, and file names keep their case.

### Removed

- The repository no longer carries a stale 1.1.0 VSIX; get the VSIX from the GitHub release.

### Fixed

- Dismissing a finding that a proposed fix covered left an error box that could not be closed. Its files now leave the proposal and the rest can still be applied; when nothing is left, the proposal closes with a note you can close.

## [1.9.1] - 2026-10-05

### Changed

- Reviews are split by what they cover, so no two buttons share a name:
  - **Review commit** (the toolbar above the changed files, formerly Review changes) reviews the selected commit or the loaded comparison.
  - **Review branch** (new, at the top) reviews what the current branch adds since it left the default branch, as a pull request shows it.
  - **Review all** (at the top, formerly ◈ Release › Review branch) reviews every committed file at the tip of the current branch.
- The toolbar no longer has its own Review branch, which reviewed every file at the selected commit under the same name as the one at the top.
- Tooltips say that reviews read committed files only.
- Repositories, branches, tags, remotes and stashes moved from the dashboard tab to VS Code's Side Bar. Select the Repository Manager icon in the Activity Bar to show them; the dashboard opens next to it and uses the whole editor for history and changes. Closing the dashboard leaves the Side Bar with an **Open Repository Manager** button.

### Fixed

- Deleting a branch that also exists on origin asks in one VS Code dialog whether to delete the local branch only or origin's as well. The question used to be a browser dialog inside the dashboard, which VS Code may not show, so the remote branch could not be deleted from there.

## [1.9.0] - 2026-10-04

### Changed

- The dashboard follows the VS Code colour theme: light, dark and high-contrast themes get their own colours instead of the fixed dark palette.
- Review results separate findings from **Review gaps** (no policy, an unresolved rule, incomplete coverage): the banner counts each ("3 findings · 2 review gaps"), and the advisory note appears once, at the end.
- The Review tab has more room: the commit header and summary toolbar give way to it, and **Expand** hides the history for the whole review.
- Ctrl+click (Cmd+click) or Shift+click a history row to pick it for a comparison, as in Git Graph.
- The Model menu loads its list when you open it, so the Load models button is gone; the list ends with **Reload model list**.
- **Sync** is now **Align**, matching the "aligned" count of linked repositories and no longer reading like VS Code's Sync (pull and push).
- Switching repository or filters keeps the current history dimmed until the new one arrives, instead of flashing a loading message; scrolling to the end loads more history.
- One toolbar for what the dashboard shows: **Summarize changes**, **Review changes** and **Review branch** now sit together above the changed files and act on the selected commit or the loaded comparison. The comparison status next to the search only names the range, so it no longer pushes the search box off screen.
- **◈ Release › Load range** replaces Release › Summarize changes, which had the same name as the toolbar button but did something else. It loads the changes since the latest release tag on the current branch; summarize or review them from the toolbar.

### Added

- **Auto-fix progress**: while Copilot proposes a fix, the Review tab shows each step (checking the cited files, sending the findings and files, receiving the edits with how much has arrived, checking the edits) and the elapsed time.
- **Apply all or Apply selected**: each proposed file lists the findings it fixes and has a checkbox. Apply every file, or untick some and apply the rest; files you leave out stay proposed.
- **Fixed** findings: once its fix is applied, a finding moves to a **Fixed** section and out of "to fix" and readiness. You can also mark a finding Fixed by hand. The report and saved reviews record it.

### Fixed

- Reviews no longer lose whole components to model hiccups. A reply with text around its JSON is read anyway, and an unreadable reply gets one more try. A tool the model may not use (such as reading a diff in a branch review) is reported back to the model instead of failing every file in the component. When the model runs out of tool calls, it is asked for its result from what it has read.
- Long files are no longer listed as skipped after the first 100 lines. Each file now sends up to 400 lines at first, a file the model reads to the end counts as reviewed, and the rest say how much was read (for example "Partly reviewed: the model saw 400 of 2,315 lines").
- History search finds commits anywhere in the history. It used to look only at the newest 2,000 commits and show no result for older matches.
- The dashboard opens faster: on a repository with 20,000 commits and 8 submodules, the history appeared after about 1.5 s and now after about 0.4 s. The repository list needs 13 Git processes instead of 64, they run in parallel, and opening no longer loads the history, branches and commit details twice.
- **Load more** stays fast: each click adds its rows instead of redrawing the whole list, so it no longer gets slower with every page (at 2,000 rows, about 0.4 s instead of 1.7 s).
- A submodule that is not initialized is shown as uninitialized. It used to show the parent repository's branch, commit and changes.
- The parent repository is marked modified when its own files change or a submodule moves to another commit, but no longer when a submodule only has uncommitted edits; that submodule's own row shows them.

## [1.8.0] - 2026-10-02

### Added

- **Past reviews**: every completed review is saved with your triage, so you can check it later, even after restarting VS Code. The Review tab lists each repository's last 20 reviews with date, range, the exact commits reviewed, readiness and counts. Open one to see its findings, export it, or fix it; delete the ones you no longer need. Reviews are kept in VS Code's workspace state on this machine, never in the repository.

### Changed

- **◈ Release › Summarize changes** replaces Release › Review changes. It loads the changes since the latest release tag on the current branch into the dashboard and summarizes them with Copilot. To security-review that diff, choose **Review changes** next to the loaded range. **Review branch** still reviews every file on the current branch.

### Fixed

- The latest release tag is found by version number when tags with and without a `v` prefix are mixed. Before, `v1.9.0` was picked over a newer `1.10.0`.

## [1.7.2] - 2026-10-02

### Fixed

- When your branch is behind its configured upstream (for example `origin/<branch>`), the history graph draws them as one straight line in the first column, as Git Graph does, instead of putting the upstream's newer commits in a separate column that curves into your branch. An upstream that has diverged from your branch still gets its own column.
- The history columns settle at once when the dashboard gets narrower, for example after moving it to a new window. They used to take about a second to shrink step by step.

## [1.7.1] - 2026-10-02

### Fixed

- Review results no longer repeat the same limitation for every component reviewed. Notes that the report already gives once are left out: which files were in scope, that no policy was configured, that content was truncated, or that no flaw was found. The notes that remain are specific to the code, such as behavior that depends on callers that weren't reviewed.

## [1.7.0] - 2026-10-02

### Added

- **Fix with Copilot** after a review: mark findings **Needs fix**, and Copilot proposes edits to the files they cite. The proposed diff appears in the Review tab, and nothing is written until you choose **Apply to working tree**. Applying never stages or commits. Auto-fix needs the reviewed commit checked out and the cited files free of local or unsaved changes, and it checks this again just before writing.
- Triage review findings: mark each one **Needs fix** or **Dismiss** (false positive, accepted risk, or not applicable). Dismissed findings move to their own section and no longer count toward readiness, so a dismissed verified high stops blocking; the exported report lists them with the reason.
- Review progress: a progress bar, the component being reviewed (for example "Component 2 of 3 · Analyzing"), files done, candidate findings, elapsed time, and a checklist of every component.
- The sidebar branch list is a folder tree: `feature/a` and `feature/b` sit under **feature**. Folders collapse; the one holding the checked-out branch stays open.

### Changed

- **Review whole** is now **Review branch**; the Review tab and the report say **Branch: main**.
- A review runs in the background: switch repository, workspace folder or tab, and browse commits, while it continues. The Review tab shows its progress as a percentage, and the header names the reviewed repository when you are looking at another one. Clicking a commit shows its changes. Only starting a second review waits until the first finishes or is cancelled. Switching workspace folders no longer cancels a review.
- History graph, Git Graph style: the checked-out branch stays in the first column with a ring on HEAD, and every branch keeps one column and one colour from its tip until it merges. A branch started from another branch's commit curves into it instead of leaving a dangling line.

## [1.6.0] - 2026-09-29

### Added

- Switch the dashboard between the parent repository and linked repositories from a Repositories list that shows each repository's branch, status, ahead/behind counts, drift from the parent branch, and whether it has moved off the commit the parent records.
- Reset a single linked repository to the commit the parent records from its row in the Repositories list, after a confirmation that explains the resulting detached HEAD. It resets only the commit you confirmed and needs no network when that commit is already local.
- Show old and new file line numbers in commit and working-tree diffs.
- Fetch all repositories in the background every `repositoryManager.autoFetchInterval` minutes (default 5) while the dashboard is visible, so ahead/behind counts stay current. Background fetches never prune; only the Fetch button removes deleted remote branches. The existing `repositoryManager.autoFetch` setting, which previously had no effect, turns this on or off.
- Run a security and compliance review with GitHub Copilot from the dashboard. Every entry point has **Review changes** (the diff) and **Review whole** (every file): a Base/Target selection, a branch comparison, the history menu, and **◈ Release** (since the latest release tag, or the whole current branch). One click starts the review, with no dialog. Results open in a Review tab, headed **Diff: …** or **Whole: …**, with findings, policy results, coverage and limitations; evidence links jump to the cited line in the diff.
- Reviews report readiness: blocked (verified critical or high findings, policy violations), needs attention, or no blocking findings. Copy or save the report as Markdown.
- Consent before sending code to Copilot is asked once per repository with **Always allow for this repository**; **Repository Manager: Forget Review Permissions** undoes it for chosen repositories, and the `repositoryManager.review.confirmBeforeSending` setting asks every time.
- Add `npm run test:ui`, which renders the dashboard in headless Chromium against a fixture workspace and writes screenshots to `ui-snapshots/`.

### Changed

- Hide Git's `diff --git`, `index`, `---`, and `+++` header lines in diffs; the panel title already names the file.
- Dialogs close on Escape (an open dropdown closes first), move focus inside when they open, keep Tab within the dialog, and return focus to the button that opened them. They are announced as modal dialogs to screen readers.
- The history context menu shows Continue rebase and Abort rebase only while a rebase is paused.
- At narrow editor widths the history keeps a readable Message column (Author and Date shrink first), ref labels stay on one line and truncate, the Refresh, Fetch, Pull, Push, and Sync buttons and the Include remotes toggle stay visible, and repository badges move under the repository name in a narrow sidebar.
- Publishing a release whose tag is newer than `package.json` now packages the VSIX with the tag's version and attaches it, instead of failing and attaching nothing (this is what left 1.5.0 without a VSIX). A tag older than `package.json` is still refused.

### Removed

- Remove the unreachable repository selection bar; branch creation already selects repositories in its own dialog.
- Remove the unreachable code left from the old repository cards: the inline branch panels, the checkout-branch and checkout-commit dialogs, the rebase marker, and about 630 lines of unused CSS.

### Fixed

- Choosing another workspace folder now loads its history, branches, and repositories immediately instead of after Refresh.
- The header Sync button now reloads the history of the repositories it moved.
- Re-select all available repositories when opening New branch after creating a branch from a history commit.
- Pull refuses a detached HEAD instead of merging the remote default branch into it.
- Pull uses the branch's configured upstream, so branches tracking a differently named remote branch can be pulled.
- A pull that stops on conflicts now says a merge or rebase is in progress; diverged branches and other failures report the reason instead of fetch output.
- Ahead/behind counts compare against the branch's upstream, matching what Pull and Push use.
- The Pull, Push, and Fetch buttons always leave their busy state and keep their own label in the tooltip.

## [1.5.0] - 2026-09-25

### Added

- Right-click commit history actions to copy commit details, checkout a commit, create a branch or annotated tag, cherry-pick, revert, and merge.
- Rebase the current branch onto a selected commit, reset it (soft, mixed, or hard), or drop an unpublished commit, with confirmation, backup branches for hard reset and drop, and rebase continue/abort actions.
- Analyze large changes in bounded AI Change Summary batches with validated evidence and progress for each part.

### Fixed

- Refresh dashboard history after Git actions change commits or refs, including after resolving conflicts.
- Allow a summary with an invalid batch intent to be retried instead of caching incomplete output.

## [1.4.0] - 2026-09-25

### Added

- Select an available GitHub Copilot model when generating an AI Change Summary.
- Restore the summary for the selected model when switching between models or commits.

## [1.1.0] - 2026-09-21

### Added

- Parent repository support in the dashboard and coordinated branch workflows.
- Parent repository selection for branch creation and deletion quick actions.
- One-click **Sync Versions** action for all linked repositories.
- Multi-root workspace selection and repository refresh when switching folders.
- Searchable branch lists with local and remote indicators.
- Branch filtering by repository name, path, and branch name.
- Checkout, pull, push, branch deletion, and pull-request actions from the repository view.
- Commit checkout and comparison with the commit recorded by the parent repository.
- Rebase-state tracking to reduce accidental synchronization during rebase work.
- Repository history with paginated commit loading, branch filtering, remote inclusion, and search.
- Commit inspection with changed-file navigation and per-file patches.
- Sidebar reference browsing for branches, tags, remotes, and stashes.
- Workspace alignment cards that compare every repository with the active target branch and surface drift or conflicts.
- Resizable history/diff and changed-files/diff split panes with persisted panel sizes.
- Accessible graph-node selection for comparing any two history commits, with explicit Base/Target markers and a dedicated branch comparison workflow.
- Expandable tag, remote, and stash details in the dashboard sidebar.

### Changed

- Repositioned the extension as **Repository Manager**, with repository and branch workflow management as its primary purpose.
- Reduced submodule-specific terminology in the main product description and documentation. Git submodules remain the supported linked-repository mechanism.
- Extended branch hierarchy rules:
  - `dev` can create `feature/` and `release/` branches.
  - `feature` can create `feature/` and `task/` branches.
  - `task` can create `task/` branches.
  - Unknown branch types can use any supported prefix.
- Improved repository row and branch-list layouts for stable sizing and clearer current-branch highlighting.
- Redesigned the webview as a desktop Git dashboard with a command bar, repository sidebar, history table, commit summary, changed-file list, and diff viewer.
- Removed the duplicate Activity Bar `Repositories` and `Quick Actions` views so the editor dashboard is the only UI surface.
- Reintroduced the compact branch list inside the editor dashboard while keeping the removed Activity Bar tree views out of the extension.
- Synchronized the branch list with the history selector and highlighted the active history branch.
- Replaced the decorative single-line history graph with a continuous, topology-aware SVG graph that expands beyond five branch and merge lanes.
- Persisted branch, remote-inclusion, and search filters independently for each repository.
- Restored the active commit's parent diff whenever a comparison is cleared or reduced to one selected node.
- Hardened graph and toolbar layouts at narrow breakpoints and increased graph-node keyboard and pointer hit areas.
- Matched the dashboard command buttons to the approved HTML design with compact outlined icons, counters, spacing, and separators.
- Unified commit, merge, release, and branch comparisons around an explicit base-to-target diff range.
- Reworked the dashboard visual system from the approved design: compact branded header, repository filter, status-aware repository rows, denser history graph, commit inspector, diff styling, and branch workflow modal.
- Restored the Repository Manager Activity Bar icon as a single dashboard launcher without bringing back the removed repository and quick-action trees.
- Replaced the extension artwork with the Repository Manager graph icon and added a monochrome Activity Bar variant.
- Updated the dashboard to treat the parent and linked repositories as one repository collection, including repository-wide statistics, search, selection, and branch workflows.
- Kept submodule terminology only for Git operations that specifically initialize, update, or stage submodule pointers.
- Restored branch delete actions after an optimistic checkout changes the current branch.
- Split the extension into command, handler, service, and webview modules for easier maintenance.
- Added dedicated read services for paginated history, commit details, file diffs, branches, tags, remotes, and stashes.
- Added typed dashboard request/response contracts so the redesigned UI can lazy-load repository data.
- Replaced shell-based Git execution with argument-safe process execution and workspace path validation.
- Renamed the extension package and publisher identifiers to `repository-manager`.
- Renamed commands and settings from `submoduleManager.*` to `repositoryManager.*`.
- Renamed the Activity Bar container and contributed view IDs to the Repository Manager namespace.
- Changed the packaged artifact name to `repository-manager-1.1.0.vsix`.

### Breaking

- VS Code treats Repository Manager as a new extension identity rather than an automatic update from Submodule Manager.
- Existing settings under `submoduleManager.*` must be migrated to `repositoryManager.*`.
- Keybindings or automation invoking `submoduleManager.*` commands must use `repositoryManager.*`.

### Fixed

- Branch lists not updating after asynchronous loading.
- Base-branch delivery failures by awaiting webview messages and retrying incomplete loads.
- Inconsistent branch tags and row sizing during filtering and checkout.
- Webview interaction failures caused by inline handlers and Content Security Policy constraints.
- Empty changed-file lists and patches for merge commits by comparing against the merge commit's first parent.
- TypeScript rebuilds accidentally reading generated declaration files from `out/`.
- Added backend parser, path-boundary, and live Git integration tests.

## [1.0.2] - 2026-02-24

### Added

- Branch-name filtering in the repository search field.

### Changed

- Reworked repository rows with a consistent CSS grid layout.
- Kept branch tags focused on local and remote state while using highlighting for the current branch.
- Excluded the generated `out/` directory from TypeScript compilation inputs.

### Fixed

- Repository cards changing size while branch filters were active.
- Merge-conflict remnants in the webview stylesheet.

## [1.0.1] - 2025-01-29

### Added
- **Branch Naming Tool**: New intelligent branch creation with auto-formatting
  - Input task title (e.g., "Design and Implement XML Parser Abstraction Class")
  - Auto-converts to kebab-case branch names
  - Optional ticket ID prefix (e.g., ECPT-15474)
  - Live preview of generated branch name

- **Branch Hierarchy Rules**: Enforced branch naming conventions based on base branch
  - From `main`/`master`: Can create `bugfix/`, `release/`, `dev/` branches
  - From `dev`: Can create `feature/` branches
  - From `feature`: Can create `task/` branches
  - Dynamic prefix options update based on selected base branch

- **Base Branch Selection**: Dropdown with available branches
  - Shows all local branches from the repository
  - Current branch selected by default
  - Displays branch type hints

- **Review Step After Branch Creation**: New confirmation modal
  - Shows success/failure status for each submodule
  - Displays the generated branch name
  - Option to push to remote after confirmation

- **Push to Remote**: Integrated push functionality
  - Push newly created branches directly from the review modal
  - Also available in the quick action command palette flow

### Changed
- Release branch prefix changed from `Release/` to lowercase `release/`
  - Example: `release/HexOGen_10.54.0`
- Base branch input changed from text field to dropdown selector
- Quick action "Create Branch" command now follows the same workflow:
  - Step-by-step guided flow with prefix selection
  - Branch hierarchy enforcement
  - Push option after creation

### Branch Naming Conventions
- **bugfix/feature/task**: `{prefix}/{ticket-id}-{kebab-case-title}`
  - Example: `feature/ECPT-15474-design-and-implement-xml-parser`
- **release**: `release/{ProductName}_{version}`
  - Example: `release/HexOGen_10.54.0`
- **dev**: `dev/{kebab-case-name}`
  - Example: `dev/sprint-42`

---

## [1.0.0] - 2024-01-26

### Added
- Modern webview dashboard with real-time submodule status
- Visual status cards for each submodule showing:
  - Current branch and commit
  - Status (clean, modified, uninitialized, detached, conflict)
  - Ahead/behind remote counts
- Branch creation across multiple submodules simultaneously
- Quick actions for individual submodules:
  - Checkout branch
  - Pull changes
  - Push changes
  - Create pull request (opens GitHub)
  - Open in Explorer
  - Stage submodule changes
- Tree view sidebar with:
  - Collapsible submodule list
  - Quick actions panel
- Version synchronization to configured branches
- Search and filter submodules
- Bulk selection for batch operations
- GitHub PR integration
- Configurable settings:
  - Default branch name
  - Auto-fetch on panel open
  - Notification preferences
  - GitHub token for API access
- Keyboard shortcuts:
  - `Ctrl+Shift+G M` - Open manager panel
  - `Ctrl+Shift+G R` - Refresh submodules
- File system watcher for auto-refresh when .gitmodules changes

### Technical
- TypeScript implementation
- Webview with VS Code theme integration
- CSP-compliant security
- Efficient git operations with proper error handling
