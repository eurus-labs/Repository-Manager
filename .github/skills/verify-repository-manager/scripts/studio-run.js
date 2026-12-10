#!/usr/bin/env node
// Drives ONE Studio run through the real WorkflowEngine and a RunStore on disk, one step per process, for
// `verify explore studio` (see ../references/features/studio.md, "## States"). Run from the repository root
// after `verify doctor` (it reads out/studio/*.js). It starts no server and reaches no network; it needs
// EXPLORE_DIR, a folder of its own, and writes only there: runs/ (the store) and work/ (the run's workspace).
//
//   begin            start the run and go on until it waits   approve | reject   answer what it waits for
//   retry | skip     the step a stopped run ended at          status              print status=… waiting=… file=…
//   log              print the run's log entries              expect k=v …        exit 1 unless status matches
//
// The workflow is two steps, as in src/test/studioRunsSmoke.js: a gate "ask", then file.write "write"
// (notes/n.txt), which asks again because it writes. Each command is a new process, so a waiting run is
// also resumed from disk, as after a restart.
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const dir = process.env.EXPLORE_DIR;
const fail = message => { process.stderr.write(`studio-run: ${message}\n`); process.exit(1); };
if (!dir) { fail('EXPLORE_DIR is not set'); }
const studio = name => require(path.join(root, 'out', 'studio', name));
if (!fs.existsSync(path.join(root, 'out', 'studio', 'engine.js'))) { fail('out/studio/engine.js is missing: run verify doctor first'); }
const { RunStore, WorkflowEngine } = studio('engine.js');
const { studioSteps } = studio('registry.js');
const { recoveryOptions } = studio('engine.js');

const flow = {
  schema: 'repository-manager/workflow@1', id: 'note', version: '1.0.0', title: 'Write a note',
  nodes: [
    { id: 'ask', type: 'gate', title: 'Go?', with: { title: 'Write the note?' } },
    { id: 'write', type: 'file.write', title: 'Write it', with: { path: 'notes/n.txt', content: 'hi' } }
  ],
  edges: [{ from: 'ask', to: 'write' }]
};
const never = { cancelled: false };
const work = path.join(dir, 'work');
fs.mkdirSync(work, { recursive: true });
const store = new RunStore(path.join(dir, 'runs'));
const engine = new WorkflowEngine({ root: work, steps: studioSteps(), store });
const idFile = path.join(dir, 'run-id');
// at=<step>: the step a stopped or failed run ended at, the one Retry and Skip act on.
const describe = state => {
  const options = state.status === 'stopped' || state.status === 'failed' ? recoveryOptions(state, flow) : undefined;
  return `status=${state.status} waiting=${state.waiting ? state.waiting.node : '-'}${options && options.node ? ` at=${options.node}` : ''} file=${fs.existsSync(path.join(work, 'notes', 'n.txt')) ? 'yes' : 'no'}`;
};
const load = async () => {
  if (!fs.existsSync(idFile)) { fail('no run yet: begin first'); }
  const id = fs.readFileSync(idFile, 'utf8').trim();
  return { state: await store.load(id), workflow: await store.loadWorkflow(id) };
};

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'begin') {
    let state = await engine.start(flow, 'explore', {});
    fs.writeFileSync(idFile, `${state.id}\n`);
    state = await engine.continue(flow, state, never);
    console.log(describe(state));
    return;
  }
  const { state, workflow } = await load();
  let next;
  switch (command) {
    case 'approve': next = await engine.continue(workflow, await engine.answer(state, true, workflow), never); break;
    case 'reject': next = await engine.answer(state, false, workflow); break;
    case 'retry': next = await engine.continue(workflow, await engine.retry(state, workflow), never); break;
    case 'skip': next = await engine.continue(workflow, await engine.skip(state, workflow), never); break;
    case 'status': console.log(describe(state)); return;
    case 'log': for (const entry of await store.readLog(state.id)) { console.log(JSON.stringify(entry)); } return;
    case 'expect': {
      const seen = describe(state);
      const wanted = args.filter(item => !seen.split(' ').includes(item));
      if (wanted.length) { fail(`expected ${args.join(' ')} but the run is ${seen}`); }
      console.log(seen);
      return;
    }
    default: fail('usage: begin | approve | reject | retry | skip | status | log | expect <key=value>…');
  }
  console.log(describe(next));
}

main().catch(error => fail(error instanceof Error ? error.message : String(error)));
