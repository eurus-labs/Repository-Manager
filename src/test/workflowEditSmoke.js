// The visual editor's edits (src/studio/workflowEdit.ts), applied to the parsed file in Node.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { applyEdit, positions, problemNodes, serializeWorkflow, settingText, settingValue, EditError } = require('../../out/studio/workflowEdit.js');
const { stepRegistry } = require('../../out/studio/steps.js');
const { validateWorkflow } = require('../../out/studio/workflow.js');
// The provider module imports vscode; editorState itself does not use it.
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) { return request === 'vscode' ? {} : originalLoad.call(this, request, parent, isMain); };
const { editorState } = require('../../out/studio/workflowEditorProvider.js');
Module._load = originalLoad;

const steps = stepRegistry();
const required = type => steps.get(type)?.required ?? [];
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, '../../resources/studio/samples/release-notes.workflow.json'), 'utf8'));
const edit = (workflow, operation) => applyEdit(workflow, operation, required);

// Settings typed in a form: JSON when they read as JSON, text otherwise; shown back the same way.
assert.equal(settingValue('analysis/out.md'), 'analysis/out.md');
assert.equal(settingValue('${inputs.x}'), '${inputs.x}');
assert.deepEqual(settingValue('{ "a": [1, "${b.output}"] }'), { a: [1, '${b.output}'] });
assert.equal(settingValue('12'), 12);
assert.equal(settingValue('true'), true);
assert.throws(() => settingValue('{ broken'), EditError);
assert.equal(settingText('plain'), 'plain');
assert.equal(settingText('12'), '"12"', 'text that reads as a number is shown quoted, so it stays text');
assert.equal(settingValue(settingText('12')), '12');
assert.equal(settingText({ a: 1 }), '{\n  "a": 1\n}');
// Text that starts like JSON but is not ("[note] hello", "{name}") is shown quoted, and stays text.
for (const text of ['[note] hello', '{name}']) {
  assert.equal(settingText(text), JSON.stringify(text));
  assert.equal(settingValue(settingText(text)), text);
}

// The file as written: stable key order and a final newline; the sample round-trips unchanged.
const text = serializeWorkflow(sample);
assert.equal(text, serializeWorkflow(JSON.parse(text)));
assert.ok(text.endsWith('}\n'));
assert.deepEqual(Object.keys(JSON.parse(serializeWorkflow({ nodes: [], id: 'x', schema: 's' }))), ['schema', 'id', 'nodes']);

// Add: a fresh id, the step's required settings to fill in, and a place on the canvas.
let workflow = edit(sample, { op: 'addNode', type: 'file.write' });
const added = workflow.nodes.at(-1);
assert.deepEqual([added.id, added.type, added.with], ['write-1', 'file.write', { path: '', content: '' }]);
assert.ok(Array.isArray(workflow.layout['write-1']));
assert.equal(sample.nodes.length, 5, 'the original changed');
assert.equal(edit(workflow, { op: 'addNode', type: 'file.write' }).nodes.at(-1).id, 'write-2');

// Rename: edges, positions and every reference that reads it follow.
// A condition and a loop on the nodes first, so the rename has references to follow in each place.
const looped = edit(edit(sample, { op: 'setNode', id: 'check', field: 'forEach', value: '${draft.output.notes}' }), { op: 'setEdgeWhen', index: 2, value: '${draft.output.notes}' });
workflow = edit(looped, { op: 'renameNode', id: 'draft', to: 'compose' });
assert.deepEqual(workflow.edges.map(edge => [edge.from, edge.to]), [['group', 'compose'], ['compose', 'check'], ['check', 'review'], ['review', 'write']]);
assert.equal(workflow.edges[2].when, '${compose.output.notes}');
assert.equal(workflow.nodes.find(node => node.id === 'check').forEach, '${compose.output.notes}');
assert.equal(workflow.nodes.find(node => node.id === 'check').with.input.notes, '${compose.output.notes}');
assert.equal(workflow.nodes.find(node => node.id === 'review').with.show.notes, '${compose.output.notes}');
assert.equal(workflow.nodes.find(node => node.id === 'write').with.content, '${compose.output.notes}');
assert.ok(workflow.layout.compose && !workflow.layout.draft);
assert.deepEqual(validateWorkflow(workflow, steps).filter(problem => !/only a node with "forEach"/.test(problem.message)), [], 'a rename broke the workflow');
assert.throws(() => edit(sample, { op: 'renameNode', id: 'draft', to: 'check' }), /already a node/);
assert.throws(() => edit(sample, { op: 'renameNode', id: 'draft', to: 'item' }), /reserved/);
assert.throws(() => edit(sample, { op: 'renameNode', id: 'draft', to: 'Bad Name' }), /not a valid node name/);
// A node whose id starts like another's is not renamed by mistake.
const prefix = edit(edit(sample, { op: 'renameNode', id: 'group', to: 'read' }), { op: 'renameNode', id: 'read', to: 'source' });
assert.equal(prefix.nodes.find(node => node.id === 'draft').with.input, '${source.output}');
const similar = edit(edit(sample, { op: 'renameNode', id: 'check', to: 'check-all' }), { op: 'renameNode', id: 'draft', to: 'check' });
assert.equal(similar.nodes.find(node => node.id === 'check-all').with.input.notes, '${check.output.notes}');
assert.equal(similar.nodes.find(node => node.id === 'review').with.show.problems, '${check-all.output.problems}');

// Remove: its edges and position go too.
workflow = edit(sample, { op: 'removeNode', id: 'check' });
assert.deepEqual(workflow.edges.map(edge => `${edge.from}>${edge.to}`), ['group>draft', 'review>write']);
assert.equal(workflow.layout.check, undefined);
assert.ok(validateWorkflow(workflow, steps).some(problem => /"check" does not run before this|no node "check"/.test(problem.message)),
  'a reference to the removed node is not reported');

// Settings, node fields, edges and their conditions.
workflow = edit(sample, { op: 'setSetting', id: 'write', key: 'format', value: 'json' });
assert.equal(workflow.nodes.find(node => node.id === 'write').with.format, 'json');
workflow = edit(workflow, { op: 'setSetting', id: 'write', key: 'format', value: '' });
assert.equal('format' in workflow.nodes.find(node => node.id === 'write').with, false, 'an emptied optional setting stays');
workflow = edit(workflow, { op: 'setSetting', id: 'write', key: 'path', value: '' });
assert.equal(workflow.nodes.find(node => node.id === 'write').with.path, '', 'a required setting disappeared');
workflow = edit(sample, { op: 'setNode', id: 'group', field: 'forEach', value: '${inputs.changes}' });
assert.equal(workflow.nodes.find(node => node.id === 'group').forEach, '${inputs.changes}');
workflow = edit(workflow, { op: 'setNode', id: 'group', field: 'forEach', value: '' });
assert.equal(workflow.nodes.find(node => node.id === 'group').forEach, undefined);
workflow = edit(sample, { op: 'addEdge', from: 'group', to: 'write' });
assert.equal(workflow.edges.length, 5);
assert.equal(edit(workflow, { op: 'addEdge', from: 'group', to: 'write' }).edges.length, 5, 'a duplicate edge was added');
assert.throws(() => edit(sample, { op: 'addEdge', from: 'write', to: 'write' }), /cannot follow itself/);
workflow = edit(sample, { op: 'setEdgeWhen', index: 2, value: '${check.output.problems}' });
assert.equal(workflow.edges[2].when, '${check.output.problems}');
workflow = edit(workflow, { op: 'setEdgeWhen', index: 2, value: '' });
assert.equal(workflow.edges[2].when, undefined);
workflow = edit(sample, { op: 'move', id: 'write', at: [10.4, 20.6] });
assert.deepEqual(workflow.layout.write, [10, 21]);

// Inputs, prompts and types.
workflow = edit(sample, { op: 'addInput', name: 'release' });
workflow = edit(workflow, { op: 'setInput', name: 'release', field: 'type', value: 'repository' });
workflow = edit(workflow, { op: 'setInput', name: 'release', field: 'default', value: '{ "path": "x" }' });
assert.deepEqual(workflow.inputs.release, { type: 'repository', title: 'release', default: { path: 'x' } });
assert.throws(() => edit(workflow, { op: 'setInput', name: 'release', field: 'type', value: 'number' }), /string, folder or repository/);
workflow = edit(edit(sample, { op: 'addPrompt', name: 'summarize' }), { op: 'setPrompt', name: 'summarize', field: 'output', value: 'ReleaseNotes' });
assert.equal(workflow.prompts.summarize.output, 'ReleaseNotes');
assert.throws(() => edit(sample, { op: 'setType', name: 'ReleaseNotes', schema: '[' }), /not valid JSON/);
workflow = edit(edit(sample, { op: 'addType', name: 'Plan' }), { op: 'setType', name: 'Plan', schema: '{"type":"array"}' });
assert.deepEqual(workflow.types.Plan, { type: 'array' });
assert.throws(() => edit(sample, { op: 'teleport' }), /Unknown edit/);

// Positions: saved ones are kept; the rest go in a column by depth along the edges.
const unplaced = { ...sample, layout: undefined };
assert.deepEqual(positions(unplaced), { group: [0, 0], draft: [260, 0], check: [520, 0], review: [780, 0], write: [1040, 0] });
assert.deepEqual(edit(unplaced, { op: 'arrange' }).layout, positions(unplaced));

// What the page is given: problems on the nodes they concern, effects once it validates.
const state = editorState(serializeWorkflow(sample), steps);
assert.equal(state.editable, true);
assert.deepEqual(state.problems, []);
assert.deepEqual(state.effects.effects, [{ node: 'write', type: 'file.write', effect: 'write' }]);
assert.deepEqual(state.effects.gates, ['review']);
assert.equal(state.settings.group.input, '${inputs.changes}');
assert.equal(state.catalog.find(step => step.type === 'file.write').asks, 'writes files');
const broken = editorState(serializeWorkflow(edit(sample, { op: 'removeNode', id: 'draft' })), steps);
assert.ok(broken.problems.some(problem => problem.nodes.includes('check')));
assert.equal(broken.effects, undefined);
// A file that still has a removed step opens in the editor with the reason on that step, and Run is not offered (no effects).
const removed = editorState(JSON.stringify({ ...sample, nodes: [...sample.nodes, { id: 'old', type: 'docs.requirements', with: { from: 'docs' } }] }), steps);
assert.equal(removed.editable, true);
assert.ok(removed.problems.some(problem => problem.nodes.includes('old') && /^"docs\.requirements" was removed in 3\.15\.0: .*Replace this step, for example with a prompt step on the files\.$/.test(problem.message)));
assert.equal(removed.effects, undefined);
assert.match(editorState('{ nope', steps).error, /^The file is not valid JSON/);
assert.match(editorState('[]', steps).error, /not a workflow/);
// Such a setting does not stop the editor from loading.
const odd = JSON.parse(serializeWorkflow(sample));
odd.nodes.find(node => node.id === 'write').with.title = '[note] {draft}';
assert.equal(editorState(JSON.stringify(odd), steps).settings.write.title, '"[note] {draft}"');
// A graph the diagram cannot draw is said, with its problems, not drawn.
for (const bad of [{ nodes: [null] }, { nodes: [{ id: 'a', type: 'gate' }], edges: [null] }, { nodes: [{ id: 'a', type: 'gate' }], layout: [] }]) {
  const state = editorState(JSON.stringify({ ...sample, ...bad }), steps);
  assert.equal(state.editable, false);
  assert.match(state.error, /^The diagram cannot be drawn:\n• /);
}
assert.deepEqual(problemNodes(sample, 'edges[2].when'), ['check', 'review']);

console.log('Workflow edit smoke passed');
