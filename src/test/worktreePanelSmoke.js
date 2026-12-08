const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = fs;
const { tmpdir } = require('node:os');
const path = require('node:path');
const Module = require('node:module');

// The dashboard lists a worktree outside the workspace, watches its folder, stops watching it when
// it is removed, and hands the host's own change-document and diff handlers the same boundary.
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.org'
});
const base = mkdtempSync(path.join(tmpdir(), 'repository-manager-wtpanel-'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const noopEvent = () => ({ dispose() {} });
const posted = [];
const watchers = [];
const configListeners = [];
let liveChanges = true;
let panel;
function newPanel() {
  const listeners = {};
  panel = {
    visible: true, iconPath: undefined, listeners,
    webview: {
      html: '', cspSource: 'test',
      asWebviewUri: uri => ({ toString: () => uri.fsPath }),
      postMessage: async message => { posted.push(message); return true; },
      onDidReceiveMessage: listener => { listeners.message = listener; return { dispose() {} }; }
    },
    onDidDispose: noopEvent, reveal() {}, dispose() {},
    onDidChangeViewState: listener => { listeners.viewState = listener; return { dispose() {} }; }
  };
  return panel;
}
const fakeVscode = {
  ViewColumn: { One: 1 },
  Uri: { file: fsPath => ({ scheme: 'file', fsPath }), joinPath: (uri, ...parts) => ({ fsPath: path.join(uri.fsPath, ...parts), toString() { return this.fsPath; } }) },
  RelativePattern: class { constructor(baseUri, pattern) { this.base = baseUri.fsPath; this.pattern = pattern; } },
  window: {
    activeTextEditor: undefined, showInformationMessage() {}, showWarningMessage() {}, showErrorMessage() {},
    createWebviewPanel: () => newPanel(),
    createOutputChannel: () => ({ appendLine() {}, dispose() {} })
  },
  workspace: {
    workspaceFolders: [],
    getConfiguration: () => ({ get: (key, fallback) => (key === 'liveChanges' ? liveChanges : key === 'autoFetch' ? false : fallback), inspect: () => undefined }),
    onDidChangeConfiguration: listener => { configListeners.push(listener); return { dispose() {} }; },
    registerTextDocumentContentProvider: noopEvent,
    createFileSystemWatcher: pattern => {
      const watcher = { pattern, disposed: false, handlers: [], dispose() { this.disposed = true; } };
      watcher.onDidChange = handler => { watcher.handlers.push(handler); return { dispose() {} }; };
      watcher.onDidCreate = noopEvent; watcher.onDidDelete = noopEvent;
      watchers.push(watcher);
      return watcher;
    }
  },
  lm: { selectChatModels: async () => [] },
  LanguageModelChatMessage: { User: text => text },
  CancellationTokenSource: class { constructor() { this.token = {}; } cancel() {} dispose() {} }
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return fakeVscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { RepositoryManagerPanel } = require('../../out/repositoryManagerPanel.js');
Module._load = originalLoad;

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate, what, timeoutMs = 15000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await tick(20);
  }
}
const lastList = () => [...posted].reverse().find(message => message.type === 'updateSubmodules')?.payload.submodules;

async function main() {
  try {
    const workspace = path.join(base, 'workspace');
    mkdirSync(workspace);
    git(workspace, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(workspace, 'a.txt'), 'a\n');
    git(workspace, 'add', '.');
    git(workspace, 'commit', '-qm', 'base');
    git(workspace, 'worktree', 'add', '-q', '../agent-wt', '-b', 'agent');
    git(workspace, 'worktree', 'add', '-q', '.claude/worktrees/inner', '-b', 'inner');
    writeFileSync(path.join(base, 'agent-wt', 'a.txt'), 'agent edit\n');
    writeFileSync(path.join(workspace, '.claude/worktrees/inner', 'a.txt'), 'inner edit\n');

    const state = { get: () => undefined, update: async () => {}, keys: () => [] };
    RepositoryManagerPanel.createOrShow({ fsPath: path.join(__dirname, '..', '..') }, workspace, state);
    await waitFor(() => lastList(), 'the repository list');
    const list = lastList();
    assert.deepEqual(list.map(item => [item.path, Boolean(item.worktree), item.hasChanges]),
      [['.', false, false], ['../agent-wt', true, true], ['.claude/worktrees/inner', true, true]]);
    // Only the worktree outside the workspace needs its own watchers, one on its folder and one on its
    // Git directory (the **/* one covers the worktree inside).
    const outside = watchers.filter(watcher => watcher.pattern && watcher.pattern.base);
    assert.deepEqual(outside.map(watcher => [path.basename(watcher.pattern.base), watcher.pattern.pattern]).sort(),
      [['agent-wt', '**/*'], ['agent-wt', '**/*']].sort());
    assert.deepEqual(outside.map(watcher => fs.realpathSync(watcher.pattern.base)).sort(),
      [fs.realpathSync(path.join(base, 'agent-wt')), fs.realpathSync(path.join(workspace, '.git', 'worktrees', 'agent-wt'))].sort());

    // The worktree's changes can be read through the panel's own message path (the boundary admits it).
    posted.length = 0;
    await panel.listeners.message({ type: 'getWorkingTreeChanges', payload: { repositoryPath: '../agent-wt' } });
    await waitFor(() => posted.some(message => message.type === 'workingTreeChangesLoaded' || message.type === 'workingTreeChanges'), 'the worktree changes');
    const loaded = posted.find(message => /workingTreeChanges/i.test(message.type));
    assert.deepEqual(loaded.payload.changes.map(change => change.path), ['a.txt']);

    // Turning repositoryManager.liveChanges off stops every watcher, the outside worktree's too; on again restores them.
    const setLive = value => { liveChanges = value; configListeners.forEach(listener => listener({ affectsConfiguration: key => key === 'repositoryManager.liveChanges' })); };
    setLive(false);
    assert.ok(watchers.every(watcher => watcher.disposed), 'a watcher kept running with live changes off');
    await RepositoryManagerPanel.currentPanel.refresh();
    assert.ok(watchers.every(watcher => watcher.disposed), 'a refresh created a watcher with live changes off');
    watchers.length = 0;
    setLive(true);
    await RepositoryManagerPanel.currentPanel.refresh();
    const outsideAgain = watchers.filter(watcher => watcher.pattern && watcher.pattern.base && !watcher.disposed);
    assert.equal(outsideAgain.length, 2, 'the outside worktree is not watched again');
    outside.length = 0; outside.push(...outsideAgain);

    // Removing the worktree drops its watcher on the next listing, and the row.
    git(workspace, 'worktree', 'remove', '--force', '../agent-wt');
    posted.length = 0;
    await RepositoryManagerPanel.currentPanel.refresh();
    await waitFor(() => lastList(), 'the list after removal');
    assert.deepEqual(lastList().map(item => item.path), ['.', '.claude/worktrees/inner']);
    assert.deepEqual(outside.map(watcher => watcher.disposed), [true, true], 'a watcher of the removed worktree stayed');
    RepositoryManagerPanel.currentPanel.dispose();
    console.log('worktree panel smoke passed');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
