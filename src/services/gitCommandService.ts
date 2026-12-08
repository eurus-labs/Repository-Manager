/**
 * Git Command Service
 * Base service for executing git commands
 */

import { execFile, spawn } from 'child_process';
import * as path from 'path';
import { realpathSync } from 'fs';

/** A request was replaced by a newer one before it finished; nobody is waiting for its answer. */
export class SupersededError extends Error {
  constructor() { super('Superseded by a newer request'); this.name = 'SupersededError'; }
}

/** One finished Git process: for repositoryManager.debug.timings. */
export interface GitCommandTiming { args: string[]; cwd: string; ms: number; ok: boolean }

/**
 * The environment of every Git process. GIT_OPTIONAL_LOCKS=0 stops read commands such as `git status`
 * from taking index.lock to refresh the index, which made a checkout running at the same moment fail
 * with "Unable to create '.git/index.lock'".
 */
function gitEnvironment(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = { ...(env || process.env) };
  result.GIT_OPTIONAL_LOCKS = '0';
  return result;
}

/** A path as the file system names it (links resolved); the path itself when it does not exist. */
function realPath(target: string): string {
  try { return realpathSync(target); } catch { return path.resolve(target); }
}

export class GitCommandService {
  /**
   * The linked worktrees of each workspace, from the most recent listing, by the workspace's real
   * path. Shared by every instance of a workspace, so a handler's own `new GitCommandService(root)`
   * sees what the dashboard listed.
   */
  private static readonly linkedWorktrees = new Map<string, Set<string>>();

  /** Told about every Git process when set (repositoryManager.debug.timings); nothing else uses it. */
  static observer?: (timing: GitCommandTiming) => void;

  constructor(protected workspaceRoot: string) {}

  /** Replaces the linked worktrees that paths outside the workspace may name (real paths). */
  setLinkedWorktrees(worktrees: string[]): void {
    GitCommandService.linkedWorktrees.set(realPath(this.workspaceRoot), new Set(worktrees.map(realPath)));
  }

  /** Real paths of the linked worktrees from the most recent listing. */
  getLinkedWorktrees(): string[] {
    return [...(GitCommandService.linkedWorktrees.get(realPath(this.workspaceRoot)) || [])];
  }

  /** Whether a folder is a linked worktree that some workspace listed (an exact match by real path). */
  static isListedWorktree(folder: string): boolean {
    const real = realPath(folder);
    for (const worktrees of GitCommandService.linkedWorktrees.values()) {
      if (worktrees.has(real)) { return true; }
    }
    return false;
  }

  /**
   * Pathspecs that hide the linked worktrees inside the workspace from the parent's status: Git
   * would list each as one untracked folder, and Commit All could record it as an embedded repository.
   */
  worktreeExcludes(): string[] {
    const root = realPath(this.workspaceRoot);
    const excludes: string[] = [];
    for (const worktree of this.getLinkedWorktrees()) {
      const relative = path.relative(root, worktree);
      if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
        excludes.push(`:(exclude,literal)${relative.split(path.sep).join('/')}`);
      }
    }
    return excludes;
  }

  /**
   * Execute a git command and return the output
   */
  async execGit(args: string[], cwd?: string, timeoutMs: number = 30000): Promise<string> {
    const stdout = await this.execGitRaw(args, cwd, timeoutMs);
    return stdout.trim();
  }

  /**
   * Execute Git without a shell and preserve separators/whitespace for parsers.
   */
  async execGitRaw(
    args: string[],
    cwd?: string,
    timeoutMs: number = 30000,
    /** true accepts exit code 1 (e.g. `git diff --exit-code`); a function decides per exit code, and sees it. */
    allowDiffExitCode: boolean | ((code: number) => boolean) = false,
    env?: NodeJS.ProcessEnv
  ): Promise<string> {
    const workDir = cwd || this.workspaceRoot;
    const started = Date.now();

    return new Promise((resolve, reject) => {
      execFile('git', args, {
        cwd: workDir,
        env: gitEnvironment(env),
        encoding: 'utf8',
        maxBuffer: 20 * 1024 * 1024,
        timeout: timeoutMs,
        windowsHide: true
      }, (error, stdout, stderr) => {
        GitCommandService.observer?.({ args, cwd: workDir, ms: Date.now() - started, ok: !error });
        const code = error && typeof error.code === 'number' ? error.code : undefined;
        const accepted = code !== undefined && (typeof allowDiffExitCode === 'function' ? allowDiffExitCode(code) : allowDiffExitCode && code === 1);
        if (!error || (accepted && !error.killed && !stderr.trim())) {
          resolve(stdout);
          return;
        }

        if (error.killed) {
          reject(new Error(`Git command timed out after ${timeoutMs}ms`));
          return;
        }

        reject(new Error(stderr.trim() || error.message || 'Git command failed'));
      });
    });
  }

  /** Read a Git object without UTF-8 conversion (binary detection and byte limits). */
  async execGitBuffer(args: string[], cwd?: string, timeoutMs = 30000): Promise<Buffer> {
    const workDir = cwd || this.workspaceRoot;
    const started = Date.now();
    return new Promise((resolve, reject) => {
      execFile('git', args, {
        cwd: workDir, env: gitEnvironment(), encoding: 'buffer',
        maxBuffer: 2 * 1024 * 1024, timeout: timeoutMs, windowsHide: true
      }, (error, stdout, stderr) => {
        GitCommandService.observer?.({ args, cwd: workDir, ms: Date.now() - started, ok: !error });
        if (error) {
          reject(new Error(error.killed ? `Git command timed out after ${timeoutMs}ms` : stderr.toString().trim() || error.message));
        } else {
          resolve(stdout);
        }
      });
    });
  }

  /**
   * Resolve a repository path inside the workspace boundary.
   */
  resolveRepositoryPath(repositoryPath: string): string {
    const root = path.resolve(this.workspaceRoot);
    if (!repositoryPath || repositoryPath === '.') {
      return root;
    }

    if (path.isAbsolute(repositoryPath)) {
      throw new Error('Repository path must be relative to the workspace');
    }

    const resolved = path.resolve(root, repositoryPath);
    const relative = path.relative(root, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      // Outside the workspace only a listed linked worktree is a repository of it, by its exact path.
      // Rows name it relative to the workspace's real path, so resolve against that, not a symlink to it.
      const canonical = path.resolve(realPath(root), repositoryPath);
      if (this.getLinkedWorktrees().includes(realPath(canonical))) { return canonical; }
      throw new Error(`Repository path escapes the workspace: ${repositoryPath}`);
    }

    return resolved;
  }

  /**
   * Validate an object name before passing it to commands that accept revisions.
   */
  async resolveRevision(repositoryPath: string, revision: string): Promise<string> {
    if (!revision || revision.startsWith('-')) {
      throw new Error('Invalid Git revision');
    }

    const repositoryRoot = this.resolveRepositoryPath(repositoryPath);
    return this.execGit(['rev-parse', '--verify', `${revision}^{commit}`], repositoryRoot, 5000);
  }

  /**
   * Validate a repository-relative file path.
   */
  resolveFilePath(filePath: string): string {
    if (!filePath || path.isAbsolute(filePath)) {
      throw new Error('File path must be repository-relative');
    }
    const normalized = path.normalize(filePath);
    if (normalized === '..' || normalized.startsWith(`..${path.sep}`)) {
      throw new Error('File path escapes the repository');
    }
    return normalized.split(path.sep).join('/');
  }

  /**
   * Runs Git and hands its output to `onRecord` one `separator`-terminated record at a time, without
   * buffering it all. `onRecord` returns true to stop: Git is then killed, so a search can end as soon
   * as it has enough matches instead of reading a whole history.
   */
  scanGitRecords(args: string[], cwd: string, separator: string, onRecord: (record: string) => boolean, timeoutMs = 30000,
    signal?: AbortSignal, maxRecordChars = 0): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new SupersededError()); return; }
      const started = Date.now();
      const child = spawn('git', args, { cwd, env: gitEnvironment(), windowsHide: true });
      let pending = '';
      let stderr = '';
      let done = false;
      const finish = (error?: Error) => {
        if (done) { return; }
        done = true;
        GitCommandService.observer?.({ args, cwd, ms: Date.now() - started, ok: !error });
        clearTimeout(timer);
        if (error) { reject(error); } else { resolve(); }
      };
      const timer = setTimeout(() => { child.kill(); finish(new Error(`Git command timed out after ${timeoutMs}ms`)); }, timeoutMs);
      // A newer request replaced this one: stop Git instead of letting it read on.
      signal?.addEventListener('abort', () => { child.kill(); finish(new SupersededError()); }, { once: true });
      // onRecord runs inside a stream event: an exception there must reject this promise, not escape
      // into the extension host.
      const handle = (record: string): boolean => {
        try { return onRecord(record); } catch (error) { child.kill(); finish(error instanceof Error ? error : new Error(String(error))); return true; }
      };
      // With maxRecordChars, a record longer than that (a minified file's only line) is handed over
      // cut to that length, and the rest of it is skipped instead of held in memory.
      let skipping = false;
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        if (done) { return; }
        pending += chunk;
        if (skipping) {
          const end = pending.indexOf(separator);
          if (end < 0) { pending = ''; return; }
          pending = pending.slice(end + separator.length);
          skipping = false;
        }
        let index = pending.indexOf(separator);
        while (index >= 0) {
          const record = pending.slice(0, index);
          pending = pending.slice(index + separator.length);
          if (handle(record)) { child.kill(); finish(); return; }
          index = pending.indexOf(separator);
        }
        if (maxRecordChars > 0 && pending.length > maxRecordChars) {
          if (handle(pending.slice(0, maxRecordChars))) { child.kill(); finish(); return; }
          pending = '';
          skipping = true;
        }
      });
      child.stderr.on('data', data => { stderr += data.toString(); });
      child.on('error', error => finish(error));
      child.on('close', code => {
        if (!done && code === 0 && !skipping && pending.trim()) { handle(pending); }
        finish(code === 0 ? undefined : new Error(stderr.trim() || `Git command failed with code ${code}`));
      });
    });
  }

  /**
   * Execute git command with streaming output
   */
  execGitStream(args: string[], cwd?: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const workDir = cwd || this.workspaceRoot;
      const process = spawn('git', args, { cwd: workDir, env: gitEnvironment() });

      let stdout = '';
      let stderr = '';

      process.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      process.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      process.on('close', (code) => {
        if (code === 0) {
          resolve(stdout.trim());
        } else {
          reject(new Error(stderr || `Git command failed with code ${code}`));
        }
      });

      process.on('error', (error) => {
        reject(error);
      });
    });
  }

  /**
   * Check if the workspace is a git repository
   */
  async isGitRepository(): Promise<boolean> {
    try {
      await this.execGit(['rev-parse', '--git-dir']);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get the workspace root
   */
  getWorkspaceRoot(): string {
    return this.workspaceRoot;
  }
}
