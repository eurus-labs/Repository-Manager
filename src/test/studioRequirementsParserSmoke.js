const assert = require('node:assert/strict');
const { requirementsIn } = require('../../out/studio/requirementReader.js');

  const markdown = '# Messaging\n\n## REQ-012: Send messages\n\nBody one.\n\n### Notes\n\nNested note.\n\n'
    + '## REQ-013 — Retry ##\n\nBody two.\n\n```md\n## REQ-099: inside a fence\n```\n\n## CLR-001-Q01 is not a requirement\n\n## FR-7\n';
  const found = Object.fromEntries(requirementsIn(markdown).map(([id, ...rest]) => [id, rest]));
  assert.deepEqual(Object.keys(found).sort(), ['FR-7', 'REQ-012', 'REQ-013']);
  assert.deepEqual(found['REQ-012'].slice(0, 2), ['Send messages', 3]);
  assert.ok(found['REQ-012'][2].includes('Nested note.'));
  assert.ok(!found['REQ-012'][2].includes('Body two'));
  assert.equal(found['REQ-013'][0], 'Retry');
  assert.deepEqual(requirementsIn('---\nid: "REQ-AUTH-3"\ntitle: Login\n---\n\nUsers log in.\n'), [['REQ-AUTH-3', 'Login', 1, 'Users log in.']]);

  const rst = 'Title\n=====\n\nREQ-012: Send messages\n----------------------\n\nBody one.\n\nNotes\n~~~~~\n\nNested.\n\n'
    + 'REQ_013 Retry\n-------------\n\nBody two.\n\n.. req:: Read receipts\n   :id: R_F4722\n   :status: open\n\n'
    + '   Users see when a message was read.\n\nAfter.\n\nNot a section\n---\n';
  const rstFound = Object.fromEntries(requirementsIn(rst, '.rst').map(([id, ...rest]) => [id, rest]));
  assert.deepEqual(Object.keys(rstFound).sort(), ['REQ-012', 'REQ_013', 'R_F4722']);
  assert.deepEqual(rstFound['REQ-012'].slice(0, 2), ['Send messages', 4]);
  assert.ok(rstFound['REQ-012'][2].includes('Nested.'));
  assert.ok(!rstFound['REQ-012'][2].includes('Body two'));
  assert.deepEqual(rstFound.R_F4722, ['Read receipts', 19, 'Users see when a message was read.']);
  assert.deepEqual(requirementsIn('REQ-013: Manual retry (updated)\n---------------------\n\nBody.\n\nNot a title\n---\n', '.rst'),
    [['REQ-013', 'Manual retry (updated)', 1, 'Body.\n\nNot a title\n---']]);
  assert.deepEqual(requirementsIn('Messaging\n=========\n\n.. _REQ-030:\n\nTyping indicator\n----------------\n\nShows when the other person types.\n\n'
    + '.. _intro:\n\nIntroduction\n------------\n\nNo ID here.\n', '.rst'), [['REQ-030', 'Typing indicator', 6, 'Shows when the other person types.']]);


console.log('Studio requirements parser smoke passed');
