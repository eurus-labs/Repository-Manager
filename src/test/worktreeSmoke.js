const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

// Linked worktrees (`git worktree add`, as coding agents make them) in the repository list: the real
// Git, real worktrees inside and outside the workspace, no mock of Git.
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.org'
});
const fakeVscode = {
  Uri: { file: fsPath => ({ scheme: 'file', fsPath }), from: parts => ({ ...parts }) },
  commands: { executeCommand: async () => undefined }
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return fakeVscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { GitOperations } = require('../../out/gitOperations.js');
const { ChangeDocumentProvider, changeDocumentUri } = require('../../out/changeDocuments.js');
const { WorktreeService, parseWorktreeList, parseWorktreeListLines } = require('../../out/services/worktreeService.js');
Module._load = originalLoad;

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'repository-manager-worktrees-'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (cwd, file, text) => { fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); fs.writeFileSync(path.join(cwd, file), text); };
const names = changes => changes.map(change => change.path).sort();

function repository(name) {
  const root = path.join(base, name);
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'a.txt', 'a\n');
  write(root, 'b.txt', 'b\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'base');
  return root;
}

async function main() {
  try {
    // --- A worktree outside the workspace -------------------------------------------------------
    const root = repository('repo');
    const outside = path.join(base, 'wt');
    git(root, 'worktree', 'add', '-q', '../wt', '-b', 'wto');
    write(outside, 'a.txt', 'edited in the worktree\n');
    write(outside, 'new.txt', 'new\n');
    const ops = new GitOperations(root);
    const repositories = await ops.listRepositories();
    assert.deepEqual(repositories.map(item => item.path), ['.', '../wt']);
    const row = repositories[1];
    assert.equal(row.worktree, true);
    assert.equal(row.name, 'wt');
    assert.equal(row.currentBranch, 'wto');
    assert.equal(row.hasChanges, true);
    assert.equal(row.status, 'modified');
    assert.deepEqual(row.changeCounts, { staged: 0, modified: 1, untracked: 1, conflicted: 0 });
    assert.equal(row.recordedCommit, undefined);
    assert.equal(row.atRecordedCommit, undefined);
    assert.equal(row.url, '');
    assert.equal(repositories[0].worktree, undefined);
    assert.equal(repositories[0].hasChanges, false, 'the worktree\'s edits are not the parent\'s');
    assert.deepEqual(names(await ops.getWorkingTreeChanges('../wt')), ['a.txt', 'new.txt']);
    assert.equal(ops.resolveRepositoryPath('../wt'), outside);

    // Boundary: only the listed worktree, by exact path.
    fs.mkdirSync(path.join(base, 'other'));
    for (const escape of ['../other', '../wt/../other', '../wt/sub', '..', '../', path.join(base, 'wt')]) {
      assert.throws(() => ops.resolveRepositoryPath(escape), /relative to the workspace|escapes the workspace/, escape);
    }
    // A GitCommandService made elsewhere for the same workspace sees the same list.
    const { GitCommandService } = require('../../out/services/gitCommandService.js');
    assert.equal(new GitCommandService(root).resolveRepositoryPath('../wt'), outside);
    assert.equal(GitCommandService.isListedWorktree(outside), true);
    assert.equal(GitCommandService.isListedWorktree(path.join(base, 'other')), false);

    // Discard one file in the outside worktree: restored there, the parent untouched.
    const discarded = await ops.discardChanges('../wt', ['a.txt']);
    assert.equal(discarded.success, true, discarded.message);
    assert.equal(fs.readFileSync(path.join(outside, 'a.txt'), 'utf8'), 'a\n');
    assert.equal(fs.readFileSync(path.join(outside, 'new.txt'), 'utf8'), 'new\n');
    assert.equal(git(root, 'status', '--porcelain'), '');
    write(outside, 'a.txt', 'edited again\n');

    // Diff documents: committed content for the listed outside root, nothing for an unlisted one.
    const head = git(outside, 'rev-parse', 'HEAD');
    const provider = new ChangeDocumentProvider(() => [root]);
    assert.equal(await provider.provideTextDocumentContent(changeDocumentUri(outside, head, 'a.txt')), 'a\n');
    const stranger = repository('stranger');
    const strangerHead = git(stranger, 'rev-parse', 'HEAD');
    assert.equal(await provider.provideTextDocumentContent(changeDocumentUri(stranger, strangerHead, 'a.txt')), '');

    // A removed worktree leaves the list at the next listing, and its path is refused again.
    git(root, 'worktree', 'remove', '--force', '../wt');
    assert.deepEqual((await ops.listRepositories()).map(item => item.path), ['.']);
    assert.throws(() => ops.resolveRepositoryPath('../wt'), /escapes the workspace/);
    assert.equal(await provider.provideTextDocumentContent(changeDocumentUri(outside, head, 'a.txt')), '');

    // --- A worktree inside the repository -------------------------------------------------------
    const inner = repository('inner');
    const innerOps = new GitOperations(inner);
    write(inner, 'a.txt', 'parent edit\n');
    git(inner, 'worktree', 'add', '-q', '.claude/worktrees/x', '-b', 'inx');
    const inside = path.join(inner, '.claude/worktrees/x');
    write(inside, 'b.txt', 'agent edit\n');
    write(inside, 'agent.txt', 'agent file\n');
    // The baseline's view: the parent lists the whole folder as one untracked entry.
    assert.ok(git(inner, 'status', '--porcelain', '--untracked-files=all').includes('.claude/worktrees/x/'), 'precondition');
    const innerList = await innerOps.listRepositories();
    assert.deepEqual(innerList.map(item => item.path), ['.', '.claude/worktrees/x']);
    const parentChanges = await innerOps.getWorkingTreeChanges('.');
    assert.deepEqual(names(parentChanges), ['a.txt'], 'the parent no longer lists the worktree folder');
    assert.deepEqual(innerList[0].changeCounts, { staged: 0, modified: 1, untracked: 0, conflicted: 0 });
    assert.equal(innerList[1].worktree, true);
    assert.equal(innerList[1].name, 'x');
    assert.equal(innerList[1].currentBranch, 'inx');
    assert.deepEqual(innerList[1].changeCounts, { staged: 0, modified: 1, untracked: 1, conflicted: 0 });
    assert.deepEqual(names(await innerOps.getWorkingTreeChanges('.claude/worktrees/x')), ['agent.txt', 'b.txt']);

    // Commit All in the parent records no gitlink for the nested worktree.
    const committed = await innerOps.commitFiles('.', names(parentChanges), 'parent work');
    assert.equal(committed.success, true, committed.message);
    assert.equal(git(inner, 'ls-tree', '-r', 'HEAD', '--name-only'), 'a.txt\nb.txt');
    assert.equal(git(inner, 'ls-tree', '-r', 'HEAD').includes('160000'), false);
    // Discard All in the parent leaves the worktree's edits alone.
    write(inner, 'a.txt', 'again\n');
    const discardedAll = await innerOps.discardChanges('.');
    assert.equal(discardedAll.success, true, discardedAll.message);
    assert.equal(fs.readFileSync(path.join(inside, 'agent.txt'), 'utf8'), 'agent file\n');
    assert.equal(fs.readFileSync(path.join(inside, 'b.txt'), 'utf8'), 'agent edit\n');

    // --- Prunable and missing worktrees ---------------------------------------------------------
    const gone = repository('gone');
    const goneOps = new GitOperations(gone);
    git(gone, 'worktree', 'add', '-q', '../gone-wt', '-b', 'g1');
    git(gone, 'worktree', 'add', '-q', '../kept-wt', '-b', 'g2');
    fs.rmSync(path.join(base, 'gone-wt'), { recursive: true, force: true });
    assert.ok(git(gone, 'worktree', 'list', '--porcelain').includes('prunable'), 'precondition');
    assert.deepEqual((await goneOps.listRepositories()).map(item => item.path), ['.', '../kept-wt']);
    assert.throws(() => goneOps.resolveRepositoryPath('../gone-wt'), /escapes the workspace/);

    // --- Detached HEAD, and a workspace that is itself a linked worktree ------------------------
    const detached = repository('detached');
    const detachedOps = new GitOperations(detached);
    git(detached, 'worktree', 'add', '-q', '--detach', '../detached-wt');
    const detachedRow = (await detachedOps.listRepositories())[1];
    assert.equal(detachedRow.worktree, true);
    assert.equal(detachedRow.currentBranch, '');
    assert.equal(detachedRow.status, 'detached');
    const linkedOps = new GitOperations(path.join(base, 'detached-wt'));
    assert.deepEqual((await linkedOps.listRepositories()).map(item => item.path), ['.'], 'the workspace\'s own worktree and the main one are not rows');

    // --- Git before 2.36 has no `-z` for `worktree list` (README promises 2.20+) ---------------------
    const nulForm = 'worktree /r/main\0HEAD aaa\0branch refs/heads/main\0\0worktree /r/wt one\0HEAD bbb\0branch refs/heads/feat/x\0\0'
      + 'worktree /r/bare\0bare\0\0worktree /r/gone\0HEAD ccc\0detached\0prunable gitdir file points to non-existent location\0\0';
    const lineForm = 'worktree /r/main\nHEAD aaa\nbranch refs/heads/main\n\nworktree /r/wt one\nHEAD bbb\nbranch refs/heads/feat/x\n\n'
      + 'worktree /r/bare\nbare\n\nworktree /r/gone\nHEAD ccc\ndetached\nprunable gitdir file points to non-existent location\n\n';
    const expectedEntries = [
      { path: '/r/main', branch: 'main', bare: false, prunable: false },
      { path: '/r/wt one', branch: 'feat/x', bare: false, prunable: false },
      { path: '/r/bare', branch: '', bare: true, prunable: false },
      { path: '/r/gone', branch: '', bare: false, prunable: true }
    ];
    assert.deepEqual(parseWorktreeList(nulForm), expectedEntries);
    assert.deepEqual(parseWorktreeListLines(lineForm), expectedEntries);
    // Git quotes an unusual path in the newline form (C-style, octal bytes).
    assert.equal(parseWorktreeListLines('worktree "/r/caf\\303\\251 \\"q\\""\nHEAD a\n\n')[0].path, '/r/café "q"');
    {
      const fallbackRoot = repository('oldgit');
      git(fallbackRoot, 'worktree', 'add', '-q', '../oldgit-wt', '-b', 'old');
      const { GitCommandService } = require('../../out/services/gitCommandService.js');
      const gitCmd = new GitCommandService(fallbackRoot);
      const calls = [];
      const realRaw = gitCmd.execGitRaw.bind(gitCmd);
      gitCmd.execGitRaw = async (args, ...rest) => {
        calls.push(args.join(' '));
        if (args.includes('-z')) { throw new Error('error: unknown switch `z\''); }
        return realRaw(args, ...rest);
      };
      const listed = await new WorktreeService(gitCmd, {}).list();
      assert.deepEqual(listed.map(item => [item.relativePath, item.branch]), [['../oldgit-wt', 'old']], calls.join(' | '));
      assert.deepEqual(calls.filter(call => call.startsWith('worktree')), ['worktree list --porcelain -z', 'worktree list --porcelain']);
      // With `-z` accepted, the fallback is not used.
      const modern = new GitCommandService(fallbackRoot);
      const modernCalls = [];
      const modernRaw = modern.execGitRaw.bind(modern);
      modern.execGitRaw = async (args, ...rest) => { modernCalls.push(args.join(' ')); return modernRaw(args, ...rest); };
      assert.equal((await new WorktreeService(modern, {}).list()).length, 1);
      assert.deepEqual(modernCalls.filter(call => call.startsWith('worktree')), ['worktree list --porcelain -z']);
    }

    // --- A workspace opened through a symlink ---------------------------------------------------------
    {
      const realBase = path.join(base, 'real-side');
      fs.mkdirSync(realBase);
      const realRepo = path.join(realBase, 'proj');
      fs.mkdirSync(realRepo);
      git(realRepo, 'init', '-q', '-b', 'main');
      write(realRepo, 'a.txt', 'a\n');
      git(realRepo, 'add', '.');
      git(realRepo, 'commit', '-qm', 'base');
      git(realRepo, 'worktree', 'add', '-q', '../proj-wt', '-b', 'sym');
      write(path.join(realBase, 'proj-wt'), 'a.txt', 'changed\n');
      const linkDir = path.join(base, 'link-side');
      fs.mkdirSync(linkDir);
      const link = path.join(linkDir, 'proj');
      fs.symlinkSync(realRepo, link);
      const linkOps = new GitOperations(link);
      const rows = await linkOps.listRepositories();
      assert.deepEqual(rows.map(item => item.path), ['.', '../proj-wt']);
      assert.equal(linkOps.resolveRepositoryPath('../proj-wt'), fs.realpathSync(path.join(realBase, 'proj-wt')));
      assert.deepEqual(names(await linkOps.getWorkingTreeChanges('../proj-wt')), ['a.txt']);
      assert.throws(() => linkOps.resolveRepositoryPath('../other'), /escapes the workspace/);
    }

    // --- A diff tab restored before the dashboard listed worktrees ------------------------------------
    {
      const reloaded = repository('reloaded');
      git(reloaded, 'worktree', 'add', '-q', '../reloaded-wt', '-b', 'rl');
      const reloadedWt = path.join(base, 'reloaded-wt');
      const reloadedHead = git(reloadedWt, 'rev-parse', 'HEAD');
      const early = new ChangeDocumentProvider(() => [reloaded]);
      assert.equal(await early.provideTextDocumentContent(changeDocumentUri(reloadedWt, reloadedHead, 'a.txt')), 'a\n', 'restored tab is empty');
      // Still only an exact listed worktree: another repository, or a folder inside the worktree, is refused.
      const unlisted = repository('reloaded-stranger');
      assert.equal(await early.provideTextDocumentContent(changeDocumentUri(unlisted, git(unlisted, 'rev-parse', 'HEAD'), 'a.txt')), '');
      assert.equal(await early.provideTextDocumentContent(changeDocumentUri(path.join(reloadedWt, 'sub'), reloadedHead, 'a.txt')), '');
    }

    // --- Listing time with 10 worktrees ----------------------------------------------------------
    const many = repository('many');
    const manyOps = new GitOperations(many);
    for (let index = 0; index < 10; index++) {
      git(many, 'worktree', 'add', '-q', `../many-wt-${index}`, '-b', `m${index}`);
      write(path.join(base, `many-wt-${index}`), 'a.txt', `edit ${index}\n`);
    }
    const timings = [];
    for (let run = 0; run < 3; run++) {
      const started = process.hrtime.bigint();
      const listed = await manyOps.listRepositories();
      timings.push(Number(process.hrtime.bigint() - started) / 1e6);
      assert.equal(listed.length, 11);
      assert.ok(listed.slice(1).every(item => item.worktree && item.hasChanges));
    }
    console.log(`listing 1 repository + 10 worktrees: ${timings.map(ms => `${ms.toFixed(0)} ms`).join(', ')}`);
    assert.ok(Math.min(...timings) < 5000, 'listing 10 worktrees is slow');

    console.log('worktree smoke passed');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exit(1); });
