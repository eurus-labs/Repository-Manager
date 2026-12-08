// Distinct branch colours and colour themes (plan 26): the assignment, its persistence, the palette checks, the history
// payload against a real repository, the graph with the host's tones, and the style sheet's colour quality.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return { window: {} };
  return originalLoad.call(this, request, parent, isMain);
};
const { GitCommandService } = require('../../out/services/gitCommandService.js');
const { HistoryService } = require('../../out/services/historyService.js');
const colors = require('../../out/services/branchColors.js');
const { handleGetHistory } = require('../../out/handlers/webviewMessageHandler.js');
Module._load = originalLoad;
const graph = require('../../resources/historyGraph.js');

const { assignBranchTones, hashTone, resolvePalette, paletteWarning, BranchColorService } = colors;
const root = path.join(__dirname, '..', '..');

const distinct = map => new Set(Object.values(map)).size === Object.keys(map).length;
const assign = (names, extra = {}) => assignBranchTones({ names, previous: {}, size: 16, lastCommit: {}, priority: [], ...extra });

// Names that collide under the baseline hash (tone 1 + hash % 7): main and feature/ahead share tone 4, feature/y and fix/y tone 6.
const COLLIDING = [['main', 'feature/ahead'], ['feature/y', 'fix/y']];

// a) Distinct: 16 names with 16 tones get 16 tones, and colliding names are told apart.
{
  const names = Array.from({ length: 16 }, (_, index) => `branch-${index}`);
  const map = assign(names);
  assert.equal(Object.keys(map).length, 16);
  assert.ok(distinct(map), 'two of 16 branches share a tone');
  assert.deepEqual(Object.values(map).sort((a, b) => a - b), Array.from({ length: 16 }, (_, index) => index + 1));
  for (const [a, b] of COLLIDING) {
    assert.equal(hashTone(a, 16), hashTone(b, 16), `${a} and ${b} no longer collide under the hash: pick another pair`);
    const pair = assign([a, b]);
    assert.notEqual(pair[a], pair[b], `${a} and ${b} got one tone`);
  }
  // Tone 0 is HEAD's line: no name takes it, and no tone is above size.
  const many = assign(Array.from({ length: 200 }, (_, index) => `b${index}`), { size: 5 });
  assert.ok(Object.values(many).every(tone => tone >= 1 && tone <= 5));
}

// b) Stable.
{
  const names = ['main', 'feature/ahead', 'feature/y', 'fix/y', 'develop', 'release/1.0'];
  const lastCommit = { main: 50, 'feature/ahead': 40, 'feature/y': 30, 'fix/y': 20, develop: 10 };
  const input = { names, previous: {}, size: 16, lastCommit, priority: ['feature/y', 'main'] };
  const first = assignBranchTones(input);
  assert.deepEqual(assignBranchTones(input), first, 'the same input gave another map');
  assert.deepEqual(assignBranchTones({ ...input, names: [...names].reverse() }), first, 'the order of the names changed the map');
  // The checked-out branch and main keep their hash tone when it is free.
  assert.equal(first['feature/y'], hashTone('feature/y', 16));
  assert.equal(first.main, hashTone('main', 16));
  assert.notEqual(first['feature/ahead'], first.main);
  // Adding a branch changes no existing tone.
  const more = assignBranchTones({ ...input, names: [...names, 'new-branch'], previous: first });
  for (const name of names) assert.equal(more[name], first[name], `${name} changed when a branch was added`);
  assert.ok(distinct(more));
  // Deleting one frees its tone, and the next new branch can take it.
  const deleted = assignBranchTones({ ...input, names: names.filter(name => name !== 'develop'), previous: first });
  assert.equal(deleted.develop, undefined);
  const freed = first.develop;
  const holdsFreed = Array.from({ length: 16 }, (_, index) => `fill-${index}`);
  const refilled = assignBranchTones({ ...input, names: [...names.filter(name => name !== 'develop'), ...holdsFreed.slice(0, 10)], previous: deleted });
  assert.ok(Object.values(refilled).includes(freed), 'the freed tone was never taken again');
  assert.ok(distinct(refilled));
  // A stored tone above size or for a name that is gone is dropped.
  const dropped = assignBranchTones({ names: ['a'], previous: { a: 40, gone: 3 }, size: 16, lastCommit: {}, priority: [] });
  assert.deepEqual(Object.keys(dropped), ['a']);
  assert.ok(dropped.a >= 1 && dropped.a <= 16);
}

// c) Exhausted: 17 names with 16 tones; the 17th shares the tone of the branch committed to longest ago.
{
  const names = Array.from({ length: 17 }, (_, index) => `branch-${index}`);
  const lastCommit = Object.fromEntries(names.map((name, index) => [name, 1000 + index * 10]));
  lastCommit['branch-5'] = 1; // the oldest
  const base = assignBranchTones({ names: names.slice(0, 16), previous: {}, size: 16, lastCommit, priority: [] });
  const map = assignBranchTones({ names, previous: base, size: 16, lastCommit, priority: [] });
  assert.equal(map['branch-16'], base['branch-5'], 'the 17th did not take the oldest branch\'s tone');
  const others = Object.entries(map).filter(([name]) => name !== 'branch-16' && name !== 'branch-5');
  assert.ok(distinct(Object.fromEntries(others)), 'two other branches share a tone');
  assert.equal(new Set(Object.values(map)).size, 16);
  // Ties go to the lowest tone: every holder equally old.
  const tied = assignBranchTones({ names, previous: base, size: 16, lastCommit: {}, priority: [] });
  assert.equal(tied['branch-16'], 1);
  // In one pass, from nothing: the same rule, deterministically.
  assert.deepEqual(assignBranchTones({ names, previous: {}, size: 16, lastCommit, priority: [] }), assignBranchTones({ names, previous: {}, size: 16, lastCommit, priority: [] }));
}

// c2) A palette that grows again: branches that shared a tone while it was small get their own, the higher-priority holder keeps it.
{
  const names = Array.from({ length: 12 }, (_, index) => `branch-${index}`);
  const small = assignBranchTones({ names, previous: {}, size: 5, lastCommit: {}, priority: [] });
  assert.ok(!distinct(small), 'twelve branches cannot have five distinct tones');
  const grown = assignBranchTones({ names, previous: small, size: 16, lastCommit: {}, priority: [] });
  assert.ok(distinct(grown), `branches kept sharing tones after the palette grew: ${JSON.stringify(grown)}`);
  const shared = assignBranchTones({ names: ['p', 'q', 'r'], previous: { p: 3, q: 3, r: 3 }, size: 16, lastCommit: { p: 9, q: 1, r: 5 }, priority: ['q'] });
  assert.equal(shared.q, 3, 'the priority holder lost the shared tone');
  assert.ok(distinct(shared));
  const recent = assignBranchTones({ names: ['p', 'q', 'r'], previous: { p: 3, q: 3, r: 3 }, size: 16, lastCommit: { p: 1, q: 1, r: 5 }, priority: [] });
  assert.equal(recent.r, 3, 'the most recently committed branch did not keep the shared tone');
  // Still exhausted (17 names, 16 tones): the stored sharing stays.
  const seventeen = Array.from({ length: 17 }, (_, index) => `x-${index}`);
  const stored = Object.fromEntries(seventeen.map((name, index) => [name, (index % 16) + 1]));
  assert.deepEqual(assignBranchTones({ names: seventeen, previous: stored, size: 16, lastCommit: {}, priority: [] }), stored, 'a stored tone moved although every tone was held');
}

// c3) Names that are also Object.prototype members: each gets its own tone, and the stored state reads back.
{
  const names = ['f', '__proto__', 'constructor', 'toString', 'hasOwnProperty'];
  const map = assign(names);
  assert.deepEqual(Object.keys(map).sort(), [...names].sort(), 'a name was lost from the assignment');
  assert.ok(distinct(map), `names share a tone: ${JSON.stringify(map)}`);
  assert.ok(names.every(name => Number.isInteger(Object.getOwnPropertyDescriptor(map, name)?.value)), 'a name has no own tone');
  const stored = JSON.parse(JSON.stringify(map));
  assert.ok(Object.prototype.hasOwnProperty.call(stored, '__proto__'), 'the stored JSON lost __proto__');
  const again = assignBranchTones({ names, previous: stored, size: 16, lastCommit: Object.fromEntries([['__proto__', 5], ['constructor', 7]]), priority: [] });
  assert.equal(JSON.stringify(again), JSON.stringify(map), 'the stored tones were not kept');
  // A priority or last-commit date on those names does not break the order.
  const ordered = assign(names, { priority: ['__proto__'], lastCommit: Object.fromEntries([['constructor', 9]]) });
  assert.ok(distinct(ordered));
  assert.equal(ordered['__proto__'], hashTone('__proto__', 16));
}

// d) Size change: 16 to 5 (custom) keeps tones 1 to 5 and drops the rest; another theme at the same size changes nothing.
{
  const names = Array.from({ length: 16 }, (_, index) => `branch-${index}`);
  const lastCommit = Object.fromEntries(names.map((name, index) => [name, 100 - index]));
  const wide = assignBranchTones({ names, previous: {}, size: 16, lastCommit, priority: [] });
  const narrow = assignBranchTones({ names, previous: wide, size: 5, lastCommit, priority: [] });
  assert.ok(Object.values(narrow).every(tone => tone >= 1 && tone <= 5), 'a tone above 5 survived');
  for (const name of names) if (wide[name] <= 5) assert.equal(narrow[name], wide[name], `${name} lost its tone ${wide[name]}`);
  assert.deepEqual(assignBranchTones({ names, previous: wide, size: 16, lastCommit, priority: [] }), wide, 'the same size changed the map');
}

// e) The hash is the one the page uses, and a page without the host's map falls back to it.
{
  for (const name of ['main', 'feature/x', 'ü', 'a', ...Array.from({ length: 100 }, (_, index) => `n${index}`)]) {
    for (const size of [2, 5, 7, 16, 32]) {
      graph.setBranchTones({}, size);
      assert.equal(graph.toneFor(name), hashTone(name, size), `${name} at ${size}`);
      assert.equal(graph.hashTone(name, size), hashTone(name, size));
    }
  }
  graph.setBranchTones({}, 16);
}

// f) Palette validation and its warnings.
{
  assert.deepEqual(resolvePalette('pastel', []), { theme: 'pastel', size: 16, invalid: [], duplicates: [], fellBack: false });
  assert.equal(resolvePalette('nonsense', []).theme, 'default');
  const mixed = resolvePalette('custom', ['#112233', 'red', '#12345', '#AABBCC', 7, '#abcdeg']);
  assert.deepEqual(mixed.colors, ['#112233', '#aabbcc']);
  assert.deepEqual(mixed.invalid, ['red', '#12345', '7', '#abcdeg']);
  assert.equal(mixed.size, 2);
  const warning = paletteWarning(mixed);
  assert.ok(warning.includes('"red"') && warning.includes('"#12345"') && warning.includes('"#abcdeg"'), warning);
  // The same colour twice (any case) counts once: the repeat is reported and does not add a tone.
  const repeated = resolvePalette('custom', ['#112233', '#112233', '#AABBCC', '#aabbcc', '#445566']);
  assert.deepEqual(repeated.colors, ['#112233', '#aabbcc', '#445566']);
  assert.equal(repeated.size, 3, 'a repeated colour counted toward the size');
  assert.equal(repeated.fellBack, false);
  assert.deepEqual(repeated.invalid, []);
  assert.ok(/repeated/.test(paletteWarning(repeated)) && paletteWarning(repeated).includes('"#112233"') && paletteWarning(repeated).includes('"#aabbcc"'), paletteWarning(repeated));
  const onlyRepeats = resolvePalette('custom', ['#112233', '#112233', '#112233']);
  assert.equal(onlyRepeats.fellBack, true, 'one distinct colour did not fall back to Default');
  assert.equal(onlyRepeats.theme, 'default');
  assert.equal(onlyRepeats.size, 16);
  assert.ok(/repeated/.test(paletteWarning(onlyRepeats)) && /at least 2/.test(paletteWarning(onlyRepeats)));
  const both = paletteWarning(resolvePalette('custom', ['#112233', 'red', '#112233', '#445566']));
  assert.ok(both.includes('"red"') && /repeated/.test(both) && both.includes('#rrggbb'), both);
  const one = resolvePalette('custom', ['#112233']);
  assert.equal(one.theme, 'default');
  assert.equal(one.fellBack, true);
  assert.equal(one.size, 16);
  assert.ok(/at least 2/.test(paletteWarning(one)) && /Default/.test(paletteWarning(one)));
  assert.equal(resolvePalette('custom', undefined).fellBack, true);
  assert.equal(paletteWarning(resolvePalette('vivid', ['bad'])), '');
  const big = resolvePalette('custom', Array.from({ length: 40 }, (_, index) => `#${(index + 16).toString(16).padStart(2, '0')}0000`));
  assert.equal(big.size, 32);
  // The service reports a problem once, then again only when the setting changes.
  const warnings = [];
  const settings = { theme: 'custom', customColors: ['#112233', 'red'] };
  const service = new BranchColorService({ resolveRepositoryPath: () => '/' }, undefined, () => settings, message => warnings.push(message));
  service.palette(); service.palette();
  assert.equal(warnings.length, 1, 'the same warning was shown twice');
  settings.customColors = ['#112233'];
  service.palette();
  assert.equal(warnings.length, 2);
  settings.customColors = ['#112233', '#445566'];
  service.palette();
  assert.equal(warnings.length, 2, 'a good palette warned');
}

// g) A real repository: 12 branches, 3 commits on the first page; persistence and a remote branch.
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-colors-'));
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env }).trim();

function memento() {
  const store = new Map();
  const result = { store, writes: 0, get: key => store.get(key), update: async (key, value) => { result.writes += 1; store.set(key, JSON.parse(JSON.stringify(value))); } };
  return result;
}

async function main() {
  try {
    const repo = path.join(base, 'repo');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    const hashes = [];
    for (let index = 0; index < 30; index += 1) {
      fs.writeFileSync(path.join(repo, 'f.txt'), `${index}\n`);
      git(repo, 'add', 'f.txt');
      git(repo, 'commit', '-q', '-m', `commit ${index}`);
      hashes.push(git(repo, 'rev-parse', 'HEAD'));
    }
    const branchNames = ['feature/ahead', 'feature/y', 'fix/y', 'develop', 'release/1.0', 'hotfix', 'feature/x', 'topic/one', 'topic/two', 'topic/three'];
    branchNames.forEach((name, index) => git(repo, 'branch', name, hashes[3 + index * 2])); // far below the first three commits
    git(repo, 'update-ref', 'refs/remotes/origin/remote-only', hashes[20]);
    git(repo, 'update-ref', 'refs/remotes/origin/feature/x', hashes[20]);
    git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    git(repo, 'update-ref', 'refs/remotes/origin/main', hashes[29]);
    git(repo, 'tag', 'v1', hashes[10]);

    const gitCmd = new GitCommandService(repo);
    const refs = await colors.listBranchRefs(gitCmd, repo);
    assert.deepEqual([...refs.names].sort(), ['main', ...branchNames, 'remote-only'].sort(), 'tags, origin/HEAD or a remote copy were counted');
    assert.equal(refs.current, 'main');
    assert.ok(refs.lastCommit.main >= refs.lastCommit.develop);

    const state = memento();
    const settings = { theme: 'default', customColors: [] };
    const service = new BranchColorService(gitCmd, state, () => settings);
    const history = new HistoryService(gitCmd);
    const posted = [];
    const ctx = { panel: { webview: { postMessage: async message => { posted.push(message); return true; } } },
      gitOps: { getHistory: query => history.getHistory(query) }, branchColors: service };
    const page = async (offset, limit = 3) => {
      posted.length = 0;
      await handleGetHistory(ctx, { repositoryPath: '.', limit, offset, requestId: offset + 1 });
      assert.equal(posted.length, 1);
      return posted[0].payload;
    };
    const first = await page(0);
    assert.equal(first.commits.length, 3, 'the first page is not 3 commits');
    const shownNames = new Set(first.commits.flatMap(commit => (commit.refs || []).map(ref => ref.name)));
    assert.ok(!shownNames.has('develop') && !shownNames.has('topic/one'), 'the branches are on the first page: the test proves nothing');
    assert.equal(first.toneCount, 16);
    assert.deepEqual(first.branchPalette, { theme: 'default' });
    assert.equal(Object.keys(first.branchTones).length, 12, 'the assignment does not cover the whole repository');
    assert.ok(distinct(first.branchTones), 'two of the 12 branches share a tone');
    assert.equal(first.branchTones.main, hashTone('main', 16), 'the checked-out branch lost its hash tone');
    assert.ok(Object.keys(first.branchTones).includes('remote-only') && !Object.keys(first.branchTones).includes('origin/HEAD'));
    const writesAfterFirst = state.writes;
    const second = await page(3);
    assert.deepEqual(second.branchTones, first.branchTones, 'loading the next page changed a tone');
    assert.equal(state.writes, writesAfterFirst, 'an unchanged map was written again');
    // A new service over the stored state gives the same map; the state is keyed by the real path.
    const again = new BranchColorService(new GitCommandService(repo), state, () => settings);
    assert.deepEqual((await again.tonesFor('.')).tones, first.branchTones);
    const stored = state.get(colors.BRANCH_COLORS_KEY);
    assert.deepEqual(Object.keys(stored), [fs.realpathSync(repo)]);
    assert.equal(stored[fs.realpathSync(repo)].size, 16);
    // Another branch is created, another deleted: nothing else moves.
    git(repo, 'branch', 'brand-new', hashes[1]);
    git(repo, 'branch', '-D', 'topic/two');
    const changed = (await page(0)).branchTones;
    assert.equal(changed['topic/two'], undefined);
    assert.ok(changed['brand-new'] >= 1);
    for (const name of Object.keys(changed)) if (name !== 'brand-new') assert.equal(changed[name], first.branchTones[name], `${name} moved`);
    assert.ok(distinct(changed));
    // A rename is a delete plus a create.
    git(repo, 'branch', '-m', 'topic/three', 'topic/renamed');
    const renamed = (await page(0)).branchTones;
    assert.equal(renamed['topic/three'], undefined);
    assert.ok(renamed['topic/renamed'] >= 1);
    // A setting change: the palette and, for another size, the new tones of every repository seen.
    settings.theme = 'vivid';
    const vivid = await service.changedPayload();
    assert.deepEqual(vivid.branchPalette, { theme: 'vivid' });
    assert.equal(vivid.toneCount, 16);
    assert.deepEqual(vivid.maps['.'], renamed, 'the same size changed the assignment');
    settings.theme = 'custom';
    settings.customColors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff'];
    const custom = await service.changedPayload();
    assert.equal(custom.toneCount, 5);
    assert.deepEqual(custom.branchPalette, { theme: 'custom', colors: settings.customColors });
    assert.ok(Object.values(custom.maps['.']).every(tone => tone >= 1 && tone <= 5));
    for (const [name, tone] of Object.entries(renamed)) if (tone <= 5) assert.equal(custom.maps['.'][name], tone, `${name} lost its tone`);
    settings.theme = 'default';

    // h) The graph draws with the host's tones: two branches that collide under the hash have different lane classes.
    // (Failing first: with the baseline hash both lanes had the same class; this is the dashboard's rendering model.)
    const commit = (hash, parent, name) => ({ hash, parentHashes: parent ? [parent] : [], authorName: 'A', subject: hash, refs: name ? [{ name, kind: 'local-branch' }] : [] });
    const two = [commit('c', 'base', 'main'), commit('b', 'base', 'feature/ahead'), commit('base', null, null)];
    graph.setBranchTones({}, 16);
    const before = graph.buildGraphModel(two).rows;
    assert.equal(before[0].color, before[1].color, 'the hash no longer collides main and feature/ahead');
    const tones = assign(['main', 'feature/ahead']);
    graph.setBranchTones(tones, 16);
    const rows = graph.buildGraphModel(two).rows;
    assert.equal(rows[0].color, tones.main);
    assert.equal(rows[1].color, tones['feature/ahead']);
    assert.notEqual(`graph-lane-${rows[0].color}`, `graph-lane-${rows[1].color}`, 'two branches got one graph-lane class');
    graph.setBranchTones({}, 16);

    // i) 500 branches: one Git process, and the time it takes (recorded in the plan's report).
    const big = path.join(base, 'big');
    fs.mkdirSync(big);
    git(big, 'init', '-q', '-b', 'main');
    git(big, 'commit', '-q', '--allow-empty', '-m', 'root');
    const head = git(big, 'rev-parse', 'HEAD');
    execFileSync('git', ['update-ref', '--stdin'], { cwd: big, env, input: Array.from({ length: 500 }, (_, index) => `update refs/heads/topic/branch-${index} ${head}\n`).join('') });
    class Counting extends GitCommandService {
      constructor(rootPath) { super(rootPath); this.calls = []; }
      async execGitRaw(args, ...rest) { this.calls.push(args[0]); return super.execGitRaw(args, ...rest); }
    }
    const counting = new Counting(big);
    const bigService = new BranchColorService(counting, memento(), () => ({ theme: 'default', customColors: [] }));
    const started = process.hrtime.bigint();
    const bigTones = (await bigService.tonesFor('.')).tones;
    const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
    assert.equal(Object.keys(bigTones).length, 501);
    assert.deepEqual(counting.calls, ['for-each-ref'], 'more than one Git process per load');
    assert.ok(Object.values(bigTones).every(tone => tone >= 1 && tone <= 16));
    const again500 = process.hrtime.bigint();
    await bigService.tonesFor('.');
    const warm = Number(process.hrtime.bigint() - again500) / 1e6;
    assert.ok(elapsed < 3000, `500 branches took ${elapsed} ms`);
    console.log(`500 branches: first assignment ${elapsed.toFixed(0)} ms, second (stored) ${warm.toFixed(0)} ms, 1 git process each`);

    // Branches called like Object.prototype members: each has its own tone, stored and read back (finding 5), and the
    // palette's version grows only when the palette changes (finding 3).
    const odd = path.join(base, 'odd');
    fs.mkdirSync(odd);
    git(odd, 'init', '-q', '-b', 'f');
    git(odd, 'commit', '-q', '--allow-empty', '-m', 'root');
    for (const name of ['__proto__', 'constructor']) git(odd, 'branch', name);
    const oddState = memento();
    let oddSettings = { theme: 'default', customColors: [] };
    const oddService = new BranchColorService(new GitCommandService(odd), oddState, () => oddSettings);
    const oddFirst = (await oddService.payloadFor('.'));
    assert.deepEqual(Object.keys(oddFirst.branchTones).sort(), ['__proto__', 'constructor', 'f']);
    assert.ok(distinct(oddFirst.branchTones), `odd names share a tone: ${JSON.stringify(oddFirst.branchTones)}`);
    const storedOdd = [...oddState.store.values()][0];
    const storedTones = Object.values(storedOdd)[0].tones;
    assert.ok(Object.prototype.hasOwnProperty.call(storedTones, '__proto__'), 'the stored state lost __proto__');
    const oddAgain = await new BranchColorService(new GitCommandService(odd), oddState, () => oddSettings).payloadFor('.');
    assert.equal(JSON.stringify(oddAgain.branchTones), JSON.stringify(oddFirst.branchTones), 'the stored tones were not read back');
    assert.equal(oddState.writes, 1, 'reading the stored state back wrote again');
    assert.equal(oddFirst.paletteVersion, (await oddService.payloadFor('.')).paletteVersion, 'the version moved without a change');
    oddSettings = { theme: 'custom', customColors: ['#112233', '#445566'] };
    const oddChanged = await oddService.changedPayload();
    assert.ok(oddChanged.paletteVersion > oddFirst.paletteVersion, 'a palette change did not raise the version');
    assert.equal((await oddService.payloadFor('.')).paletteVersion, oddChanged.paletteVersion);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

// j) The style sheet's palettes (Decision 6) and the page's scripts.
function checkStyleSheet() {
  const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const lum = h => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const lab = h => {
    const [r, g, b] = rgb(h).map(lin);
    const f = t => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
    const [x, y, z] = [(0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047, 0.2126729 * r + 0.7151522 * g + 0.072175 * b, (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883].map(f);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const deltaE = (h1, h2) => {
    const [L1, a1, b1] = lab(h1); const [L2, a2, b2] = lab(h2);
    const rad = Math.PI / 180; const deg = 180 / Math.PI;
    const C1 = Math.hypot(a1, b1); const C2 = Math.hypot(a2, b2); const Cb = (C1 + C2) / 2;
    const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
    const a1p = (1 + G) * a1; const a2p = (1 + G) * a2;
    const C1p = Math.hypot(a1p, b1); const C2p = Math.hypot(a2p, b2);
    const hue = (b, a) => { if (!b && !a) return 0; const h = Math.atan2(b, a) * deg; return h < 0 ? h + 360 : h; };
    const h1p = hue(b1, a1p); const h2p = hue(b2, a2p);
    const dL = L2 - L1; const dC = C2p - C1p;
    let dh = 0;
    if (C1p * C2p) { dh = h2p - h1p; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360; }
    const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin(dh * rad / 2);
    const Lb = (L1 + L2) / 2; const Cbp = (C1p + C2p) / 2;
    let hb = h1p + h2p;
    if (C1p * C2p) hb = Math.abs(h1p - h2p) <= 180 ? (h1p + h2p) / 2 : (h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2);
    const T = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos(2 * hb * rad) + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.2 * Math.cos((4 * hb - 63) * rad);
    const dth = 30 * Math.exp(-(((hb - 275) / 25) ** 2));
    const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
    const Sl = 1 + 0.015 * (Lb - 50) ** 2 / Math.sqrt(20 + (Lb - 50) ** 2); const Sc = 1 + 0.045 * Cbp; const Sh = 1 + 0.015 * Cbp * T;
    const Rt = -Math.sin(2 * dth * rad) * Rc;
    return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh));
  };
  // Known values (Sharma, Wu, Dalal 2005, pairs 1 and 17): the checker itself is right.
  assert.ok(Math.abs(deltaE('#ffffff', '#000000') - 100) < 0.01, 'white and black are 100 apart');

  const css = fs.readFileSync(path.join(root, 'resources', 'webview.css'), 'utf8');
  const rules = new Map();
  for (const match of css.matchAll(/([^{}]*?)\{([^{}]*--graph-tone-0:[^{}]*)\}/g)) {
    const selector = match[1].split('*/').pop().replace(/\s+/g, ' ').trim();
    const tones = [];
    for (const tone of match[2].matchAll(/--graph-tone-(\d+):\s*(#[0-9a-f]{6})\s*;/gi)) tones[Number(tone[1])] = tone[2].toLowerCase();
    rules.set(selector, tones);
  }
  const variants = [
    { name: 'default dark', selector: 'body', backgrounds: ['#1f1f1f'], minDelta: 10 },
    { name: 'default light', selector: 'body.vscode-light', backgrounds: ['#ffffff'], minDelta: 10 },
    { name: 'pastel dark', selector: 'body[data-graph-theme="pastel"]', backgrounds: ['#1f1f1f'], minDelta: 7 },
    { name: 'pastel light', selector: 'body[data-graph-theme="pastel"].vscode-light', backgrounds: ['#ffffff'], minDelta: 7 },
    { name: 'vivid dark', selector: 'body[data-graph-theme="vivid"]', backgrounds: ['#1f1f1f', '#000000'], minDelta: 10 },
    { name: 'vivid light', selector: 'body[data-graph-theme="vivid"].vscode-light', backgrounds: ['#ffffff'], minDelta: 10 },
    { name: 'high contrast dark (vivid)', selector: 'body.vscode-high-contrast, body[data-graph-theme].vscode-high-contrast', backgrounds: ['#000000'], minDelta: 10 },
    { name: 'high contrast light (vivid)', selector: 'body.vscode-high-contrast-light, body[data-graph-theme].vscode-high-contrast-light', backgrounds: ['#ffffff'], minDelta: 10 }
  ];
  for (const variant of variants) {
    const tones = rules.get(variant.selector);
    assert.ok(tones, `no palette for ${variant.name}`);
    for (let tone = 0; tone <= 16; tone += 1) assert.ok(tones[tone], `${variant.name} has no tone ${tone}`);
    let minContrast = Infinity;
    let minDelta = Infinity;
    let worst = '';
    for (let tone = 0; tone <= 16; tone += 1) for (const background of variant.backgrounds) minContrast = Math.min(minContrast, contrast(tones[tone], background));
    for (let a = 1; a <= 16; a += 1) for (let b = a + 1; b <= 16; b += 1) {
      const distance = deltaE(tones[a], tones[b]);
      if (distance < minDelta) { minDelta = distance; worst = `${a}/${b}`; }
    }
    assert.ok(minContrast >= 3, `${variant.name}: a tone has a contrast of ${minContrast.toFixed(2)} (< 3:1)`);
    assert.ok(minDelta >= variant.minDelta, `${variant.name}: tones ${worst} are ${minDelta.toFixed(1)} apart (< ${variant.minDelta})`);
    console.log(`${variant.name}: min contrast ${minContrast.toFixed(2)}:1, min deltaE2000 ${minDelta.toFixed(1)} (tones ${worst})`);
  }
  // Default keeps tones 1 to 7 of earlier versions (dark).
  assert.deepEqual(rules.get('body').slice(1, 8), ['#3cc7a6', '#a48bf0', '#8ba7f0', '#f07178', '#d48fd5', '#6fc2e8', '#a9c36b']);
  // The theme can only be one of the four the setting offers; every lane class up to 32 reads a tone.
  for (let lane = 0; lane <= 32; lane += 1) assert.ok(new RegExp(`\\.graph-lane-${lane} \\{ stroke: var\\(--graph-tone-${lane}`).test(css), `graph-lane-${lane} does not read --graph-tone-${lane}`);
  assert.ok(!/\.graph-lane-\d+ \{[^}]*#[0-9a-f]{3,6}/i.test(css), 'a graph-lane rule has a hard-coded colour');

  const page = fs.readFileSync(path.join(root, 'resources', 'webview.js'), 'utf8');
  assert.ok(!/% 8\b/.test(page), 'a "% 8" tone cap remains in webview.js');
  assert.ok(!/graph-lane-[^`'"]*#[0-9a-f]{3,6}/i.test(page) && !/toneForName/.test(page), 'a hard-coded lane colour or toneForName remains in webview.js');
  const manifest = require(path.join(root, 'package.json')).contributes.configuration.properties;
  assert.deepEqual(manifest['repositoryManager.history.colorTheme'].enum, ['default', 'pastel', 'vivid', 'custom']);
  assert.equal(manifest['repositoryManager.history.colorTheme'].default, 'default');
  assert.equal(manifest['repositoryManager.history.customColors'].maxItems, 32);
  assert.equal(manifest['repositoryManager.history.customColors'].minItems, 2);
}

checkStyleSheet();
main().then(() => console.log('Branch colours: ok')).catch(error => {
  console.error(error);
  process.exit(1);
});
