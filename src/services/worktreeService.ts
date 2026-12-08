/**
 * Worktree Service
 * Reads the linked worktrees of the workspace's repository (`git worktree add`, which coding
 * agents use to work beside the checkout) so the dashboard can list them as repositories.
 */

import * as fs from 'fs';
import * as path from 'path';
import { GitCommandService } from './gitCommandService';
import { SubmoduleInfo, SubmoduleStatus } from '../types';
import { SubmoduleService } from './submoduleService';

export interface LinkedWorktree {
  /** Real, absolute path of the worktree. */
  path: string;
  /** Path relative to the workspace root, with `/` separators: `../repo.worktrees/x`. */
  relativePath: string;
  /** The folder name. */
  name: string;
  /** Short branch name; '' when detached. */
  branch: string;
  /** The worktree's own Git directory (`.git/worktrees/<name>`), when it can be read. */
  gitDir: string;
}

const real = (target: string): string => {
  try { return fs.realpathSync(target); } catch { return path.resolve(target); }
};

/** `git worktree list --porcelain -z`: fields end with NUL, and an empty field ends a worktree. */
export function parseWorktreeList(output: string): Array<{ path: string; branch: string; bare: boolean; prunable: boolean }> {
  const entries: Array<{ path: string; branch: string; bare: boolean; prunable: boolean }> = [];
  let current: { path: string; branch: string; bare: boolean; prunable: boolean } | undefined;
  for (const field of output.split('\0')) {
    if (!field) { current = undefined; continue; }
    if (field.startsWith('worktree ')) {
      current = { path: field.slice('worktree '.length), branch: '', bare: false, prunable: false };
      entries.push(current);
    } else if (current) {
      if (field.startsWith('branch ')) { current.branch = field.slice('branch '.length).replace(/^refs\/heads\//, ''); }
      else if (field === 'bare') { current.bare = true; }
      else if (field === 'prunable' || field.startsWith('prunable ')) { current.prunable = true; }
    }
  }
  return entries;
}

export class WorktreeService {
  constructor(private gitCmd: GitCommandService, private submodules: SubmoduleService) {}

  /**
   * The linked worktrees of the workspace's repository. Not listed: the main worktree, the
   * workspace's own worktree, bare entries, and worktrees Git marks prunable or whose folder is gone.
   * A repository without worktrees, or a Git that cannot list them, gives an empty list.
   */
  async list(): Promise<LinkedWorktree[]> {
    const root = real(this.gitCmd.getWorkspaceRoot());
    let output: string;
    try {
      output = await this.gitCmd.execGitRaw(['worktree', 'list', '--porcelain', '-z'], undefined, 10000);
    } catch {
      return [];
    }
    const own = await this.gitCmd.execGit(['rev-parse', '--show-toplevel'], undefined, 5000).then(real, () => root);
    // The first entry is always the main worktree.
    const linked = parseWorktreeList(output).slice(1);
    const result: LinkedWorktree[] = [];
    for (const entry of linked) {
      if (entry.bare || entry.prunable || !fs.existsSync(entry.path)) { continue; }
      const resolved = real(entry.path);
      if (resolved === root || resolved === own) { continue; }
      result.push({
        path: resolved,
        relativePath: path.relative(root, resolved).split(path.sep).join('/'),
        name: path.basename(resolved),
        branch: entry.branch,
        gitDir: readGitDir(resolved)
      });
    }
    return result;
  }

  /** Branch, changes, ahead and behind of each worktree, a few at a time. */
  async describe(worktrees: LinkedWorktree[]): Promise<SubmoduleInfo[]> {
    const results: SubmoduleInfo[] = new Array(worktrees.length);
    let next = 0;
    const worker = async () => {
      while (next < worktrees.length) {
        const index = next++;
        results[index] = await this.describeOne(worktrees[index]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, worktrees.length) }, worker));
    return results;
  }

  private async describeOne(worktree: LinkedWorktree): Promise<SubmoduleInfo> {
    const state = await this.submodules.readState(worktree.path, false).catch(() => null);
    const status: SubmoduleStatus = !state ? 'unknown' : state.hasChanges ? 'modified' : state.detached ? 'detached' : 'clean';
    return {
      name: worktree.name,
      path: worktree.relativePath,
      url: '',
      branch: state ? state.branch : worktree.branch,
      currentCommit: state ? state.commit.substring(0, 8) : '',
      currentBranch: state ? state.branch : worktree.branch,
      status,
      hasChanges: Boolean(state && state.hasChanges),
      changeCounts: state ? state.changeCounts : undefined,
      ahead: state ? state.ahead : 0,
      behind: state ? state.behind : 0,
      worktree: true,
      lastUpdated: new Date()
    };
  }
}

/** The Git directory a linked worktree's `.git` file points to; '' when unreadable. */
function readGitDir(worktree: string): string {
  try {
    const match = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(path.join(worktree, '.git'), 'utf8'));
    return match ? path.resolve(worktree, match[1].trim()) : '';
  } catch {
    return '';
  }
}
