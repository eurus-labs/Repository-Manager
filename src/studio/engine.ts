/**
 * Runs a workflow (docs/agent-studio.md, "Engine"). Nodes run one at a time in dependency order.
 * Before any step with an effect, and at every gate, the run stops and waits for a person; it
 * is saved after each node, so it resumes where it stopped, even after a restart.
 * No `vscode` here.
 */
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import { condition, referenceRoot, referencesIn, resolve, Scope } from './expressions';
import { CancelSignal, CodeServices, StepContext, StepDefinition, StepError, StudioModel } from './steps';
import { REMOVED_STEPS, runOrder, Workflow, WorkflowNode } from './workflow';
import { LoadedSkill } from './skills';
import { journalTime, recoverJournal } from '../agent/writeJournal';

export type RunStatus = 'running' | 'waiting' | 'done' | 'failed' | 'stopped';
export type NodeStatus = 'pending' | 'done' | 'skipped' | 'failed';

export interface Waiting {
  node: string;
  /**
   * gate: the workflow's own gate. effect: the engine's, before a step that writes, runs or sends.
   * review: after a step a person reviews (a code step), with its result.
   */
  kind: 'gate' | 'effect' | 'review';
  title: string;
  effect: string;
  /** Exactly what will happen, for the person to read before approving. */
  preview: string;
  /** For a review: how the result was verified, and how many runs are left for Retry. */
  verdict?: string;
  attempts?: number;
  maxAttempts?: number;
}

/** A person's answer: true/false for a gate (approve/reject); for a review, accept, retry or stop. */
export type Decision = boolean | 'accept' | 'retry' | 'stop';

export interface RunState {
  id: string;
  workflow: { id: string; version: string; title: string; hash: string };
  startedAt: string;
  updatedAt: string;
  status: RunStatus;
  inputs: Record<string, unknown>;
  nodes: Record<string, { status: NodeStatus; output?: unknown; error?: string }>;
  waiting?: Waiting;
  /** A person's answer at each gate, by node id. */
  approvals: Record<string, 'approved' | 'rejected'>;
  /** The workflow's criteria as they were when the run started. */
  criteria?: string[];
  /** Models the workflow names that this machine lacks, and the one the person chose instead. */
  models?: Record<string, string>;
  /** Values the run's steps share, such as the branch code steps write on. */
  data?: Record<string, unknown>;
  /** Runs of each reviewed step, and what its next attempt is told. */
  attempts?: Record<string, number>;
  feedback?: Record<string, string>;
  error?: string;
  /** Set when VS Code closed while the run was running: which node, and what recovery did (#140). */
  interrupted?: { node?: string; restored: string[]; kept: string[]; at: string };
}

export type RunLogEntry = Record<string, unknown> & { at: string; type: string };

/** The write journal of a node of a run (see src/agent/writeJournal.ts). */
export function journalFile(store: RunStore, runId: string, node: string): string {
  return path.join(store.folder, runId, `${node}.writes.jsonl`);
}

export interface InterruptedStep { runId: string; node: string; restored: string[]; kept: string[]; workflow?: string; unreadable?: string }

/**
 * After a restart: every write journal left means VS Code closed while a step wrote files. Unless
 * the run waits for the review of that very node (its result was saved just before the journal
 * would have gone), the step's files are put back and the run is marked failed, saying so.
 */
export async function recoverInterruptedSteps(store: RunStore, isDirty?: (absolutePath: string) => boolean): Promise<InterruptedStep[]> {
  const recovered: InterruptedStep[] = [];
  const journals: Array<{ runId: string; node: string; file: string; at: number }> = [];
  for (const runId of await fs.readdir(store.folder).catch(() => [] as string[])) {
    const names = await fs.readdir(path.join(store.folder, runId)).catch(() => [] as string[]);
    for (const name of names.filter(item => item.endsWith('.writes.jsonl'))) {
      const file = path.join(store.folder, runId, name);
      let at: number;
      try { at = journalTime(file); } catch { at = Number.MAX_SAFE_INTEGER; }
      journals.push({ runId, node: name.slice(0, -'.writes.jsonl'.length), file, at });
    }
  }
  // Newest first: when two runs wrote the same file, the later writes are undone before the earlier
  // ones, so each journal meets a state of its own chain.
  journals.sort((a, b) => b.at - a.at);
  for (const { runId, node, file } of journals) {
    {
      const state = await store.load(runId).catch(() => undefined);
      if (state?.status === 'waiting' && state.waiting?.kind === 'review' && state.waiting.node === node) {
        await fs.rm(file, { force: true });
        continue;
      }
      let restored: string[];
      let kept: string[];
      try {
        ({ restored, kept } = recoverJournal(file, isDirty));
      } catch (error) {
        // Kept for another try; the run is left as it is.
        recovered.push({ runId, node, restored: [], kept: [], workflow: state?.workflow.title, unreadable: error instanceof Error ? error.message : String(error) });
        continue;
      }
      recovered.push({ runId, node, restored, kept, workflow: state?.workflow.title });
      if (state && (state.status === 'running' || state.status === 'waiting')) {
        const message = `VS Code closed while this step ran; ${restored.length ? `its changes were undone (${restored.join(', ')})` : 'it had written nothing that needed undoing'}${kept.length ? `; changed since, left as they are: ${kept.join(', ')}` : ''}.`;
        if (state.nodes[node]) { state.nodes[node] = { status: 'failed', error: message }; }
        state.status = 'failed';
        state.error = `${node}: ${message}`;
        delete state.waiting;
        state.interrupted = { node, restored, kept, at: new Date().toISOString() };
        state.updatedAt = new Date().toISOString();
        await store.save(state);
      }
      await store.log(runId, { type: 'recovered', node, restored, kept });
    }
  }
  // A run still "running" with no journal stopped between steps or inside one that writes no file:
  // nothing to undo, but it cannot go on (only a waiting run can), so it is marked as cut short.
  const unreadable = new Set(recovered.filter(item => item.unreadable).map(item => item.runId));
  for (const state of await store.list()) {
    if (state.status !== 'running' || unreadable.has(state.id)) { continue; }
    const node = Object.entries(state.nodes).find(([, value]) => value.status === 'pending')?.[0];
    const message = 'VS Code closed while this run was running; nothing it wrote needed undoing.';
    if (node && state.nodes[node]) { state.nodes[node] = { status: 'failed', error: message }; }
    state.status = 'failed';
    state.error = node ? `${node}: ${message}` : message;
    state.interrupted = { node, restored: [], kept: [], at: new Date().toISOString() };
    state.updatedAt = new Date().toISOString();
    await store.save(state);
    await store.log(state.id, { type: 'recovered', node, restored: [], kept: [] });
    recovered.push({ runId: state.id, node: node ?? '', restored: [], kept: [], workflow: state.workflow.title });
  }
  return recovered;
}

/** Where runs are kept: one folder per run, its state and an append-only log. */
export class RunStore {
  constructor(readonly folder: string) {}

  private dir(id: string): string {
    if (!/^[\w-]+$/.test(id)) { throw new Error(`"${id}" is not a run id.`); }
    return path.join(this.folder, id);
  }

  async save(state: RunState): Promise<void> {
    const dir = this.dir(state.id);
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, 'state.json');
    // Written whole, then renamed: a crash never leaves half a state.
    await fs.writeFile(`${file}.tmp`, JSON.stringify(state, null, 2));
    await fs.rename(`${file}.tmp`, file);
  }

  async load(id: string): Promise<RunState> {
    return JSON.parse(await fs.readFile(path.join(this.dir(id), 'state.json'), 'utf8')) as RunState;
  }

  /** The workflow as it was when the run started, so the run can go on after a restart. */
  async saveWorkflow(id: string, workflow: Workflow): Promise<void> {
    const dir = this.dir(id);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'workflow.json'), JSON.stringify(workflow, null, 2));
  }

  async loadWorkflow(id: string): Promise<Workflow> {
    return JSON.parse(await fs.readFile(path.join(this.dir(id), 'workflow.json'), 'utf8')) as Workflow;
  }

  /** Where a log entry is appended and announced, one after another: the order of the calls. */
  private logged: Promise<unknown> = Promise.resolve();
  private readonly logListeners = new Set<(runId: string, entry: RunLogEntry) => void>();

  /**
   * Appends an entry to the run's log, then tells the listeners of `onLog` the entry exactly as
   * written. Entries are appended in the order `log` was called, even when a step does not wait for
   * its own (`context.log`), so the file and every listener see one order.
   */
  log(id: string, entry: Record<string, unknown>): Promise<void> {
    const written = this.logged.then(async () => {
      const dir = this.dir(id);
      await fs.mkdir(dir, { recursive: true });
      const line = { at: new Date().toISOString(), ...entry } as RunLogEntry;
      await fs.appendFile(path.join(dir, 'log.jsonl'), JSON.stringify(line) + '\n');
      for (const listener of [...this.logListeners]) {
        try { listener(id, line); } catch (error) { console.error('[RepositoryManager] Studio log listener:', error); }
      }
    });
    // A failed append rejects its own call only; the next entries still go.
    this.logged = written.catch(() => undefined);
    return written;
  }

  /** Listens to every entry appended to any run's log from now on, until disposed. */
  onLog(listener: (runId: string, entry: RunLogEntry) => void): { dispose(): void } {
    this.logListeners.add(listener);
    return { dispose: () => { this.logListeners.delete(listener); } };
  }

  private readonly streamListeners = new Set<(runId: string, node: string, text: string) => void>();

  /**
   * Hands a fragment of the text a model is writing for a step to the listeners of `onStream`, now and
   * in the order given. It is transient: never written to the log or the state (plan 12). An empty
   * fragment means a new call or attempt starts, so the listener clears what it showed.
   */
  stream(runId: string, node: string, text: string): void {
    for (const listener of [...this.streamListeners]) {
      try { listener(runId, node, text); } catch (error) { console.error('[RepositoryManager] Studio stream listener:', error); }
    }
  }

  /** Listens to the text of every run's model calls as it arrives, until disposed. */
  onStream(listener: (runId: string, node: string, text: string) => void): { dispose(): void } {
    this.streamListeners.add(listener);
    return { dispose: () => { this.streamListeners.delete(listener); } };
  }

  async readLog(id: string): Promise<RunLogEntry[]> {
    const text = await fs.readFile(path.join(this.dir(id), 'log.jsonl'), 'utf8').catch(() => '');
    return text.split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line) as RunLogEntry]; } catch { return []; } });
  }

  async list(): Promise<RunState[]> {
    const names = await fs.readdir(this.folder).catch(() => [] as string[]);
    const states = await Promise.all(names.map(name => this.load(name).catch(() => undefined)));
    return states.filter((state): state is RunState => Boolean(state)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}

export interface EngineOptions {
  root: string;
  steps: Map<string, StepDefinition>;
  store: RunStore;
  model?: StudioModel;
  /** Reads a skill at its pinned commit (from the cache, or GitHub once). */
  skills?: { load(ref: string): Promise<LoadedSkill> };
  /** For code steps: the model with tools, Git, scripts. */
  code?: CodeServices;
}

/** What a run sends or changes, for the consent asked before it starts. */
export interface WorkflowEffects { promptNodes: string[]; effects: Array<{ node: string; type: string; effect: string }>; gates: string[] }

/** Every skill the workflow's steps use, each once. */
export function workflowSkills(workflow: Workflow): string[] {
  return [...new Set(workflow.nodes.flatMap(node => Array.isArray(node.skills) ? node.skills : []))];
}

/** Every model selector the workflow names (its default and its nodes'), each once. */
export function workflowModels(workflow: Workflow): string[] {
  return [...new Set([workflow.defaults?.model, ...workflow.nodes.map(node => node.model)].filter((model): model is string => Boolean(model)))];
}

export function workflowEffects(workflow: Workflow, steps: Map<string, StepDefinition>): WorkflowEffects {
  const promptNodes: string[] = [];
  const effects: WorkflowEffects['effects'] = [];
  const gates: string[] = [];
  for (const node of workflow.nodes) {
    const step = steps.get(node.type);
    if (!step) { continue; }
    if (step.usesModel) { promptNodes.push(node.id); }
    if (step.effect !== 'read') { effects.push({ node: node.id, type: node.type, effect: step.effect }); }
    if (node.type === 'gate') { gates.push(node.id); }
  }
  return { promptNodes, effects, gates };
}

/**
 * What a person can do about the step a failed or stopped run ended at (plan 11): the step, and why
 * skipping it is refused (a later step reads its output). Or why neither is possible. Read from the
 * run's own copy of the workflow; never changes anything.
 */
export type RecoveryOptions = { node: string; title: string; skipRefused?: string; unavailable?: undefined } | { unavailable: string };

export function recoveryOptions(state: RunState, workflow: Workflow): RecoveryOptions {
  if (state.status !== 'failed' && state.status !== 'stopped') {
    return { unavailable: `A run that is ${state.status} cannot be retried or skipped: only a failed or stopped run can.` };
  }
  const order = runOrder(workflow);
  // A failed run ended at its failed step; a stopped one (or one cut short) at the first step not done or skipped.
  const node = order.find(id => state.nodes[id]?.status === 'failed') ?? order.find(id => !['done', 'skipped'].includes(state.nodes[id]?.status ?? 'pending'));
  if (!node) { return { unavailable: 'Every step of this run is done or skipped, so there is no step to retry or skip.' }; }
  // A step this version no longer has (plan 23) can neither run again nor be stepped over safely: the run cannot go on.
  const removed = order.find(id => !['done', 'skipped'].includes(state.nodes[id]?.status ?? 'pending') && REMOVED_STEPS.has(workflow.nodes.find(candidate => candidate.id === id)?.type ?? ''));
  if (removed) {
    const type = workflow.nodes.find(candidate => candidate.id === removed)?.type;
    return { unavailable: `This run cannot go on: its step "${removed}" uses "${type}", which was removed in 3.15.0. Start a new run of a workflow that no longer uses it.` };
  }
  const titleOf = (id: string) => workflow.nodes.find(candidate => candidate.id === id)?.title ?? id;
  const later = new Set(order.slice(order.indexOf(node) + 1));
  const reads = (value: unknown): boolean => referencesIn(value).some(reference => { try { return referenceRoot(reference) === node; } catch { return false; } });
  // An edge's condition is read when its target is considered, and only for an edge that starts at a step that is done.
  const users = workflow.nodes.filter(candidate => later.has(candidate.id) && (reads(candidate.with) || reads(candidate.forEach)
    || (workflow.edges ?? []).some(edge => edge.to === candidate.id && edge.from !== node && reads(edge.when))));
  return {
    node, title: titleOf(node),
    ...(users.length ? { skipRefused: `Skip is not possible: ${users.map(user => user.title ?? user.id).join(', ')} ${users.length === 1 ? 'uses' : 'use'} this step's output. Retry it, or start a new run.` } : {})
  };
}

export class WorkflowEngine {
  constructor(private readonly options: EngineOptions) {}

  /** A new run, saved before anything runs. Inputs left out take their defaults. */
  async start(workflow: Workflow, hash: string, inputs: Record<string, unknown>, models: Record<string, string> = {}): Promise<RunState> {
    const now = new Date().toISOString();
    const given: Record<string, unknown> = {};
    for (const [name, spec] of Object.entries(workflow.inputs ?? {})) {
      const value = inputs[name] ?? spec.default;
      if (value === undefined || value === '') { throw new StepError(`The input "${spec.title ?? name}" has no value.`); }
      given[name] = value;
    }
    const state: RunState = {
      id: `${now.replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`,
      workflow: { id: workflow.id, version: workflow.version, title: workflow.title, hash },
      startedAt: now, updatedAt: now, status: 'running', inputs: given,
      nodes: Object.fromEntries(workflow.nodes.map(node => [node.id, { status: 'pending' as NodeStatus }])),
      approvals: {},
      ...(workflow.criteria?.length ? { criteria: [...workflow.criteria] } : {}),
      ...(Object.keys(models).length ? { models: { ...models } } : {})
    };
    await this.options.store.saveWorkflow(state.id, workflow);
    await this.options.store.save(state);
    await this.options.store.log(state.id, { type: 'start', workflow: state.workflow, inputs: Object.keys(given), ...(state.models ? { models: state.models } : {}) });
    return state;
  }

  /**
   * The person's answer to what the run waits for; continue() then goes on (or stops). A review
   * needs the workflow: Retry and Stop undo what the step changed.
   */
  async answer(state: RunState, decision: Decision, workflow?: Workflow): Promise<RunState> {
    if (state.status !== 'waiting' || !state.waiting) { return state; }
    const waiting = state.waiting;
    const id = waiting.node;
    if (waiting.kind === 'review') { return this.review(state, decision === true ? 'accept' : decision === false ? 'stop' : decision, workflow); }
    const approved = decision === true || decision === 'accept';
    state.approvals[id] = approved ? 'approved' : 'rejected';
    await this.options.store.log(state.id, { type: 'approval', node: id, kind: waiting.kind, approved });
    state.waiting = undefined;
    if (approved) { state.status = 'running'; } else { state.status = 'stopped'; state.error = `Not approved at "${id}".`; }
    await this.save(state);
    return state;
  }

  private async review(state: RunState, decision: 'accept' | 'retry' | 'stop', workflow: Workflow | undefined): Promise<RunState> {
    const id = state.waiting!.node;
    const node = workflow?.nodes.find(candidate => candidate.id === id);
    const step = node ? this.options.steps.get(node.type) : undefined;
    if (!workflow || !node || !step?.review) { throw new StepError(`The step "${id}" cannot be reviewed here.`); }
    const output = state.nodes[id]?.output;
    const attempts = state.attempts?.[id] ?? 0;
    if (decision === 'retry' && attempts >= step.review.maxAttempts) { throw new StepError(`"${id}" already ran ${attempts} times.`); }
    await this.options.store.log(state.id, { type: 'review', node: id, decision, verdict: state.waiting!.verdict });
    state.waiting = undefined;
    if (decision === 'accept') {
      state.nodes[id] = { status: 'done', output };
      state.status = 'running';
      await this.save(state);
      return state;
    }
    const kept = await step.review.undo(output, this.context(workflow, node, state, { cancelled: false }));
    const note = kept.length ? ` Left as they are (changed since the step): ${kept.join(', ')}.` : '';
    state.nodes[id] = { status: 'pending' };
    if (decision === 'retry') {
      state.feedback = { ...state.feedback, [id]: step.review.feedback(output) };
      state.status = 'running';
      state.error = note ? note.trim() : undefined;
    } else {
      state.status = 'stopped';
      state.error = `Stopped at the review of "${id}"; its changes were undone.${note}`;
    }
    await this.save(state);
    return state;
  }

  /** Checks that a person may retry or skip, and which step; throws the reason otherwise. Changes nothing. */
  private recoverable(state: RunState, workflow: Workflow, node: string | undefined, skipping: boolean): string {
    const options = recoveryOptions(state, workflow);
    if (options.unavailable !== undefined) { throw new StepError(options.unavailable); }
    if (node !== undefined && node !== options.node) {
      throw new StepError(`Only the step the run ended at can be ${skipping ? 'skipped' : 'retried'}: this run ended at "${options.node}", not "${node}".`);
    }
    if (skipping && options.skipRefused) { throw new StepError(options.skipRefused); }
    return options.node;
  }

  /**
   * Runs the step a failed or stopped run ended at again (plan 11). Its earlier gate or effect answer is
   * removed, so it asks again; its attempts and feedback stay. Then `continue` goes on, as after a resume.
   * `node` is the step the person was shown: a run that has moved on since is refused.
   */
  async retry(state: RunState, workflow: Workflow, node?: string): Promise<RunState> {
    const id = this.recoverable(state, workflow, node, false);
    state.nodes[id] = { status: 'pending' };
    delete state.approvals[id];
    this.reopen(state);
    await this.options.store.log(state.id, { type: 'retry', node: id, by: 'person' });
    await this.save(state);
    return state;
  }

  /**
   * Marks the step a failed or stopped run ended at as skipped by the person, and lets the run go on.
   * Refused when a later step reads its output.
   */
  async skip(state: RunState, workflow: Workflow, node?: string): Promise<RunState> {
    const id = this.recoverable(state, workflow, node, true);
    state.nodes[id] = { status: 'skipped' };
    this.reopen(state);
    await this.options.store.log(state.id, { type: 'skip', node: id, by: 'person' });
    await this.save(state);
    return state;
  }

  /** The run is taken up again: what said it had ended no longer applies. */
  private reopen(state: RunState): void {
    state.status = 'running';
    delete state.error;
    delete state.waiting;
    delete state.interrupted;
  }

  /** Runs until the workflow is done, a person must answer, a node fails, or it is cancelled. */
  async continue(workflow: Workflow, state: RunState, signal: CancelSignal): Promise<RunState> {
    if (state.status !== 'running') { return state; }
    const { steps, store } = this.options;
    const scope = (): Scope => ({
      inputs: state.inputs,
      nodes: Object.fromEntries(Object.entries(state.nodes).filter(([, node]) => node.status === 'done').map(([id, node]) => [id, { output: node.output }]))
    });
    try {
      for (const id of runOrder(workflow)) {
        if (state.nodes[id]?.status !== 'pending') { continue; }
        if (signal.cancelled) { return await this.stop(state, 'Cancelled'); }
        const node = workflow.nodes.find(candidate => candidate.id === id)!;
        const step = steps.get(node.type);
        if (!step) { return await this.fail(state, id, `Unknown step type "${node.type}".`); }

        // A node with incoming edges runs if at least one of them is taken.
        const incoming = (workflow.edges ?? []).filter(edge => edge.to === id);
        if (incoming.length) {
          const taken = incoming.some(edge => state.nodes[edge.from]?.status === 'done' && (!edge.when || condition(edge.when, scope())));
          if (!taken) {
            state.nodes[id] = { status: 'skipped' };
            await store.log(state.id, { type: 'skip', node: id });
            await this.save(state);
            continue;
          }
        }

        // One input per run of the step: once, or once per item of forEach.
        const base = scope();
        const looped = node.forEach === undefined ? undefined : resolve(node.forEach, base);
        // A declared loop needs a list: a missing value is an error, not one run.
        if (node.forEach !== undefined && !Array.isArray(looped)) {
          return await this.fail(state, id, `"forEach" (${node.forEach}) did not give a list (${looped === null ? 'null' : typeof looped}).`);
        }
        const items = looped as unknown[] | undefined;
        const runs = (items ?? [undefined]).map((item, index) => ({
          item, index, input: resolve(node.with ?? {}, items ? { ...base, item, index } : base) as Record<string, unknown>
        }));

        // An empty list: nothing to run, and nothing to ask.
        if (items && !items.length) {
          state.nodes[id] = { status: 'done', output: [] };
          await store.log(state.id, { type: 'done', node: id, runs: 0 });
          await this.save(state);
          continue;
        }

        const context = this.context(workflow, node, state, signal);
        // Loaded before the gate: what the person approves for a code step includes its skills' scripts.
        if (node.skills?.length) {
          if (!this.options.skills) { return await this.fail(state, id, 'Skills cannot be read here.'); }
          try {
            context.skills = await Promise.all(node.skills.map(ref => this.options.skills!.load(ref)));
          } catch (error) {
            return await this.fail(state, id, `A skill could not be read: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        // The engine's gate: before a step that writes, runs a command or sends; and at every gate node.
        const asks = node.type === 'gate' || step.effect !== 'read';
        if (asks && state.approvals[id] !== 'approved') {
          const previews = await Promise.all(runs.map(run => step.preview ? step.preview(run.input, context) : Promise.resolve(JSON.stringify(run.input, null, 2))));
          state.status = 'waiting';
          state.waiting = {
            node: id,
            kind: node.type === 'gate' ? 'gate' : 'effect',
            title: node.type === 'gate' ? String(runs[0].input.title ?? node.title ?? id) : `${step.title}: ${node.title ?? id}`,
            effect: step.effect,
            preview: previews.length > 1 ? previews.map((text, index) => `[${index + 1}/${previews.length}]\n${text}`).join('\n\n') : previews[0]
          };
          await store.log(state.id, { type: 'waiting', node: id, kind: state.waiting.kind, effect: step.effect });
          await this.save(state);
          return state;
        }

        if (context.skills) { await store.log(state.id, { type: 'skills', node: id, skills: context.skills.map(skill => skill.ref) }); }
        await store.log(state.id, { type: 'node', node: id, step: node.type, runs: runs.length });
        const outputs: unknown[] = [];
        for (const run of runs) {
          if (signal.cancelled) { return await this.stop(state, 'Cancelled'); }
          try {
            outputs.push(await step.run(run.input, context));
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (signal.cancelled || message === 'Cancelled') { return await this.stop(state, 'Cancelled'); }
            return await this.fail(state, id, items ? `Item ${run.index + 1}: ${message}` : message);
          }
        }
        if (step.review && !items) {
          const attempts = (state.attempts?.[id] ?? 0) + 1;
          state.attempts = { ...state.attempts, [id]: attempts };
          state.nodes[id] = { status: 'pending', output: outputs[0] };
          if (state.feedback) { delete state.feedback[id]; }
          state.status = 'waiting';
          state.waiting = {
            node: id, kind: 'review', title: `Review: ${node.title ?? id}`, effect: step.effect,
            preview: step.review.preview(outputs[0]), verdict: step.review.verdict(outputs[0]), attempts, maxAttempts: step.review.maxAttempts
          };
          await store.log(state.id, { type: 'waiting', node: id, kind: 'review', verdict: state.waiting.verdict });
          await this.save(state);
          // The changes are in the saved state now: the write journal is no longer needed (#140).
          await fs.rm(journalFile(store, state.id, id), { force: true });
          return state;
        }
        state.nodes[id] = { status: 'done', output: items ? outputs : outputs[0] };
        await store.log(state.id, { type: 'done', node: id });
        await this.save(state);
      }
    } catch (error) {
      // A condition or reference that cannot be read at run time.
      const current = Object.entries(state.nodes).find(([, node]) => node.status === 'pending');
      return await this.fail(state, current?.[0] ?? '', error instanceof Error ? error.message : String(error));
    }
    state.status = 'done';
    await store.log(state.id, { type: 'finish', status: 'done' });
    await this.save(state);
    return state;
  }

  private context(workflow: Workflow, node: WorkflowNode, state: RunState, signal: CancelSignal): StepContext {
    const named = node.model ?? workflow.defaults?.model;
    state.data = state.data ?? {};
    return {
      root: this.options.root, model: this.options.model, signal, workflow, node, code: this.options.code,
      modelSelector: named ? state.models?.[named] ?? named : undefined,
      run: { id: state.id, data: state.data, criteria: state.criteria ?? [] },
      feedback: state.feedback?.[node.id],
      journalFile: journalFile(this.options.store, state.id, node.id),
      log: event => { void this.options.store.log(state.id, event); },
      stream: text => { this.options.store.stream(state.id, node.id, text); }
    };
  }

  private async save(state: RunState): Promise<void> {
    state.updatedAt = new Date().toISOString();
    await this.options.store.save(state);
  }

  private async fail(state: RunState, node: string, message: string): Promise<RunState> {
    if (node && state.nodes[node]) { state.nodes[node] = { status: 'failed', error: message }; }
    state.status = 'failed';
    state.error = node ? `${node}: ${message}` : message;
    await this.options.store.log(state.id, { type: 'finish', status: 'failed', node, error: message });
    await this.save(state);
    return state;
  }

  private async stop(state: RunState, reason: string): Promise<RunState> {
    state.status = 'stopped';
    state.error = reason;
    await this.options.store.log(state.id, { type: 'finish', status: 'stopped', reason });
    await this.save(state);
    return state;
  }
}
