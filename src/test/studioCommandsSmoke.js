// The Studio's VS Code commands with a scripted vscode: Run Workflow… stops at the gate, and Show
// Workflow Runs takes a waiting run up again (after closing the dialog, or a restart).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'repository-manager-studio-commands-'));
const workspace = path.join(base, 'workspace');
fs.mkdirSync(path.join(workspace, '.repository-manager', 'workflows'), { recursive: true });
fs.writeFileSync(path.join(workspace, '.repository-manager', 'workflows', 'note.workflow.json'), JSON.stringify({
  schema: 'repository-manager/workflow@1', id: 'note', version: '1.0.0', title: 'Write a note',
  inputs: { text: { type: 'string', title: 'Text' } },
  nodes: [{ id: 'write', type: 'file.write', with: { path: 'notes/note.txt', content: '${inputs.text}' } }]
}));

const commands = new Map();
const asked = [];
const shown = [];
const reported = [];
let progressHook;
const answers = { quickPick: [], warning: [], info: [], input: [], save: [], open: [], error: [] };
const fakeVscode = {
  commands: { registerCommand: (id, run) => { commands.set(id, run); return { dispose() {} }; } },
  window: {
    showQuickPick: async items => { const pick = answers.quickPick.shift(); return items.find(pick); },
    showInputBox: async () => answers.input.shift(),
    showSaveDialog: async () => answers.save.shift(),
    showOpenDialog: async () => answers.open.shift(),
    showWarningMessage: async (message, options) => {
      asked.push(['warning', message, options.detail]);
      const answer = answers.warning.shift();
      return typeof answer === 'function' ? answer() : answer;
    },
    showInformationMessage: (message, ...rest) => {
      asked.push(['info', message]);
      const answer = answers.info.shift();
      return Promise.resolve(typeof answer === 'function' ? answer(rest) : answer);
    },
    showErrorMessage: (message, ...rest) => {
      const options = rest.find(item => item && typeof item === 'object');
      const buttons = rest.filter(item => typeof item === 'string');
      asked.push(['error', message, options && options.detail, buttons]);
      const answer = answers.error.shift();
      return Promise.resolve(typeof answer === 'function' ? answer(buttons) : answer);
    },
    withProgress: async (_options, task) => task({ report: value => { reported.push(value.message); progressHook?.(value.message); } }, { isCancellationRequested: false }),
    showTextDocument: async document => { shown.push(document); },
    registerCustomEditorProvider: (viewType) => { commands.set(`editor:${viewType}`, true); return { dispose() {} }; }
  },
  workspace: { openTextDocument: async () => ({}) },
  ProgressLocation: { Notification: 15 },
  CancellationTokenSource: class { constructor() { this.token = { isCancellationRequested: false }; } cancel() {} dispose() {} },
  Uri: { file: fsPath => ({ fsPath }) }
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return fakeVscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { registerStudio } = require('../../out/studio/studioCommands.js');
Module._load = originalLoad;

const context = () => ({
  subscriptions: [],
  globalStorageUri: { fsPath: path.join(base, 'global') },
  storageUri: { fsPath: path.join(base, 'storage') },
  extensionUri: { fsPath: path.join(__dirname, '../..') },
  globalState: { get: () => undefined },
  extension: { packageJSON: { version: '3.3.0' } }
});

async function main() {
  try {
    // A run left running when VS Code closed (#140), found at start; a run started right away waits
    // for that recovery, so it is never taken for an interrupted one.
    const { RunStore } = require('../../out/studio/engine.js');
    const runs = new RunStore(path.join(base, 'storage', 'studio', 'runs'));
    await runs.save({ id: 'left-running', workflow: { id: 'note', version: '1.0.0', title: 'Write a note', hash: 'h' }, startedAt: '2026-11-01T00:00:00Z',
      updatedAt: '', status: 'running', inputs: {}, nodes: { write: { status: 'pending' } }, approvals: {} });
    registerStudio(context(), workspace);
    const note = path.join(workspace, 'notes', 'note.txt');

    // Run Workflow…: pick, input, consent; at the gate the dialog is closed, so the run waits.
    answers.quickPick.push(item => item.label === 'note');
    answers.input.push('hello');
    answers.info.push('Run');
    answers.warning.push(undefined);
    await commands.get('repositoryManager.studio.runWorkflow')();
    const gate = asked.find(entry => entry[0] === 'warning');
    assert.deepEqual(gate.slice(0, 2), ['warning', 'Write a file: write']);
    assert.match(gate[2], /^Create notes\/note\.txt \(5 characters\):\n\nhello$/);
    assert.equal((await runs.load('left-running')).status, 'failed');
    const started = (await runs.list()).find(item => item.id !== 'left-running');
    assert.equal(started.status, 'waiting', 'the new run was taken for an interrupted one');
    assert.equal(fs.existsSync(note), false, 'written before approval');

    // A restart: the commands are registered again, and Show Workflow Runs asks again, then goes on.
    commands.clear();
    asked.length = 0;
    registerStudio(context(), workspace);
    answers.quickPick.push(item => item.run.status === 'waiting');
    answers.warning.push('Approve');
    await commands.get('repositoryManager.studio.showRuns')();
    assert.equal(asked.filter(entry => entry[0] === 'warning').length, 1, 'the waiting run did not ask again');
    assert.equal(fs.readFileSync(note, 'utf8'), 'hello');
    assert.ok(asked.some(entry => entry[0] === 'info' && entry[1] === 'Write a note: done.'));

    // Stop Run at the gate: stopped, nothing written.
    fs.rmSync(path.join(workspace, 'notes'), { recursive: true });
    asked.length = 0;
    answers.quickPick.push(item => item.label === 'note');
    answers.input.push('again');
    answers.info.push('Run');
    answers.warning.push('Stop Run');
    await commands.get('repositoryManager.studio.runWorkflow')();
    assert.equal(fs.existsSync(note), false);
    assert.ok(asked.some(entry => entry[0] === 'info' && /^Write a note stopped: Not approved at "write"\./.test(entry[1])));
    // A finished run returns while its "done." notification is still open (the chat is unlocked by run()
    // returning), and Open Result, clicked later, opens that run's file.
    fs.rmSync(path.join(workspace, 'notes'), { recursive: true, force: true });
    asked.length = 0;
    shown.length = 0;
    let clickOpen;
    answers.quickPick.push(item => item.label === 'note');
    answers.input.push('left open');
    answers.info.push('Run');
    answers.info.push(() => new Promise(resolve => { clickOpen = resolve; }));
    answers.warning.push('Approve');
    const timeout = new Promise(resolve => setTimeout(() => resolve('timeout'), 2000));
    const finished = commands.get('repositoryManager.studio.runWorkflow')().then(() => 'returned');
    assert.equal(await Promise.race([finished, timeout]), 'returned', 'the run waited for its "done." notification to be answered');
    assert.ok(asked.some(entry => entry[0] === 'info' && entry[1] === 'Write a note: done.'));
    assert.equal(shown.length, 0, 'Open Result opened before it was clicked');
    clickOpen('Open Result');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(shown.length, 1);
    assert.equal(shown[0].fsPath, note);
    assert.equal(fs.readFileSync(note, 'utf8'), 'left open');
    // The editor's Run gives the file: no pick, the same inputs, consent and gate.
    fs.rmSync(path.join(workspace, 'notes'), { recursive: true, force: true });
    asked.length = 0;
    answers.input.push('from the editor');
    answers.info.push('Run');
    answers.warning.push('Approve');
    await commands.get('repositoryManager.studio.runWorkflow')({ fsPath: path.join(workspace, '.repository-manager', 'workflows', 'note.workflow.json') });
    assert.equal(fs.readFileSync(note, 'utf8'), 'from the editor');

    // Sharing (phase 3). Export writes the workflow with the requirements read from it.
    const library = path.join(base, 'global', 'studio', 'workflows');
    const exported = path.join(base, 'shared', 'note.workflow.json');
    fs.mkdirSync(path.dirname(exported), { recursive: true });
    asked.length = 0;
    answers.quickPick.push(item => item.label === 'note');
    answers.save.push({ fsPath: exported });
    await commands.get('repositoryManager.studio.exportWorkflow')();
    const shared = JSON.parse(fs.readFileSync(exported, 'utf8'));
    assert.deepEqual(shared.requires, { extension: '>=3.3.0', steps: ['file.write'], models: [], skills: [], scripts: [] });
    assert.equal(shared.title, 'Write a note', 'export changed the workflow');
    // Cancelling the save dialog writes nothing.
    answers.quickPick.push(item => item.label === 'note');
    answers.save.push(undefined);
    await commands.get('repositoryManager.studio.exportWorkflow')();

    // Import says what it does and runs nothing; cancelling keeps the library empty.
    asked.length = 0;
    answers.quickPick.push(item => item === 'From a file…');
    answers.open.push([{ fsPath: exported }]);
    answers.warning.push(undefined);
    await commands.get('repositoryManager.studio.importWorkflow')();
    const question = asked.find(entry => entry[0] === 'warning');
    assert.equal(question[1], 'Import "Write a note" into your library?');
    assert.match(question[2], /When it runs, it:\n• .*\n• Asks you before write \(file\.write\) writes files\./);
    assert.match(question[2], /Importing runs nothing\./);
    assert.doesNotMatch(question[2], /did not match/, 'an exported file warned');
    assert.equal(fs.existsSync(path.join(library, 'note.workflow.json')), false, 'imported though cancelled');
    answers.quickPick.push(item => item === 'From a file…');
    answers.open.push([{ fsPath: exported }]);
    answers.warning.push('Import');
    await commands.get('repositoryManager.studio.importWorkflow')();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(library, 'note.workflow.json'), 'utf8')), shared);

    // A file whose requires was edited by hand: warned, the computed one kept. Same id, other
    // content: Keep Both imports it under a free id.
    const edited = path.join(base, 'shared', 'edited.workflow.json');
    fs.writeFileSync(edited, JSON.stringify({ ...shared, title: 'Write a note (edited)', about: { authors: ['Ana'], license: 'MIT', homepage: 'https://example.com/w' },
      requires: { ...shared.requires, steps: ['prompt'], scripts: ['test'] } }));
    asked.length = 0;
    answers.quickPick.push(item => item === 'From a file…');
    answers.open.push([{ fsPath: edited }]);
    answers.warning.push('Import', 'Keep Both');
    await commands.get('repositoryManager.studio.importWorkflow')();
    const [importQuestion, conflict] = asked.filter(entry => entry[0] === 'warning');
    assert.match(importQuestion[2], /^Write a note \(edited\) 1\.0\.0 by Ana · MIT\nhttps:\/\/example\.com\/w/);
    assert.match(importQuestion[2], /"requires\.steps" does not match the workflow; it uses file\.write; it does not use prompt\./);
    assert.match(importQuestion[2], /"requires\.scripts" does not match the workflow; it does not use test\./);
    assert.equal(conflict[1], 'Your library already has a workflow "note".');
    const both = JSON.parse(fs.readFileSync(path.join(library, 'note-2.workflow.json'), 'utf8'));
    assert.equal(both.id, 'note-2');
    assert.deepEqual(both.requires, shared.requires, 'the hand-edited requires was kept');
    assert.equal(JSON.parse(fs.readFileSync(path.join(library, 'note.workflow.json'), 'utf8')).title, 'Write a note', 'Keep Both replaced the first');

    // Keep Both while another window takes the same new id: the file is created exclusively, so this
    // import moves on to the next free id instead of overwriting the other one.
    const raced = path.join(base, 'shared', 'raced.workflow.json');
    fs.writeFileSync(raced, JSON.stringify({ ...shared, title: 'Write a note (raced)' }));
    answers.quickPick.push(item => item === 'From a file…');
    answers.open.push([{ fsPath: raced }]);
    answers.warning.push('Import', () => {
      fs.writeFileSync(path.join(library, 'note-3.workflow.json'), JSON.stringify({ ...shared, id: 'note-3', title: 'Other window' }));
      return 'Keep Both';
    });
    await commands.get('repositoryManager.studio.importWorkflow')();
    assert.equal(JSON.parse(fs.readFileSync(path.join(library, 'note-3.workflow.json'), 'utf8')).title, 'Other window', 'the other window\'s import was overwritten');
    const next = JSON.parse(fs.readFileSync(path.join(library, 'note-4.workflow.json'), 'utf8'));
    assert.deepEqual([next.id, next.title], ['note-4', 'Write a note (raced)']);

    // A newer extension's file says what is missing; a broken file is refused.
    const newer = path.join(base, 'shared', 'newer.workflow.json');
    fs.writeFileSync(newer, JSON.stringify({ ...shared, id: 'newer', requires: { ...shared.requires, extension: '>=9.1.0' } }));
    asked.length = 0;
    answers.quickPick.push(item => item === 'From a file…');
    answers.open.push([{ fsPath: newer }]);
    answers.warning.push(undefined);
    await commands.get('repositoryManager.studio.importWorkflow')();
    assert.match(asked.find(entry => entry[0] === 'warning')[2], /Missing here:\n• Repository Manager 9\.1\.0 or later \(this is 3\.3\.0\)\./);
    const broken = path.join(base, 'shared', 'broken.workflow.json');
    fs.writeFileSync(broken, '{"schema": "repository-manager/workflow@1"');
    asked.length = 0;
    answers.quickPick.push(item => item === 'From a file…');
    answers.open.push([{ fsPath: broken }]);
    await commands.get('repositoryManager.studio.importWorkflow')();
    assert.deepEqual(asked.map(entry => entry.slice(0, 2)), [['error', 'broken.workflow.json cannot be imported.']]);

    // From a URL: the same checks and question, with where it came from; then it runs.
    const fetchModule = require('../../out/studio/fetchShared.js');
    const realFetch = fetchModule.fetchSharedWorkflow;
    const served = JSON.stringify({ ...shared, id: 'from-url', title: 'Write a note (from a URL)' });
    const fetched = [];
    fetchModule.fetchSharedWorkflow = async address => { fetched.push(address); return { text: served, url: 'https://example.com/final/from-url.workflow.json' }; };
    asked.length = 0;
    answers.quickPick.push(item => item === 'From a URL…');
    answers.input.push('https://example.com/from-url.workflow.json');
    answers.warning.push('Import');
    await commands.get('repositoryManager.studio.importWorkflow')();
    assert.deepEqual(fetched, ['https://example.com/from-url.workflow.json']);
    const urlQuestion = asked.find(entry => entry[0] === 'warning');
    assert.match(urlQuestion[2], /^Write a note \(from a URL\) 1\.0\.0\nFrom https:\/\/example\.com\/final\/from-url\.workflow\.json\n/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(library, 'from-url.workflow.json'), 'utf8')).title, 'Write a note (from a URL)');
    // A fetch that fails says why and imports nothing.
    fetchModule.fetchSharedWorkflow = async () => { throw new Error('The file is larger than 1024 KB.'); };
    asked.length = 0;
    answers.quickPick.push(item => item === 'From a URL…');
    answers.input.push('https://example.com/huge.workflow.json');
    await commands.get('repositoryManager.studio.importWorkflow')();
    assert.deepEqual(asked.map(entry => entry.slice(0, 2)), [['error', 'Could not import from https://example.com/huge.workflow.json: The file is larger than 1024 KB.']]);
    fetchModule.fetchSharedWorkflow = realFetch;
    // Export → Import → Run: the imported workflow runs from the library like any other.
    fs.rmSync(path.join(workspace, 'notes'), { recursive: true, force: true });
    asked.length = 0;
    answers.quickPick.push(item => item.label === 'from-url' && item.description === 'Library');
    answers.input.push('round trip');
    answers.info.push('Run');
    answers.warning.push('Approve');
    await commands.get('repositoryManager.studio.runWorkflow')();
    assert.equal(fs.readFileSync(path.join(workspace, 'notes', 'note.txt'), 'utf8'), 'round trip');

    // The imported workflows are offered by Run Workflow… under Library.
    let offered = [];
    answers.quickPick.push(item => { offered.push(`${item.label} ${item.description}`); return false; });
    await commands.get('repositoryManager.studio.runWorkflow')();
    assert.ok(['note', 'note-2', 'note-3', 'note-4', 'from-url'].every(id => offered.includes(`${id} Library`)), offered.join(', '));
    // The samples shipped with the extension: the release notes, and nothing about requirements.
    assert.ok(offered.some(entry => /Sample$/.test(entry) && entry.startsWith('release-notes ')), offered.join(', '));
    assert.deepEqual(offered.filter(entry => /Sample$/.test(entry)).length, 1, offered.join(', '));
    // ---- Run progress (plan 3): the notification names the step and what it does; the caller gets this
    // ---- run's log entries only, in order, and stops getting them when the run returns or throws.
    {
      commands.clear();
      const studio = registerStudio(context(), workspace);
      const store = await studio.runs();
      const flow = { schema: 'repository-manager/workflow@1', id: 'two', version: '1.0.0', title: 'Two notes',
        nodes: [{ id: 'a', type: 'file.write', title: 'Write A', with: { path: 'notes/a.txt', content: 'a' } },
          { id: 'b', type: 'file.write', title: 'Write B', with: { path: 'notes/b.txt', content: 'b' } }],
        edges: [{ from: 'a', to: 'b' }] };
      const seen = [];
      let runId;
      // While step a runs, its tool call is logged, and so is another run's entry.
      progressHook = message => {
        if (message !== 'Step 1/2: Write A') { return; }
        void store.log(runId, { type: 'tool', node: 'a', ok: true, name: 'read_file', note: 'a.ts:1-40' });
        void store.log('some-other-run', { type: 'tool', node: 'a', ok: true, name: 'intruder', note: 'other run' });
      };
      reported.length = 0;
      answers.info.push('Run');
      answers.warning.push('Approve', 'Approve');
      const final = await studio.run(flow, 'h', state => { runId = state.id; }, { onLog: entry => seen.push(entry) });
      assert.equal(final.status, 'done');
      assert.deepEqual(reported, ['Step 1/2: Write A', 'Step 1/2: Write A — read_file a.ts:1-40', 'Step 2/2: Write B'],
        'the progress notification did not name the step and its activity');
      assert.ok(!seen.some(entry => entry.name === 'intruder'), 'another run\'s entry reached this run\'s listener');
      assert.deepEqual(seen.map(entry => entry.type), ['waiting', 'approval', 'node', 'tool', 'done', 'waiting', 'approval', 'node', 'done', 'finish'],
        'the listener did not get this run\'s entries in the order written');
      assert.deepEqual(seen.filter(entry => entry.type !== 'tool').map(entry => entry.node).filter(Boolean), ['a', 'a', 'a', 'a', 'b', 'b', 'b', 'b']);
      assert.deepEqual(seen, (await store.readLog(runId)).filter(entry => entry.type !== 'start'), 'the entries are not the ones written');
      // Returned: the subscription is gone.
      await store.log(runId, { type: 'tool', node: 'b', ok: true, name: 'late', note: 'after the run' });
      assert.equal(seen.length, 10, 'an entry reached the listener after the run returned');

      // Thrown: an update that throws ends the run with the error, and the subscription is gone too.
      progressHook = undefined;
      asked.length = 0;
      const more = [];
      let thrownId;
      answers.info.push('Run');
      const result = await studio.run(flow, 'h', state => { thrownId = state.id; throw new Error('the page is gone'); }, { onLog: entry => more.push(entry) });
      assert.equal(result, undefined);
      assert.ok(asked.some(entry => entry[0] === 'error' && /the page is gone/.test(entry[1])));
      await store.log(thrownId, { type: 'tool', node: 'a', name: 'late' });
      assert.deepEqual(more, [], 'an entry reached the listener after the run threw');

      // The caller's signal stops the run where the notification's Cancel would.
      asked.length = 0;
      answers.info.push('Run', undefined);
      const stopped = await studio.run(flow, 'h', undefined, { signal: { cancelled: true } });
      assert.equal(stopped.status, 'stopped');
      assert.equal(stopped.error, 'Cancelled');
      // A resumed or editor run passes no options and still works (the notification has the step too).
      reported.length = 0;
      answers.info.push('Run', undefined);
      answers.warning.push('Approve', 'Approve');
      assert.equal((await studio.run(flow, 'h')).status, 'done');
      assert.ok(reported.includes('Step 1/2: Write A') && reported.includes('Step 2/2: Write B'));
    }

    // ---- Stop at an approval boundary (plan 3, Decision 7): a Stop pressed as the run enters waiting, or while
    // ---- the dialog is open, ends the run `stopped`; a reviewed step's changes are undone, never accepted.
    {
      commands.clear();
      const studio = registerStudio(context(), workspace);
      const undone = [];
      const written = path.join(workspace, 'notes', 'reviewed.txt');
      let attempt = 0;
      // A reviewed step the scripted harness can drive (a real code step needs Copilot): it writes a file,
      // and Stop or Retry puts it back.
      studio.steps.set('test.reviewed', { type: 'test.reviewed', title: 'Reviewed', effect: 'read', required: [], single: true,
        run: async (_input, context) => {
          attempt++;
          fs.mkdirSync(path.dirname(written), { recursive: true });
          fs.writeFileSync(written, `attempt ${attempt}`);
          context.log({ type: 'tool', node: context.node.id, ok: true, name: 'edit', note: `attempt ${attempt}` });
          await new Promise(resolve => setTimeout(resolve, 20));
          return { attempt };
        },
        review: { maxAttempts: 2, preview: () => 'the change', verdict: () => 'passed', feedback: () => 'again',
          undo: async () => { undone.push(attempt); fs.rmSync(written, { force: true }); return []; } } });
      const reviewed = { schema: 'repository-manager/workflow@1', id: 'reviewed', version: '1.0.0', title: 'Reviewed change',
        nodes: [{ id: 'r', type: 'test.reviewed', title: 'Change it' }] };
      const store = await studio.runs();
      const warnings = () => asked.filter(entry => entry[0] === 'warning');

      // (a) Stop already pressed when the run enters waiting: no dialog, stopped, nothing written.
      fs.rmSync(path.join(workspace, 'notes'), { recursive: true, force: true });
      asked.length = 0;
      const early = { cancelled: false };
      answers.info.push('Run', undefined);
      answers.warning.push('Approve');
      const flowA = { schema: 'repository-manager/workflow@1', id: 'stopearly', version: '1.0.0', title: 'Stop early',
        nodes: [{ id: 'a', type: 'file.write', title: 'Write A', with: { path: 'notes/early.txt', content: 'a' } }] };
      const resultA = await studio.run(flowA, 'h', state => { if (state.status === 'waiting') { early.cancelled = true; } }, { signal: early });
      assert.equal(warnings().length, 0, 'the approval dialog was shown after Stop');
      assert.equal(resultA.status, 'stopped');
      assert.equal(fs.existsSync(path.join(workspace, 'notes', 'early.txt')), false, 'written after Stop');
      assert.equal((await store.load(resultA.id)).status, 'stopped');
      answers.warning.length = 0;

      // (a) The same for a review: no dialog, and the step's changes are undone.
      asked.length = 0; undone.length = 0; attempt = 0;
      const earlyReview = { cancelled: false };
      answers.info.push('Run', undefined);
      answers.warning.push('Accept');
      const resultAr = await studio.run(reviewed, 'h', state => { if (state.status === 'waiting') { earlyReview.cancelled = true; } }, { signal: earlyReview });
      assert.equal(warnings().length, 0, 'the review dialog was shown after Stop');
      assert.equal(resultAr.status, 'stopped');
      assert.equal(fs.existsSync(written), false, 'the reviewed step\'s changes were kept after Stop');
      assert.deepEqual(undone, [1]);
      answers.warning.length = 0;

      // (b) Stop pressed while the review dialog is open, then Accept: stopped, changes undone.
      asked.length = 0; undone.length = 0; attempt = 0;
      const during = { cancelled: false };
      answers.info.push('Run', undefined);
      answers.warning.push(() => { during.cancelled = true; return 'Accept'; });
      const resultB = await studio.run(reviewed, 'h', undefined, { signal: during });
      assert.equal(warnings().length, 1);
      assert.equal(resultB.status, 'stopped', 'a review accepted after Stop finished the run');
      assert.equal(fs.existsSync(written), false, 'the reviewed step\'s changes were kept after Stop');
      assert.deepEqual(undone, [1]);
      assert.match(resultB.error, /changes were undone/);

      // (b) Stop pressed while an approval dialog is open, then it is closed: stopped, not left waiting.
      asked.length = 0;
      const closing = { cancelled: false };
      answers.info.push('Run', undefined);
      answers.warning.push(() => { closing.cancelled = true; return undefined; });
      const resultC = await studio.run(flowA, 'h', undefined, { signal: closing });
      assert.equal(resultC.status, 'stopped', 'a closed dialog after Stop left a resumable run');
      assert.equal(fs.existsSync(path.join(workspace, 'notes', 'early.txt')), false);

      // A retried step is announced again: the second attempt starts with the step and carries no
      // line of the first attempt.
      asked.length = 0; undone.length = 0; attempt = 0; reported.length = 0;
      answers.info.push('Run', undefined);
      answers.warning.push('Retry (2/2)', 'Accept');
      const retried = await studio.run(reviewed, 'h');
      assert.equal(retried.status, 'done');
      const second = reported.slice(reported.indexOf('Step 1/1: Change it — edit attempt 1') + 1);
      assert.equal(second[0], 'Step 1/1: Change it', `the retry was not announced: ${reported.join(' | ')}`);
      assert.ok(second.includes('Step 1/1: Change it — edit attempt 2'));
      assert.ok(!second.slice(0, 1).some(message => /attempt 1/.test(message)), 'the first attempt\'s activity was carried over');
    }

    // ---- Stop from anywhere (plan 10, Decision 4): stop(runId) cancels the run being driven, like the
    // ---- notification's Cancel; false for a run not being driven, or one already asked to stop.
    {
      commands.clear();
      const studio = registerStudio(context(), workspace);
      studio.steps.set('test.hold', { type: 'test.hold', title: 'Hold', effect: 'read', required: [], single: true,
        run: async (_input, stepContext) => {
          while (!stepContext.signal.cancelled) { await new Promise(resolve => setTimeout(resolve, 10)); }
          throw new Error('Cancelled');
        } });
      assert.equal(typeof studio.stop, 'function', 'StudioRuns has no stop');
      assert.equal(studio.stop('unknown-run'), false);
      const hold = { schema: 'repository-manager/workflow@1', id: 'hold', version: '1.0.0', title: 'Hold on',
        nodes: [{ id: 'one', type: 'test.hold' }, { id: 'two', type: 'test.hold' }], edges: [{ from: 'one', to: 'two' }] };
      let holdId;
      let started;
      const inStep = new Promise(resolve => { started = resolve; });
      asked.length = 0;
      answers.info.push('Run');
      const going = studio.run(hold, 'h', state => { holdId = state.id; }, { onLog: entry => { if (entry.type === 'node') { started(); } } });
      await inStep;
      assert.equal(studio.stop(holdId), true, 'stop did not accept a running run');
      assert.equal(studio.stop(holdId), false, 'a run already asked to stop was stopped again');
      const final = await going;
      assert.equal(final.status, 'stopped');
      assert.equal(final.error, 'Cancelled');
      assert.equal((await (await studio.runs()).load(holdId)).status, 'stopped');
      assert.equal((await (await studio.runs()).readLog(holdId)).some(entry => entry.node === 'two' && entry.type === 'node'), false, 'the step after Stop ran');
      assert.equal(studio.stop(holdId), false, 'a finished run was stopped');
      // A run waiting at an approval is stopped by it too: Stop pressed while the dialog is open wins.
      const gated = { schema: 'repository-manager/workflow@1', id: 'gated', version: '1.0.0', title: 'Gated',
        nodes: [{ id: 'w', type: 'file.write', title: 'Write', with: { path: 'notes/gated.txt', content: 'x' } }] };
      let gatedId;
      answers.info.push('Run');
      answers.warning.push(() => { assert.equal(studio.stop(gatedId), true); return 'Approve'; });
      const stoppedAtGate = await studio.run(gated, 'h', state => { gatedId = state.id; });
      assert.equal(stoppedAtGate.status, 'stopped', 'an approval answered after stop() went on');
      assert.equal(fs.existsSync(path.join(workspace, 'notes', 'gated.txt')), false);
    }

    // ---- Plan 11: Retry step and StudioRuns.retry / skip. A write fails because its path is a folder.
    {
      commands.clear();
      const studio = registerStudio(context(), workspace);
      const blocked = path.join(workspace, 'notes', 'blocked.txt');
      const failing = { schema: 'repository-manager/workflow@1', id: 'fails', version: '1.0.0', title: 'Fails',
        nodes: [{ id: 'w', type: 'file.write', title: 'Write', with: { path: 'notes/blocked.txt', content: 'fixed' } }] };
      const failRun = async () => {
        fs.mkdirSync(blocked, { recursive: true });
        asked.length = 0;
        answers.info.push('Run');
        answers.warning.push('Approve');
        // The notification is never answered: the run must not wait for it.
        answers.error.push(() => new Promise(() => undefined));
        return await studio.run(failing, 'h');
      };
      let failed = await failRun();
      assert.equal(failed.status, 'failed');
      const failure = asked.find(entry => entry[0] === 'error' && /^Fails failed:/.test(entry[1]));
      assert.deepEqual(failure[3], ['Retry step'], 'the failed notification does not offer Retry step');

      // A button drawn for another step is refused, and nothing changes.
      await assert.rejects(studio.retry(failed.id, { node: 'elsewhere' }), /ended at "w"/);
      await assert.rejects(studio.skip(failed.id, { node: 'elsewhere' }), /ended at "w"/);
      assert.equal((await (await studio.runs()).load(failed.id)).status, 'failed');

      // Retry drives the run to its end: the gate asks again, the log tells the retry first.
      fs.rmSync(blocked, { recursive: true });
      asked.length = 0;
      answers.warning.push('Approve');
      const entries = [];
      const updates = [];
      const retried = await studio.retry(failed.id, { node: 'w', onLog: entry => entries.push(entry.type), onUpdate: state => updates.push(state.status) });
      assert.equal(retried.status, 'done');
      assert.equal(fs.readFileSync(blocked, 'utf8'), 'fixed');
      assert.equal(asked.filter(entry => entry[0] === 'warning').length, 1, 'the approval was not asked again');
      assert.equal(entries[0], 'retry', 'the retry entry did not reach the caller');
      assert.deepEqual([updates[0], updates[updates.length - 1]], ['running', 'done']);
      assert.ok((await (await studio.runs()).readLog(failed.id)).some(entry => entry.type === 'retry' && entry.by === 'person'));
      await assert.rejects(studio.retry(failed.id), /done/);
      await assert.rejects(studio.skip(failed.id), /done/);
      await assert.rejects(studio.retry('no-such-run'), /ENOENT/);

      // Skip: the failed step is marked skipped and the run ends done.
      fs.rmSync(blocked, { force: true });
      failed = await failRun();
      assert.equal(failed.status, 'failed');
      const skipped = await studio.skip(failed.id, { node: 'w' });
      assert.deepEqual([skipped.status, skipped.nodes.w.status], ['done', 'skipped']);
      assert.equal(fs.statSync(blocked).isDirectory(), true, 'a skipped step ran');

      // The notification's Retry step goes on at once, without being awaited by the run.
      fs.rmSync(blocked, { recursive: true, force: true });
      fs.mkdirSync(blocked, { recursive: true });
      asked.length = 0;
      answers.info.push('Run');
      answers.warning.push('Approve', 'Approve');
      answers.error.push(() => { fs.rmSync(blocked, { recursive: true }); return 'Retry step'; });
      const store = await studio.runs();
      const before = new Set((await store.list()).map(run => run.id));
      const viaNotification = await studio.run(failing, 'h');
      assert.equal(viaNotification.status, 'failed', 'the run waited for its notification');
      const deadline = Date.now() + 3000;
      let latest = viaNotification;
      while (latest.status !== 'done' && Date.now() < deadline) { await new Promise(resolve => setTimeout(resolve, 20)); latest = await store.load(viaNotification.id); }
      assert.equal(latest.status, 'done', 'Retry step did not run the step again');
      assert.ok(!before.has(viaNotification.id));
      assert.equal(fs.readFileSync(blocked, 'utf8'), 'fixed');

      // A run being retried is not retried again: the second click is refused while the first waits at the gate.
      fs.rmSync(blocked, { force: true });
      failed = await failRun();
      fs.rmSync(blocked, { recursive: true });
      let release;
      answers.warning.push(() => new Promise(resolve => { release = resolve; }));
      const first = studio.retry(failed.id);
      await assert.rejects(studio.retry(failed.id), /already going on/);
      await assert.rejects(studio.skip(failed.id), /already going on/);
      while (!release) { await new Promise(resolve => setTimeout(resolve, 5)); }
      release('Approve');
      assert.equal((await first).status, 'done');
    }

    console.log('Studio commands smoke passed');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
