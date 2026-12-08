// The internal export (docs/internal-version.md, scripts/internal/): a copy of the repository whose outside
// properties are placeholders, filled from a config file by apply.js. The test works on a temporary clone of
// the working tree (never the repository itself) and exports it into temporary folders.
// The leak terms are read from rules.json, so this file spells none of them and can ship inside a copy.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const internal = path.join(root, 'scripts', 'internal');

// Inside an exported copy there is no export script to test; the copy records itself in .internal/.
if (fs.existsSync(path.join(root, '.internal', 'manifest.json'))) {
  console.log('internal export smoke skipped: this is an exported copy');
  process.exit(0);
}

assert.ok(fs.existsSync(path.join(internal, 'export.js')), 'scripts/internal/export.js is missing');
assert.ok(fs.existsSync(path.join(internal, 'apply.js')), 'scripts/internal/apply.js is missing');
const rules = JSON.parse(fs.readFileSync(path.join(internal, 'rules.json'), 'utf8'));
const terms = rules.leakTerms;
assert.ok(Array.isArray(terms) && terms.length >= 5, 'the leak list is in rules.json');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'repository-manager-export-'));
const clone = path.join(base, 'clone');

function run(script, args, cwd) {
  const result = childProcess.spawnSync(process.execPath, [script, ...args], { cwd: cwd || base, encoding: 'utf8' });
  return { code: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout, stderr: result.stderr };
}
const exportScript = path.join(clone, 'scripts', 'internal', 'export.js');
const exportTo = (out, args) => run(exportScript, ['--out', out, ...(args || [])]);
// Built from pieces so this file holds no placeholder itself and is not a template in a copy.
const placeholder = key => `{${'{'}${key}}}`;
const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');
const readJson = (dir, file) => JSON.parse(read(dir, file));
const writeConfig = (file, config) => fs.writeFileSync(file, JSON.stringify(config, null, 2));

function walk(dir, found) {
  found = found || [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, found); else found.push(full);
  }
  return found;
}
function hashes(dir) {
  const result = {};
  for (const file of walk(dir)) result[path.relative(dir, file)] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return result;
}
// Every term, case-insensitively, in every file name and every file's bytes (the PNG included).
function leaks(dir) {
  const found = [];
  for (const file of walk(dir)) {
    const relative = path.relative(dir, file);
    const bytes = fs.readFileSync(file).toString('latin1').toLowerCase();
    for (const term of terms) {
      if (relative.toLowerCase().includes(term.toLowerCase())) found.push(`${relative} (name): ${term}`);
      if (bytes.includes(term.toLowerCase())) found.push(`${relative}: ${term}`);
    }
  }
  return found;
}

try {
  // ---- A clone of the working tree: tracked and new files, indexed, never committed.
  // Tracked files plus untracked-but-not-ignored regular files. Git lists an untracked nested
  // repository or worktree as one directory entry ("dir/"); lstat skips it and any symlink.
  const list = args => childProcess.execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const listed = [...new Set([...list(['ls-files', '-z']), ...list(['ls-files', '-o', '--exclude-standard', '-z'])])];
  let copied = 0;
  for (const file of listed) {
    const from = path.join(root, file);
    let stat;
    try { stat = fs.lstatSync(from); } catch { continue; } // deleted but still tracked
    if (!stat.isFile()) continue;
    fs.mkdirSync(path.dirname(path.join(clone, file)), { recursive: true });
    fs.copyFileSync(from, path.join(clone, file));
    copied++;
  }
  assert.ok(copied > 0 && fs.existsSync(path.join(clone, 'package.json')), 'the clone holds the working tree files');
  childProcess.execFileSync('git', ['init', '-q'], { cwd: clone });
  childProcess.execFileSync('git', ['add', '-A'], { cwd: clone });
  assert.ok(fs.existsSync(exportScript), 'the clone holds the export script');

  // ---- Shareable copy: no config, every placeholder kept.
  const plain = path.join(base, 'plain');
  let result = exportTo(plain);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(leaks(plain), [], 'the shareable copy holds no leak term');
  for (const gone of ['docs/plans', 'docs/agent-harness.md', '.claude/settings.json', 'scripts/internal/export.js', 'scripts/internal/rules.json']) {
    assert.ok(!fs.existsSync(path.join(plain, gone)), `${gone} is not in the copy`);
  }
  for (const kept of ['scripts/internal/apply.js', 'internal.config.example.json', 'docs/internal-version.md', 'package.json', '.internal/manifest.json']) {
    assert.ok(fs.existsSync(path.join(plain, kept)), `${kept} is in the copy`);
  }
  assert.ok(!fs.existsSync(path.join(plain, 'node_modules')) && !fs.existsSync(path.join(plain, '.git')), 'no node_modules and no .git');
  const headings = read(plain, 'CHANGELOG.md').split('\n').filter(line => line.startsWith('## ['));
  assert.equal(headings.length, 2, `the changelog keeps [Unreleased] and the newest release, not ${headings}`);
  assert.match(headings[0], /^## \[Unreleased\]/);
  assert.match(headings[1], new RegExp(`^## \\[${readJson(clone, 'package.json').version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`));
  assert.ok(!/^- Use the skills from/m.test(read(plain, 'AGENTS.md')), 'the Skills bullet is gone');
  assert.ok(read(plain, 'package.json').includes(`${placeholder('REPO_URL')}/issues`), 'bugs.url is the repository URL and /issues');
  assert.equal(readJson(plain, '.internal/manifest.json').templates.includes('package.json'), true);
  assert.ok(fs.existsSync(path.join(plain, '.internal', 'template', 'package.json')), 'the template of a placeholder file is saved');
  // The neutral test fixtures keep their meaning: their initials and assertions are changed together.
  assert.ok(read(plain, 'src/test/uiSnapshots.js').includes('["TU","TU","TH"]'));
  const plainApply = path.join(plain, 'scripts', 'internal', 'apply.js');
  result = run(plainApply, ['--check'], plain);
  assert.notEqual(result.code, 0, 'the check fails while placeholders are unfilled');
  assert.match(result.out, /ORG/);
  assert.match(result.out, /REPO_URL/);

  // ---- Configured copy: placeholders filled by the export itself.
  const config = { ORG: 'acme', REPO_URL: 'https://git.acme.test/tools/rm', SKILLS_REPO: 'acme/skills', PUBLISHER: 'acme-tools' };
  const configFile = path.join(base, 'acme.json');
  writeConfig(configFile, config);
  const configured = path.join(base, 'configured');
  result = exportTo(configured, ['--config', configFile]);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(leaks(configured), []);
  let manifest = readJson(configured, 'package.json');
  assert.equal(manifest.repository.url, config.REPO_URL);
  assert.equal(manifest.bugs.url, `${config.REPO_URL}/issues`);
  assert.equal(manifest.homepage, `${config.REPO_URL}#readme`);
  assert.equal(manifest.publisher, 'acme-tools');
  assert.equal(manifest.scripts.package, 'vsce package --no-rewrite-relative-links', 'packaging needs no GitHub or GitLab URL');
  assert.deepEqual(manifest.contributes.configuration.properties['repositoryManager.studio.skillSources'].default, ['acme/skills']);
  assert.ok(read(configured, 'README.md').includes(`(${config.REPO_URL}/releases)`));
  assert.ok(read(configured, 'src/studio/studioChat.ts').includes("placeHolder: 'acme/skills'"));
  assert.ok(read(configured, 'docs/agent-studio.md').includes('acme/skills'));
  assert.ok(!/\{\{(ORG|REPO_URL|SKILLS_REPO|PUBLISHER)\}\}/.test(walk(configured).filter(file => !file.includes(`${path.sep}.internal${path.sep}`) && !file.endsWith('.png')).map(file => fs.readFileSync(file, 'latin1')).join('\n')), 'no placeholder is left');
  const fixtures = read(configured, 'src/test/uiSnapshots.js');
  assert.ok(fixtures.includes('Test User') && fixtures.includes('test@example.com') && fixtures.includes('["TU","TU","TH"]'));
  assert.ok(read(configured, 'src/test/studioSkillsSmoke.js').includes("'example-org/skills': 'example-org/skills'"));
  const configuredApply = path.join(configured, 'scripts', 'internal', 'apply.js');
  result = run(configuredApply, ['--config', configFile, '--check'], configured);
  assert.equal(result.code, 0, result.out);

  // ---- Re-apply with a changed config: every property follows, and only manifest files change.
  const before = hashes(configured);
  const changed = { ORG: 'acme2', REPO_URL: 'https://git.acme2.test/tools/rm', SKILLS_REPO: 'acme2/skills', PUBLISHER: 'acme2-tools' };
  writeConfig(path.join(configured, 'internal.config.json'), changed);
  result = run(configuredApply, [], configured);
  assert.equal(result.code, 0, result.out);
  manifest = readJson(configured, 'package.json');
  assert.equal(manifest.repository.url, changed.REPO_URL);
  assert.equal(manifest.bugs.url, `${changed.REPO_URL}/issues`);
  assert.equal(manifest.publisher, 'acme2-tools');
  assert.deepEqual(manifest.contributes.configuration.properties['repositoryManager.studio.skillSources'].default, ['acme2/skills']);
  const after = hashes(configured);
  const templates = readJson(configured, '.internal/manifest.json').templates;
  const touched = Object.keys(after).filter(file => before[file] !== after[file] && file !== 'internal.config.json');
  assert.ok(touched.length > 0 && touched.every(file => templates.includes(file.split(path.sep).join('/'))), `only templated files changed: ${touched}`);
  assert.deepEqual(Object.keys(after).filter(file => !(file in before)), ['internal.config.json']);
  assert.ok(!/acme(?!2)/.test(read(configured, 'package.json')), 'no former value is left in package.json');
  assert.ok(!read(configured, 'README.md').includes('git.acme.test') && read(configured, 'README.md').includes('git.acme2.test'));
  result = run(configuredApply, ['--check'], configured);
  assert.equal(result.code, 0, result.out);
  // Applying twice changes nothing more.
  result = run(configuredApply, [], configured);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(hashes(configured), after);
  // A key the config lacks leaves its placeholder and is reported.
  writeConfig(path.join(configured, 'internal.config.json'), { ORG: 'acme2' });
  result = run(configuredApply, [], configured);
  assert.notEqual(result.code, 0);
  assert.match(result.out, /REPO_URL/);
  assert.ok(read(configured, 'package.json').includes(placeholder('REPO_URL')), 'a missing key leaves its placeholder');
  // Apply refuses an unknown key and a value that is not a string.
  writeConfig(path.join(configured, 'internal.config.json'), Object.assign({}, changed, { COLOUR: 'blue' }));
  assert.notEqual(run(configuredApply, [], configured).code, 0);
  writeConfig(path.join(configured, 'internal.config.json'), Object.assign({}, changed, { SKILLS_REPO: 7 }));
  assert.notEqual(run(configuredApply, [], configured).code, 0);

  // ---- Empty optional keys.
  const emptyConfig = path.join(base, 'empty.json');
  writeConfig(emptyConfig, { ORG: 'acme', REPO_URL: 'https://git.acme.test/tools/rm', SKILLS_REPO: '', PUBLISHER: '' });
  const empty = path.join(base, 'empty');
  result = exportTo(empty, ['--config', emptyConfig]);
  assert.equal(result.code, 0, result.out);
  manifest = readJson(empty, 'package.json');
  assert.deepEqual(manifest.contributes.configuration.properties['repositoryManager.studio.skillSources'].default, []);
  assert.equal(manifest.publisher, readJson(clone, 'package.json').publisher);
  assert.ok(read(empty, 'src/studio/studioChat.ts').includes("placeHolder: 'owner/repository'"));

  // ---- Refusals.
  const occupied = path.join(base, 'occupied');
  fs.mkdirSync(occupied);
  fs.writeFileSync(path.join(occupied, 'keep.txt'), 'mine');
  const occupiedBefore = hashes(occupied);
  result = exportTo(occupied);
  assert.notEqual(result.code, 0, 'a non-empty --out is refused');
  assert.deepEqual(hashes(occupied), occupiedBefore, 'nothing in it changed');
  assert.deepEqual(fs.readdirSync(occupied), ['keep.txt']);
  // An empty folder is fine.
  const emptyFolder = path.join(base, 'empty-folder');
  fs.mkdirSync(emptyFolder);
  assert.equal(exportTo(emptyFolder).code, 0);

  // A path outside the repository that is (or sits under) a link into it is refused, by where it leads.
  const linkIn = path.join(base, 'link-into-clone');
  fs.symlinkSync(clone, linkIn, 'dir');
  for (const out of [linkIn, path.join(linkIn, 'exported')]) {
    result = exportTo(out);
    assert.notEqual(result.code, 0, `--out ${out} leads into the repository and is refused`);
    assert.match(result.out, /outside the repository/);
  }
  assert.ok(!fs.existsSync(path.join(clone, 'exported')), 'nothing was written inside the repository');

  const unknownConfig = path.join(base, 'unknown.json');
  writeConfig(unknownConfig, Object.assign({}, config, { COLOUR: 'blue' }));
  const unknownOut = path.join(base, 'unknown-out');
  assert.notEqual(exportTo(unknownOut, ['--config', unknownConfig]).code, 0, 'an unknown key is refused');
  assert.ok(!fs.existsSync(unknownOut), 'and nothing is written');
  const typeConfig = path.join(base, 'type.json');
  writeConfig(typeConfig, Object.assign({}, config, { ORG: 7 }));
  assert.notEqual(exportTo(path.join(base, 'type-out'), ['--config', typeConfig]).code, 0, 'a value that is not a string is refused');

  const leakConfig = path.join(base, 'leak.json');
  writeConfig(leakConfig, Object.assign({}, config, { ORG: `${terms[0]}-labs` }));
  const leakOut = path.join(base, 'leak-out');
  result = exportTo(leakOut, ['--config', leakConfig]);
  assert.notEqual(result.code, 0, 'a config value with a leak term is refused');
  assert.ok(!fs.existsSync(leakOut), 'before anything is written');

  // A leak planted in a tracked file fails the export and names file:line.
  const readme = path.join(clone, 'README.md');
  const original = fs.readFileSync(readme, 'utf8');
  const lines = original.split('\n');
  lines.splice(2, 0, `Maintained by ${terms[3]}.`);
  fs.writeFileSync(readme, lines.join('\n'));
  try {
    const plantedOut = path.join(base, 'planted');
    result = exportTo(plantedOut);
    assert.notEqual(result.code, 0, 'a planted leak fails the export');
    assert.match(result.out, /README\.md:3\b/, `the hit is named: ${result.out}`);
    assert.ok(fs.existsSync(plantedOut), 'the folder is left for inspection');
  } finally {
    fs.writeFileSync(readme, original);
  }

  // ---- The VSIX does not take the scripts along.
  assert.ok(read(root, '.vscodeignore').split('\n').includes('scripts/**'), '.vscodeignore excludes scripts/**');
  assert.ok(read(root, 'package.json').includes('internalExportSmoke.js'), 'this test is in the test script');
  console.log('internal export smoke passed');
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
