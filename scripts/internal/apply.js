#!/usr/bin/env node
// Fills the placeholders of an internal copy from a config file (docs/internal-version.md).
//
//   node scripts/internal/apply.js [--config <file>] [--check]
//
// The export saves the placeholder version of every templated file under .internal/template/ and lists them in
// .internal/manifest.json. This script renders each template into its real path, so running it again with a
// changed config updates every property. With --check it renders nothing: it exits non-zero and lists every
// key that is still unfilled for the config.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

// A key, whether the copy needs it, and what stands in when it is empty (undefined: the placeholder stays).
const KEYS = {
  ORG: { required: true },
  REPO_URL: { required: true },
  SKILLS_REPO: { required: false, fallback: 'owner/repository' },
  PUBLISHER: { required: false, fallback: 'repository-manager' }
};
const PLACEHOLDER = /\{\{([A-Z_]+)\}\}/g;
// An array whose only item is a placeholder: an empty value makes it an empty array.
const SOLE_ITEM = key => new RegExp(`\\[\\s*"\\{\\{${key}\\}\\}"\\s*\\]`, 'g');

function fail(message) {
  const error = new Error(message);
  error.reported = true;
  return error;
}

// The config as an object, or an error naming what is wrong with it. Underscore-comment keys are ignored.
function validateConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw fail('The config must be a JSON object.');
  const values = {};
  for (const [key, value] of Object.entries(config)) {
    if (key === '_comment') continue;
    if (!Object.prototype.hasOwnProperty.call(KEYS, key)) throw fail(`Unknown config key "${key}". Known keys: ${Object.keys(KEYS).join(', ')}.`);
    if (typeof value !== 'string') throw fail(`Config key ${key} must be a string.`);
    if (/[\s"\\\u0000-\u001f]/.test(value)) throw fail(`Config key ${key} must not hold spaces, quotes, backslashes or line breaks.`);
    values[key] = value;
  }
  return values;
}

function loadConfig(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) { throw fail(`Cannot read the config ${file}: ${error.message}`); }
  let parsed;
  try { parsed = JSON.parse(text); } catch (error) { throw fail(`The config ${file} is not valid JSON: ${error.message}`); }
  return validateConfig(parsed);
}

// What each key renders as, or undefined when its placeholder stays.
function effectiveValues(values) {
  const result = {};
  for (const [key, spec] of Object.entries(KEYS)) {
    let value = values[key];
    if (key === 'REPO_URL' && value) value = value.replace(/\/+$/, '');
    result[key] = value ? value : spec.fallback;
  }
  return result;
}

function render(text, values) {
  const effective = effectiveValues(values);
  for (const key of Object.keys(KEYS)) {
    if (!KEYS[key].required && !values[key]) text = text.replace(SOLE_ITEM(key), '[]');
  }
  return text.replace(PLACEHOLDER, (whole, key) => (effective[key] !== undefined ? effective[key] : whole));
}

function missingRequired(values) {
  return Object.keys(KEYS).filter(key => KEYS[key].required && !values[key]);
}

function readManifest(root) {
  const file = path.join(root, '.internal', 'manifest.json');
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { throw fail(`Cannot read ${file}: ${error.message}. Run this inside an exported copy.`); }
  if (!manifest || !Array.isArray(manifest.templates)) throw fail(`${file} lists no templates.`);
  for (const relative of manifest.templates) {
    const resolved = path.resolve(root, relative);
    if (typeof relative !== 'string' || path.isAbsolute(relative) || (resolved !== root && !resolved.startsWith(root + path.sep))) throw fail(`The manifest names a path outside the copy: ${relative}`);
  }
  return manifest;
}

// Renders every template, or with check only reports. Returns { rendered, missing, unfilled, problems }.
function apply(options) {
  const root = path.resolve(options.root);
  const values = options.values;
  const manifest = readManifest(root);
  const missing = missingRequired(values);
  const unfilled = new Set(missing);
  const rendered = [];
  for (const relative of manifest.templates) {
    const template = fs.readFileSync(path.join(root, '.internal', 'template', relative), 'utf8');
    const text = render(template, values);
    for (const match of text.matchAll(PLACEHOLDER)) unfilled.add(match[1]);
    if (options.check) continue;
    const target = path.join(root, relative);
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== text) {
      fs.writeFileSync(target, text);
      rendered.push(relative);
    }
  }
  return { rendered, total: manifest.templates.length, missing, unfilled: Array.from(unfilled).sort() };
}

function parseArgs(argv) {
  const options = { check: false, config: undefined };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === '--check') options.check = true;
    else if (argument === '--config') { options.config = argv[++index]; if (!options.config) throw fail('--config needs a file.'); }
    else throw fail(`Unknown argument ${argument}. Usage: apply.js [--config <file>] [--check]`);
  }
  return options;
}

function main(argv, root) {
  const options = parseArgs(argv);
  const configFile = path.resolve(options.config || path.join(root, 'internal.config.json'));
  let values;
  if (!options.config && !fs.existsSync(configFile)) {
    if (!options.check) throw fail(`No ${path.relative(root, configFile)}. Copy internal.config.example.json to it, fill it in, and run again.`);
    values = {};
  } else {
    values = loadConfig(configFile);
  }
  const result = apply({ root, values, check: options.check });
  if (options.check) {
    if (result.unfilled.length) {
      console.error(`Unfilled keys: ${result.unfilled.map(key => `{{${key}}}`).join(', ')}`);
      return 1;
    }
    console.log(`Every placeholder is filled (${result.total} templated files).`);
    return 0;
  }
  for (const file of result.rendered) console.log(`rendered ${file}`);
  console.log(`${result.rendered.length} of ${result.total} templated files rendered from ${path.basename(configFile)}.`);
  if (result.unfilled.length) {
    console.error(`Unfilled keys, their placeholders stay: ${result.unfilled.map(key => `{{${key}}}`).join(', ')}`);
    return 1;
  }
  return 0;
}

module.exports = { KEYS, PLACEHOLDER, validateConfig, loadConfig, effectiveValues, render, apply };

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2), path.resolve(__dirname, '..', '..'));
  } catch (error) {
    console.error(error.reported ? error.message : error.stack);
    process.exitCode = 1;
  }
}
