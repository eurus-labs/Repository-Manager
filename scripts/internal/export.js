#!/usr/bin/env node
// Exports an internal copy of this repository (docs/internal-version.md): the tracked files, minus what the
// rules drop, with every outside reference replaced by a placeholder, then filled from a config file.
//
//   node scripts/internal/export.js --out <dir> [--config <file>]
//
// The copy is built in memory first, so a rule that no longer matches fails before anything is written. The
// export never deletes or overwrites: --out must not exist, or be an empty folder.
'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const apply = require('./apply.js');

const root = path.resolve(__dirname, '..', '..');
const rules = JSON.parse(fs.readFileSync(path.join(__dirname, 'rules.json'), 'utf8'));
const BINARY_EXTENSIONS = new Set(['.png', '.ico', '.vsix']);

function fail(message) {
  const error = new Error(message);
  error.reported = true;
  return error;
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === '--out' || argument === '--config') {
      const value = argv[++index];
      if (!value) throw fail(`${argument} needs a value.`);
      options[argument.slice(2)] = value;
    } else {
      throw fail(`Unknown argument ${argument}. Usage: export.js --out <dir> [--config <file>]`);
    }
  }
  if (!options.out) throw fail('--out <dir> is required. Usage: export.js --out <dir> [--config <file>]');
  return options;
}

const hasLeak = text => rules.leakTerms.find(term => text.toLowerCase().includes(term.toLowerCase()));

function isRemoved(file) {
  return rules.remove.some(entry => (entry.endsWith('/') ? file.startsWith(entry) : file === entry));
}

function isBinary(file, buffer) {
  return BINARY_EXTENSIONS.has(path.extname(file).toLowerCase()) || buffer.includes(0);
}

function applyEdit(edit, text) {
  if (edit.op === 'keepReleases') {
    const lines = text.split('\n');
    const headings = lines.reduce((found, line, index) => (line.startsWith('## [') ? found.concat(index) : found), []);
    // headings[0] is [Unreleased]; keep it and the newest `count` releases.
    const cut = headings[edit.count + 1];
    if (cut === undefined) return text;
    return `${lines.slice(0, cut).join('\n').replace(/\s+$/, '')}\n`;
  }
  if (edit.op === 'removeLines') {
    const lines = text.split('\n');
    const kept = lines.filter(line => !line.includes(edit.containing));
    return kept.length === lines.length ? text : kept.join('\n');
  }
  throw fail(`Unknown edit op ${edit.op} in rules.json.`);
}

// Specific rules first (file-scoped), then longest first, so a shorter rule never splits a longer match.
const orderedReplacements = rules.replacements
  .map((rule, index) => Object.assign({ index, matched: 0 }, rule))
  .sort((a, b) => (b.files ? 1 : 0) - (a.files ? 1 : 0) || b.from.length - a.from.length || a.index - b.index);

function transform(file, text, usage) {
  for (const edit of rules.edits) {
    if (edit.file !== file) continue;
    const next = applyEdit(edit, text);
    if (next !== text) usage.edits.add(edit);
    text = next;
  }
  for (const rule of orderedReplacements) {
    if (rule.files && !rule.files.includes(file)) continue;
    const pieces = text.split(rule.from);
    if (pieces.length === 1) continue;
    rule.matched += pieces.length - 1;
    text = pieces.join(rule.to);
  }
  return text;
}

function hasPlaceholder(text) {
  return Array.from(text.matchAll(apply.PLACEHOLDER)).some(match => Object.prototype.hasOwnProperty.call(apply.KEYS, match[1]));
}

function trackedFiles() {
  const output = childProcess.execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  return output.split('\0').filter(Boolean);
}

// Where a path leads once links are followed: its deepest existing ancestor resolved, then the rest.
function canonical(target) {
  const rest = [];
  let current = path.resolve(target);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    rest.unshift(path.basename(current));
    current = parent;
  }
  return path.join(fs.realpathSync(current), ...rest);
}

function prepareOut(out) {
  // By where both lead, so a link outside the repository that points into it is refused too.
  const relative = path.relative(canonical(root), canonical(out));
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) throw fail('--out must be outside the repository.');
  if (fs.existsSync(out)) {
    if (!fs.statSync(out).isDirectory()) throw fail(`${out} exists and is not a folder.`);
    if (fs.readdirSync(out).length) throw fail(`${out} is not empty. The export never overwrites: use a new or empty folder.`);
  }
}

function build() {
  const usage = { edits: new Set() };
  const entries = [];
  const templates = [];
  for (const file of trackedFiles()) {
    if (isRemoved(file)) continue;
    const source = path.join(root, file);
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) throw fail(`${file} is a symbolic link; the export does not copy links.`);
    const target = Object.prototype.hasOwnProperty.call(rules.move, file) ? rules.move[file] : file;
    const buffer = fs.readFileSync(source);
    if (isBinary(file, buffer)) {
      entries.push({ path: target, content: buffer, mode: stat.mode & 0o777 });
      continue;
    }
    const text = transform(file, buffer.toString('utf8'), usage);
    entries.push({ path: target, content: text, mode: stat.mode & 0o777 });
    if (hasPlaceholder(text)) templates.push(target);
  }
  const problems = [];
  for (const edit of rules.edits) if (!usage.edits.has(edit)) problems.push(`edit ${edit.op} on ${edit.file} changed nothing`);
  for (const rule of orderedReplacements) if (!rule.matched && !rule.optional) problems.push(`replacement "${rule.from.slice(0, 60)}" matched nothing`);
  const tracked = trackedFiles();
  for (const entry of rules.remove) if (!tracked.some(file => (entry.endsWith('/') ? file.startsWith(entry) : file === entry))) problems.push(`removal ${entry} names no tracked file`);
  if (problems.length) throw fail(`rules.json no longer fits the repository:\n  ${problems.join('\n  ')}`);
  return { entries, templates };
}

function write(out, entries, templates) {
  fs.mkdirSync(out, { recursive: true });
  const put = (relative, content, mode) => {
    const target = path.join(out, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, mode === undefined ? undefined : { mode });
    if (mode !== undefined) fs.chmodSync(target, mode);
  };
  for (const entry of entries) put(entry.path, entry.content, entry.mode);
  templates.sort();
  for (const relative of templates) put(path.join('.internal', 'template', relative), entries.find(entry => entry.path === relative).content);
  put(path.join('.internal', 'manifest.json'), `${JSON.stringify({ version: 1, templates }, null, 2)}\n`);
}

function leakHits(out) {
  const hits = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      const relative = path.relative(out, full).split(path.sep).join('/');
      const nameTerm = hasLeak(relative);
      if (nameTerm) hits.push(`${relative}: the path holds "${nameTerm}"`);
      if (entry.isDirectory()) { walk(full); continue; }
      const buffer = fs.readFileSync(full);
      if (isBinary(relative, buffer)) continue;
      buffer.toString('utf8').split('\n').forEach((line, index) => {
        const term = hasLeak(line);
        if (term) hits.push(`${relative}:${index + 1}: "${term}"`);
      });
    }
  };
  walk(out);
  return hits;
}

function main(argv) {
  const options = parseArgs(argv);
  const out = path.resolve(options.out);
  let values;
  if (options.config) {
    values = apply.loadConfig(path.resolve(options.config));
    for (const [key, value] of Object.entries(values)) {
      if (hasLeak(value)) throw fail(`Config key ${key} holds a term the copy must not contain. Nothing was written.`);
    }
  }
  prepareOut(out);
  const { entries, templates } = build();
  write(out, entries, templates);
  console.log(`Exported ${entries.length} files to ${out} (${templates.length} with placeholders; templates in .internal/template/).`);

  let status = 0;
  if (values) {
    const result = apply.apply({ root: out, values });
    console.log(`Applied ${path.basename(options.config)}: ${result.rendered.length} of ${result.total} templated files rendered.`);
    if (result.unfilled.length) {
      console.error(`Unfilled keys, their placeholders stay: ${result.unfilled.map(key => `{{${key}}}`).join(', ')}`);
      status = 1;
    }
  } else {
    console.log('No --config: every placeholder is kept. Fill them later with scripts/internal/apply.js.');
  }
  const hits = leakHits(out);
  if (hits.length) {
    console.error(`Leak check failed; the folder is left for inspection:\n  ${hits.join('\n  ')}`);
    return 1;
  }
  console.log('Leak check passed: no listed term in any copied text file or path.');
  return status;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.reported ? error.message : error.stack);
  process.exitCode = 1;
}
