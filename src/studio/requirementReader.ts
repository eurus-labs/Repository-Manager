/** Read requirement IDs from Markdown and reStructuredText for Studio workflows. */
/* eslint-disable @typescript-eslint/naming-convention -- Git environment variable names */
import { execFile } from 'child_process';

/** Python's `str.isspace()` characters, for strip() and `\s` with Python's meaning. */
export const PY_SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
/** Python's `\w` in a str pattern: Unicode letters, digits and underscore (use with the `u` flag). */
export const PY_WORD = '\\p{L}\\p{N}_';
const stripPattern = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g');

/** Python's `str.strip()`: unlike `trim()`, it keeps a BOM and strips \x1c-\x1f and \x85. */
export function pyStrip(text: string): string {
  return text.replace(stripPattern, '');
}
// Python also breaks lines at the file, group and record separators (\x1c-\x1e).
const LINE_BREAKS = new RegExp(`\r\n|[\n\r\v\f${String.fromCharCode(0x1c, 0x1d, 0x1e)}\x85\u2028\u2029]`);

/** Python's `str.splitlines()`: no trailing empty line; "\r\n" is one break. */
export function pySplitLines(text: string): string[] {
  const lines = text.split(LINE_BREAKS);
  if (lines.length && lines[lines.length - 1] === '') { lines.pop(); }
  return lines;
}

/** Length in code points, as Python's len() counts a str. */
export const codePoints = (text: string): number => Array.from(text).length;


export const EXPLICIT_ID = '[A-Za-z][A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*';

/** Blank out fenced code blocks, keeping every offset and newline in place. */
export function maskFences(content: string): string {
  let masked = '';
  let fence: string | null = null;
  const marker = new RegExp(`^[${PY_SPACE}]*(\`{3,}|~{3,})`);
  for (const line of content.match(/[^\n]*\n|[^\n]+/g) || []) {
    const found = marker.exec(line);
    if (fence || found) {
      if (fence && found && found[1][0] === fence[0] && found[1].length >= fence.length) {
        fence = null;
      } else if (!fence && found) {
        fence = found[1];
      }
      masked += line.replace(/[^\n]/g, ' ');
    } else {
      masked += line;
    }
  }
  return masked;
}


// REQ-012, FR-7, REQ-AUTH-3; not CLR-001-Q01 (the last segment must be digits).
export const REQUIREMENT_ID = '[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)*[-_][0-9]+';
const RST_ADORNMENT = /^([=\-~^"'`*+#:.])\1{2,}\s*$/;
// An ID at the start of a title, then an optional ":", ".", "-", en or em dash.
const TITLE_ID = new RegExp(`^(${REQUIREMENT_ID})(?![${PY_WORD}-])[ \\t]*[:.\\-\\u2013\\u2014]?[ \\t]*([\\s\\S]*)`, 'u');
export const MAX_REQUIREMENT_FILES = 5000;
export const MAX_REQUIREMENT_BYTES = 2_000_000;
const MAX_EXCERPT = 20000;

export type RequirementEntry = [string, string, number, string];

/** At most MAX_EXCERPT code points, as Python slices a str. */
const excerpt = (text: string) => (text.length > MAX_EXCERPT ? Array.from(text).slice(0, MAX_EXCERPT).join('') : text);
const rstrip = (text: string) => text.replace(new RegExp(`[${PY_SPACE}]+$`), '');
const lstrip = (text: string) => text.replace(new RegExp(`^[${PY_SPACE}]+`), '');

/**
 * Requirements defined in one Markdown or reStructuredText file. Markdown: front matter
 * `id:`/`title:`, or headings starting with an ID (`## REQ-012: Send messages`). RST: section
 * titles starting with an ID, reference labels above a title, or directives with an `:id:`
 * option as sphinx-needs writes them (`.. req:: Title`).
 */
export function requirementsIn(content: string, suffix = '.md'): RequirementEntry[] {
  if (suffix.toLowerCase() === '.rst') { return rstRequirements(content); }
  const found: RequirementEntry[] = [];
  const meta = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  if (meta) {
    const ident = new RegExp(`(?<![^\\n])id:[ \\t]*["']?(${REQUIREMENT_ID})["']?[ \\t]*\\r?(?=\\n|$)`).exec(meta[1]);
    if (ident) {
      const title = /(?<![^\n])title:[ \t]*([^\n]+?)[ \t]*\r?(?=\n|$)/.exec(meta[1]);
      found.push([ident[1], title ? title[1].replace(/^["']+|["']+$/g, '') : '', 1, excerpt(pyStrip(content.slice(meta[0].length)))]);
    }
  }
  const scanned = maskFences(content);
  const headings: Array<{ index: number; end: number; level: number; text: string }> = [];
  const pattern = /(?<![^\n])(#{1,6})[ \t]+([^\n]*?)[ \t#]*\r?(?=\n|$)/g;
  for (let match = pattern.exec(scanned); match; match = pattern.exec(scanned)) {
    headings.push({ index: match.index, end: match.index + match[0].length, level: match[1].length, text: match[2] });
    if (!match[0]) { pattern.lastIndex++; }
  }
  headings.forEach((heading, i) => {
    const match = TITLE_ID.exec(heading.text);
    if (!match) { return; }
    const next = headings.slice(i + 1).find(h => h.level <= heading.level);
    const line = content.slice(0, heading.index).split('\n').length;
    found.push([match[1], pyStrip(match[2]), line, excerpt(pyStrip(content.slice(heading.end, next ? next.index : content.length)))]);
  });
  return found;
}

function rstRequirements(content: string): RequirementEntry[] {
  const lines = pySplitLines(content);
  const found: RequirementEntry[] = [];
  // Section titles: a text line underlined (and optionally overlined) by one repeated punctuation
  // character. Levels follow the order styles first appear, as in docutils.
  const sections: Array<[number, number, string]> = [];
  const styles: string[] = [];
  let i = 0;
  while (i < lines.length - 1) {
    const title = rstrip(lines[i]), under = lines[i + 1];
    const mark = RST_ADORNMENT.exec(under);
    // Like docutils: a short underline still makes a title as long as it has at least 4 characters.
    const longEnough = codePoints(rstrip(under)) >= Math.min(codePoints(pyStrip(title)), 4);
    if (pyStrip(title) && !RST_ADORNMENT.test(title) && mark && longEnough && !title.startsWith(' ')) {
      const over = i > 0 && rstrip(lines[i - 1]) === rstrip(under);
      const style = mark[1] + (over ? '/over' : '');
      if (!styles.includes(style)) { styles.push(style); }
      sections.push([i, styles.indexOf(style), pyStrip(title)]);
      i += 2;
      continue;
    }
    i++;
  }
  const overline = (at: number) => (at > 0 && RST_ADORNMENT.test(lines[at - 1]) ? 1 : 0);
  sections.forEach(([at, level, heading], n) => {
    let ident: string, title = heading;
    const match = TITLE_ID.exec(heading);
    if (match) {
      ident = match[1];
      title = pyStrip(match[2]);
    } else {
      // Plain Sphinx: a reference label right above the title, ".. _REQ-012:".
      let above = at - overline(at) - 1;
      while (above >= 0 && !pyStrip(lines[above])) { above--; }
      const label = above >= 0 ? new RegExp(`^\\.\\.\\s+_(${EXPLICIT_ID}):\\s*$`).exec(lines[above]) : null;
      if (!label) { return; }
      ident = label[1];
    }
    const next = sections.slice(n + 1).find(s => s[1] <= level);
    const stop = next ? next[0] - overline(next[0]) : lines.length;
    // Drop a reference label that belongs to the next section.
    const body = lines.slice(at + 2, stop);
    while (body.length && (!pyStrip(body[body.length - 1]) || new RegExp(`^\\.\\.\\s+_[${PY_WORD}-]+:\\s*$`, 'u').test(body[body.length - 1]))) { body.pop(); }
    found.push([ident, title, at + 1, excerpt(pyStrip(body.join('\n')))]);
  });
  // sphinx-needs style directives: ".. req:: Title" followed by ":id: REQ_001".
  lines.forEach((line, at) => {
    const directive = new RegExp(`^(\\s*)\\.\\.\\s+[${PY_WORD}-]+::\\s*(.*)$`, 'u').exec(line);
    if (!directive) { return; }
    const indent = directive[1].length;
    const body: string[] = [];
    let ident: string | null = null;
    for (const following of lines.slice(at + 1)) {
      if (pyStrip(following) && following.length - lstrip(following).length <= indent) { break; }
      const option = new RegExp(`^\\s*:id:\\s*(${EXPLICIT_ID})\\s*$`).exec(following);
      if (option && ident === null && !body.length) {
        ident = option[1];
      } else if (!(new RegExp(`^\\s*:[${PY_WORD}-]+:`, 'u').test(following) && !body.length)) {
        body.push(pyStrip(following));
      }
    }
    if (ident) { found.push([ident, pyStrip(directive[2]), at + 1, excerpt(pyStrip(body.join('\n')))]); }
  });
  return found;
}


/**
 * Run the git on this computer, so it signs in the way it always does (credential manager, SSH
 * agent, proxy settings). It fails rather than waiting for a prompt.
 */
export function git(args: string[], cwd?: string): Promise<string> {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes' };
  return new Promise((resolve, reject) => {
    // core.longpaths: requirement folders nest deep, past Windows' 260-character limit
    // ("Filename too long"); other systems ignore it.
    execFile('git', ['-c', 'core.longpaths=true', ...args], { cwd, env, timeout: 180_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (!error) { resolve(stdout); return; }
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') { reject(new Error('git is not installed or not on PATH.')); return; }
      if (error.killed) { reject(new Error('git did not finish within 3 minutes (network or proxy?).')); return; }
      const output = (stderr || stdout).trim();
      reject(new Error(output ? output.split(/\r?\n/).pop() as string : `git ${args[0]} failed.`));
    });
  });
}
