# Plan 23 — Remove the requirement steps from Agent Studio

Status: implemented
Date: 2026-12-05
Branch: `refactor/studio-remove-requirement-steps`
Baseline: `main` at `679059687ae0640ea042c0d52d08ccdac3977c46` (after #202, not yet released as 3.15.0)
Target: `src/studio/steps.ts`, `src/studio/requirementReader.ts`, `src/studio/chatPlanner.ts`, `src/studio/workflow.ts`,
`resources/studio/samples/`, tests, `docs/agent-studio.md`, `.github/skills/verify-repository-manager/references/features/studio.md`,
`CHANGELOG.md`, `package.json`

## Goal

The user decided on 2026-12-05: "xoá luôn step requirements trong studio". #202 removed the Requirements sidebar and
the clarification editor but kept Studio's `docs.requirements` and `requirements.compare` steps and the
`analyze-requirements` sample. The extension is to keep the history graph and Agent Studio, with nothing about
requirements left.

**Minimum value:** no step, sample, planner text, doc or test in Studio reads, compares or mentions requirement
documents; Studio's other steps, the editor, runs, chat and the history graph work as before.

## Decisions

1. **Remove both steps.** `docs.requirements` and `requirements.compare` leave the step registry, with their
   definitions, `planning` lines and helpers. `src/studio/requirementReader.ts` is deleted; anything else in it that
   another module still needs (for example the `git` helper) moves to where it is used, or is deleted when unused.
2. **A workflow that still uses them says why.** `validateWorkflow` reports a node of either type with: `"<type>" was
   removed in 3.15.0: Agent Studio no longer reads requirement documents. Replace this step, for example with a
   prompt step on the files.` instead of the generic unknown-type message. Nothing else changes for old files: they
   open in the editor with that problem, and Run stays refused as for any invalid workflow. Saved runs of such
   workflows stay readable in the Runs view; Retry/Skip of a removed step is refused by the existing checks.
3. **A new sample replaces `analyze-requirements`.** `resources/studio/samples/release-notes.workflow.json`, 5 steps,
   using only remaining steps, for example: an input with the changes (text or file), a `prompt` step that groups
   them, a `prompt` step that drafts the notes, a `gate` ("Do the notes read right?"), and `file.write` to
   `RELEASE_NOTES.md` (path as an input with that default). It must validate with no problems. Tests and screenshots
   that used the old sample move to it (the editor UI test checks its subtitle and steps).
4. **Planner text.** In `chatPlanner.ts`:
   - the system rule that names `docs.requirements` is reworded without it ("a goal that creates or changes code
     needs code steps; a prompt step only answers");
   - example (b) (requirements since v1.2) is replaced by one with remaining steps, for example "explain how the
     auth module works for new contributors": a `prompt` step on the attached folder, then `file.write` to
     `docs/auth.md`; criterion: `docs/auth.md` exists and names the module's entry points.
   - Plan 9's tests that used a `docs.requirements` plan as the "wrong plan for a coding goal" use a prompt-only plan
     instead; the repair and warning behaviour stays the same.
5. **Docs.** `docs/agent-studio.md` and the verify skill's `studio.md` no longer describe the two steps or the old
   sample; the step list becomes prompt, file.write, gate and code. `CHANGELOG.md`: one more line under the existing
   `## [3.15.0]` → `### Removed` (3.15.0 is not released yet; keep the version). Update the existing Removed line so it
   no longer says Studio still reads and compares requirements.
6. **Tests removed with the code.** `src/test/studioRequirementsParserSmoke.js` is deleted and taken out of
   `package.json`'s `test` script. Requirement fixtures used only by it go too. Engine and chat tests that exercised
   these steps either move to remaining steps (when they test the engine, not the steps) or are deleted (when they
   test only the removed steps); list each.

## Out of scope

- The history graph, dashboard and review features.
- The workflow input type `repository` (repository and revision): it stays, even if no sample uses it now.

## Acceptance criteria

- [ ] `rg -n "docs\.requirements|requirements\.compare|requirementReader|analyze-requirements|requirementsIn" src resources docs/agent-studio.md .github package.json README.md`
      prints nothing (plans under `docs/plans/` may keep their history).
- [ ] **Old workflow.** A workflow with a `docs.requirements` node gets exactly the Decision 2 message from
      `validateWorkflow`; **failing first**: on the baseline it gets no problem.
- [ ] **New sample.** `release-notes.workflow.json` validates with no problems, runs end to end in
      `studioEngineSmoke.js` with a scripted model and an approved gate, and writes `RELEASE_NOTES.md`; the Run
      Workflow picker lists it (samples folder) and no longer lists `analyze-requirements`.
- [ ] **Planner.** The prompt names no removed step; examples (a)–(d) still hold the plan 9 checks (lengths, folder
      variants); the coding-goal repair test still fails first with `asksForCode` forced false.
- [ ] **Editor UI.** `studioEditorUi.js` opens the new sample; screenshots 30–34 re-taken and listed.
- [ ] `npm run lint`, `npm test`, `npm run test:ui` (twice) and `npm run package` pass; the VSIX lists no
      `requirements` file under `resources/` or `out/studio/`.
- [ ] Commit identity check prints one line.

**Unverified until run in VS Code:** opening an existing workflow file that used the removed steps.

## Risks

| Risk | Handling |
| --- | --- |
| Users with workflows using the removed steps | Decision 2's message names the release and a replacement; CHANGELOG says it |
| Engine tests lose coverage of `forEach`, fan-in edges or the Git revision input that the old sample exercised | Move those tests to remaining steps or synthetic test steps; report what moved |
| Screenshots change widely | Only Studio editor/chat screenshots should change; list them |

## Open questions

None.

## Implementation notes

- The acceptance `rg` cannot print nothing: Decision 2 needs the two removed type names in
  `src/studio/workflow.ts` (`REMOVED_STEPS`), and the tests for that message name them too
  (`studioEngineSmoke.js`, `workflowEditSmoke.js`). Those are the only matches.
- The new sample has three prompt steps (group, draft, check), the gate and `file.write`. It has no
  `forEach` and no edge condition, so `studioEngineSmoke.js` covers loops, fan-in, an edge
  condition and a repository input on synthetic prompt steps.
- The planner's base prompt changed, so the fixed prompt hash in `studioChatSmoke.js` was re-taken.
- Decision 2 said Retry and Skip of a removed step are refused by the existing checks. They are not:
  Retry reopens the run and it fails again with "Unknown step type"; Skip is refused only when a
  later step reads the step's output. No host code checks the step type. Both are tested at the
  engine as they behave; no check was added.
