const assert = require('node:assert/strict');
const manifest = require('../../package.json');

// The removed UI must not appear in VS Code, while Studio's workflow editor remains available.
assert.ok(!manifest.contributes.viewsContainers.activitybar.some(item => item.id === 'repository-manager-requirements'));
assert.ok(!manifest.contributes.commands.some(item => item.command.startsWith('repositoryManager.requirements.')));
assert.ok(!manifest.contributes.customEditors.some(item => item.viewType === 'repositoryManager.requirementEditor'));
assert.ok(manifest.contributes.customEditors.some(item => item.viewType === 'repositoryManager.workflowEditor'));
console.log('requirements removal smoke passed');
