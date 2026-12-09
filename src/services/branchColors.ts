/**
 * Branch colours for the history graph (plan 26). Every branch of a repository gets a tone (1 to
 * `size`) that no other branch has, and keeps it across refreshes, reloads and paging. The host
 * assigns the tones from the whole branch list; the page only reads them. Tone 0 is reserved for a
 * detached HEAD's line.
 */

import * as fs from 'fs';
import type * as vscode from 'vscode';
import { GitCommandService } from './gitCommandService';
import { SNAPSHOT_REF_PREFIX } from './localChangesSnapshot';
import { DISCARD_REF_PREFIX } from './discardService';

/** How many colours each built-in theme has. */
export const BUILTIN_TONE_COUNT = 16;
/** The longest custom palette, and the highest `graph-lane-N` class the style sheet defines. */
export const MAX_TONE_COUNT = 32;
export const MIN_CUSTOM_COLORS = 2;
/** The hash of a name spreads over this many tones at most, so a branch keeps the tone it had before 16 colours existed. */
const HASH_TONES = 7;

export const COLOR_THEMES = ['default', 'pastel', 'vivid', 'custom'] as const;
export type ColorTheme = typeof COLOR_THEMES[number];

export const BRANCH_COLORS_KEY = 'repositoryManager.branchColors';
export const BRANCH_COLORS_TIMEOUT_MS = 10000;

/** The tone a name hashes to: 1 to min(size, 7). The page uses the same function for names the host did not number. */
export function hashTone(name: string, size: number): number {
  let hash = 5381;
  for (let index = 0; index < name.length; index += 1) { hash = ((hash * 33) + name.charCodeAt(index)) >>> 0; }
  return 1 + (hash % Math.max(1, Math.min(size, HASH_TONES)));
}

export interface AssignInput {
  /** Every branch of the repository (a remote branch folded into its local name). */
  names: readonly string[];
  /** The stored assignment. */
  previous: Readonly<Record<string, number>>;
  /** How many tones exist; tones run from 1 to size. */
  size: number;
  /** Each branch's newest committer date (unix seconds); a missing name counts as 0. */
  lastCommit: Readonly<Record<string, number>>;
  /** Names that choose first, in this order (the checked-out branch, then main and master). */
  priority: readonly string[];
}

/**
 * Gives every name a tone. A name keeps its stored tone; a new one takes its hash tone when free,
 * else the next free one counting up (wrapping round). Only when every tone is held does a name
 * share one: the tone whose holders were committed to longest ago, the lowest tone on a tie.
 * Pure and deterministic.
 */
export function assignBranchTones(input: AssignInput): Record<string, number> {
  const size = Math.max(1, Math.min(MAX_TONE_COUNT, Math.floor(input.size)));
  const names = [...new Set(input.names)];
  // Git allows `__proto__` and `constructor` as branch names, so no name-keyed plain object is written or read by
  // key here: a Map holds the result, and the inputs are read through own properties only.
  const result = new Map<string, number>();
  const holders = new Map<number, string[]>();
  const take = (name: string, tone: number): void => {
    result.set(name, tone);
    const list = holders.get(tone);
    if (list) { list.push(name); } else { holders.set(tone, [name]); }
  };
  const own = (record: Readonly<Record<string, number>>, name: string): number | undefined =>
    Object.prototype.hasOwnProperty.call(record, name) ? record[name] : undefined;
  const last = (name: string): number => own(input.lastCommit, name) ?? 0;

  const rank = new Map(input.priority.map((name, index) => [name, index] as const));
  const byPriority = (a: string, b: string): number => {
    const ra = rank.has(a) ? rank.get(a)! : Infinity;
    const rb = rank.has(b) ? rank.get(b)! : Infinity;
    if (ra !== rb) { return ra < rb ? -1 : 1; }
    return last(b) - last(a) || (a < b ? -1 : a > b ? 1 : 0);
  };

  // A stored tone is kept, unless a name that chooses first holds it already and a tone is still free: that name
  // is numbered again below, with the new ones. Only when every tone is in use do names keep sharing.
  const taken = new Set<number>();
  const repeats: Array<[string, number]> = [];
  for (const name of [...names].sort(byPriority)) {
    const tone = own(input.previous, name);
    if (typeof tone !== 'number' || !Number.isInteger(tone) || tone < 1 || tone > size) { continue; }
    if (taken.has(tone)) { repeats.push([name, tone]); } else { taken.add(tone); take(name, tone); }
  }
  let free = size - taken.size;
  for (const [name, tone] of repeats) {
    if (free > 0) { free -= 1; } else { take(name, tone); }
  }

  const order = names.filter(name => !result.has(name)).sort(byPriority);

  for (const name of order) {
    const start = hashTone(name, size);
    let chosen = 0;
    for (let step = 0; step < size && !chosen; step += 1) {
      const tone = ((start - 1 + step) % size) + 1;
      if (!holders.has(tone)) { chosen = tone; }
    }
    if (!chosen) {
      let oldest = Infinity;
      for (let tone = 1; tone <= size; tone += 1) {
        const newest = Math.max(...(holders.get(tone) ?? []).map(last));
        if (newest < oldest) { oldest = newest; chosen = tone; }
      }
    }
    take(name, chosen);
  }
  // Object.fromEntries defines own properties, so `__proto__` becomes a name like any other.
  return Object.fromEntries([...result].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** What the settings ask for, after validation. */
export interface ResolvedPalette {
  theme: ColorTheme;
  /** The number of tones. */
  size: number;
  /** The custom colours (lower case), present only when `theme` is custom. */
  colors?: string[];
  /** Entries that were not `#rrggbb`. */
  invalid: string[];
  /** Valid colours listed again (compared without regard to case); only the first of each counts. */
  duplicates: string[];
  /** The custom palette had too few valid colours, so Default is used. */
  fellBack: boolean;
}

export function resolvePalette(theme: unknown, customColors: unknown): ResolvedPalette {
  const wanted: ColorTheme = COLOR_THEMES.includes(theme as ColorTheme) ? theme as ColorTheme : 'default';
  if (wanted !== 'custom') { return { theme: wanted, size: BUILTIN_TONE_COUNT, invalid: [], duplicates: [], fellBack: false }; }
  const list: unknown[] = Array.isArray(customColors) ? customColors : [];
  const colors: string[] = [];
  const invalid: string[] = [];
  const duplicates: string[] = [];
  list.forEach(entry => {
    if (typeof entry === 'string' && /^#[0-9a-fA-F]{6}$/.test(entry)) {
      // A colour listed twice would give two tones that look alike, so only its first place counts.
      if (colors.includes(entry.toLowerCase())) { duplicates.push(entry); } else { colors.push(entry.toLowerCase()); }
    } else { invalid.push(String(entry)); }
  });
  // Entries past the 32nd are dropped, not reported: the tones run out before the list does.
  const used = colors.slice(0, MAX_TONE_COUNT);
  if (used.length < MIN_CUSTOM_COLORS) { return { theme: 'default', size: BUILTIN_TONE_COUNT, invalid, duplicates, fellBack: true }; }
  return { theme: 'custom', size: used.length, colors: used, invalid, duplicates, fellBack: false };
}

/** The warning for a palette that needed changing, or '' when it was fine. */
export function paletteWarning(palette: ResolvedPalette): string {
  if (!palette.invalid.length && !palette.duplicates.length && !palette.fellBack) { return ''; }
  const quote = (list: string[]): string => list.map(entry => `"${entry}"`).join(', ');
  const parts: string[] = [];
  if (palette.invalid.length) { parts.push(`ignored ${quote(palette.invalid)} (use #rrggbb)`); }
  if (palette.duplicates.length) { parts.push(`${quote(palette.duplicates)} repeated (each colour counts once)`); }
  const dropped = parts.length ? `Branch colours: ${parts.join('; ')}.` : 'Branch colours:';
  return palette.fellBack
    ? `${dropped} A custom palette needs at least ${MIN_CUSTOM_COLORS} valid colours, so the Default theme is used.`
    : dropped;
}

/** The palette as the page needs it. */
export interface BranchPaletteMessage { theme: ColorTheme; colors?: string[] }
/** `paletteVersion` grows with every change of the palette, so a page can tell a reply that was read before a change from the change itself. */
export interface BranchColorsPayload { branchTones: Record<string, number>; toneCount: number; branchPalette: BranchPaletteMessage; paletteVersion: number }

function paletteMessage(palette: ResolvedPalette): BranchPaletteMessage {
  return palette.colors ? { theme: palette.theme, colors: palette.colors } : { theme: palette.theme };
}

export interface BranchTones {
  tones: Record<string, number>;
  size: number;
}

interface StoredColors { [repository: string]: { size: number; tones: Record<string, number> } }

export interface BranchRefs {
  names: string[];
  lastCommit: Record<string, number>;
  /** The checked-out branch ('' when HEAD is detached). */
  current: string;
}

/** Reads every local and remote branch with one Git process. `origin/x` is folded into `x`; `<remote>/HEAD` and tags are skipped. */
export async function listBranchRefs(git: GitCommandService, repositoryRoot: string): Promise<BranchRefs> {
  const output = await git.execGitRaw(
    ['for-each-ref', '--format=%(HEAD)%00%(refname)%00%(committerdate:unix)', 'refs/heads', 'refs/remotes'],
    repositoryRoot,
    BRANCH_COLORS_TIMEOUT_MS
  );
  const lastCommit: Record<string, number> = Object.create(null); // no prototype: a branch may be called `__proto__`
  let current = '';
  for (const line of output.split('\n')) {
    const [head, ref, date] = line.split('\0');
    if (!ref || ref.startsWith(SNAPSHOT_REF_PREFIX) || ref.startsWith(DISCARD_REF_PREFIX)) { continue; }
    let name = '';
    if (ref.startsWith('refs/heads/')) {
      name = ref.slice('refs/heads/'.length);
      if (head === '*') { current = name; }
    } else if (ref.startsWith('refs/remotes/')) {
      const full = ref.slice('refs/remotes/'.length);
      const separator = full.indexOf('/');
      name = separator >= 0 ? full.slice(separator + 1) : '';
      if (name === 'HEAD') { name = ''; }
    }
    if (!name) { continue; }
    const time = Number.parseInt(date, 10);
    lastCommit[name] = Math.max(lastCommit[name] ?? 0, Number.isFinite(time) ? time : 0);
  }
  return { names: Object.keys(lastCommit), lastCommit, current };
}

/**
 * Keeps each repository's branch colours: reads its branches, assigns tones, and stores the result
 * in workspaceState keyed by the repository's real path. A repository's requests run one after the
 * other, so two pages loading together cannot store different maps.
 */
export class BranchColorService {
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly known = new Set<string>();
  private warned = '';
  private seenPalette = '';
  private version = 0;

  constructor(
    private readonly git: GitCommandService,
    private readonly state: vscode.Memento | undefined,
    private readonly settings: () => { theme: unknown; customColors: unknown },
    private readonly warn: (message: string) => void = () => undefined
  ) {}

  /** The palette the settings ask for. A problem with it is reported once until it changes. */
  palette(): ResolvedPalette {
    const { theme, customColors } = this.settings();
    const palette = resolvePalette(theme, customColors);
    const seen = JSON.stringify(paletteMessage(palette));
    if (seen !== this.seenPalette) { this.seenPalette = seen; this.version += 1; }
    const message = paletteWarning(palette);
    if (message !== this.warned) {
      this.warned = message;
      if (message) { this.warn(message); }
    }
    return palette;
  }

  /** Every repository this service has numbered so far (as the page named it). */
  knownRepositories(): string[] {
    return [...this.known];
  }

  async tonesFor(repositoryPath: string, palette: ResolvedPalette = this.palette()): Promise<BranchTones> {
    this.known.add(repositoryPath);
    const root = this.git.resolveRepositoryPath(repositoryPath);
    let key = root;
    try { key = fs.realpathSync(root); } catch { /* an unreadable path keeps its own name */ }
    const run = (this.queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => this.assign(root, key, palette));
    this.queues.set(key, run);
    return run;
  }

  /** What the page needs to colour one repository: the palette and that repository's branch tones. */
  async payloadFor(repositoryPath: string): Promise<BranchColorsPayload> {
    const palette = this.palette();
    const paletteVersion = this.version; // taken before the branches are read: a change meanwhile makes this reply the older one
    const { tones, size } = await this.tonesFor(repositoryPath, palette);
    return { branchTones: tones, toneCount: size, branchPalette: paletteMessage(palette), paletteVersion };
  }

  /** The palette and every known repository's tones, after a setting changed. */
  async changedPayload(): Promise<{ branchPalette: BranchPaletteMessage; toneCount: number; paletteVersion: number; maps: Record<string, Record<string, number>> }> {
    const palette = this.palette();
    const paletteVersion = this.version;
    const maps: Record<string, Record<string, number>> = {};
    for (const repositoryPath of this.knownRepositories()) {
      try { maps[repositoryPath] = (await this.tonesFor(repositoryPath, palette)).tones; } catch { /* that repository keeps its tones */ }
    }
    return { branchPalette: paletteMessage(palette), toneCount: palette.size, paletteVersion, maps };
  }

  private async assign(root: string, key: string, palette: ResolvedPalette): Promise<BranchTones> {
    const refs = await listBranchRefs(this.git, root);
    const stored = this.state?.get<StoredColors>(BRANCH_COLORS_KEY) ?? {};
    const before = stored[key];
    const tones = assignBranchTones({
      names: refs.names,
      previous: before?.tones ?? {},
      size: palette.size,
      lastCommit: refs.lastCommit,
      priority: [refs.current, 'main', 'master'].filter(name => name && refs.names.includes(name))
    });
    const next = { size: palette.size, tones };
    if (this.state && JSON.stringify(before) !== JSON.stringify(next)) {
      await this.state.update(BRANCH_COLORS_KEY, { ...stored, [key]: next });
    }
    return next;
  }
}
