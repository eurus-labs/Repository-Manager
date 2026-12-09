// Webview script for Repository Manager
// This file is loaded as an external script by the webview panel.
// Initial repository data is provided via window.__initialRepositories (set by inline script).

(function () {
  const vscode = acquireVsCodeApi();
  // Shared helpers from dashboardFormat.js, which the page loads before this script.
  const { escapeHtml, shortRevision } = window.RepositoryDashboardFormat;
  const { createWorkingTreeState, workingTreeCountText, workingChangeStatus } = window.RepositoryDashboardWorkingTree;
  // The Uncommitted changes state (status, selection, discard, status requests): resources/dashboardWorkingTree.js.
  const workingState = createWorkingTreeState();

  // Restore state from previous session
  const previousState = vscode.getState() || {};
  let repositoryData = previousState.repositoryData || previousState.submoduleData || (window.__initialRepositories || []);
  let activeDashboardRepository = previousState.activeDashboardRepository || (repositoryData[0] && repositoryData[0].path) || '.';
  let selectedDashboardCommit = previousState.selectedDashboardCommit || null;
  let historySearchTimer = null;
  let selectedDashboardFile = null;
  let comparisonBaseHash = null;
  let activeComparisonTarget = null;
  let comparisonSource = null;
  let commitCompareSelection = Array.isArray(previousState.commitCompareSelection)
    ? previousState.commitCompareSelection.slice(0, 2)
    : [];
  let comparisonRepository = previousState.comparisonRepository || activeDashboardRepository;
  let dashboardActivated = false;
  let repositoryRefs = { branches: [], tags: [], remotes: [], stashes: [] };
  let pendingBranchCheckout = null;
  // The branch a click last checked out, so a late update from origin only reloads the branch still shown.
  let switchedBranch = null;
  // Set when a branch switch is waiting for its history to be drawn; the page then reports it (debug.timings).
  let branchHistoryDrawnPending = false;
  let historyPanelHeight = Number(previousState.historyPanelHeight) || 0;
  let summaryModelsState = 'idle'; // the Model menu's list: idle (not loaded), loading, loaded
  let filesPanelWidth = Number(previousState.filesPanelWidth) || 0;
  const defaultHistoryColumnWidths = [76, 420, 150, 110, 80];
  let historyColumnWidths = Array.isArray(previousState.historyColumnWidths)
    && previousState.historyColumnWidths.length === defaultHistoryColumnWidths.length
    ? previousState.historyColumnWidths.map(Number)
    : [];
  let renderedHistoryColumnWidths = defaultHistoryColumnWidths.slice();
  let historyGraphWidth = 76;
  let loadedHistoryGraphModel = null;
  let historyGraphGeometryFrame = 0;
  let historyGraphGeometrySignature = '';
  let historyColumnMinimums = [52, 80, 58, 54, 52];
  const runningToolbarOperations = new Set();
  // The Commit dialog's state (files, scope, filter, preview, Copilot's message): dashboardCommitDialog.js.
  // The History's loading state (commits, upstream, request id, next offset, filters): dashboardHistory.js.
  const historyState = window.RepositoryDashboardHistory.createHistoryState({ savedFilters: previousState.dashboardHistoryState });
  const commitDialog = window.RepositoryDashboardCommitDialog.createCommitDialogState({ fileFilter: previousState.commitFileFilter });
  // Uncommitted changes: a row above the history and the working tree in the detail pane. They are
  // shown by default when there are changes and no commit was picked (commitChosen).
  const WORKING_TREE = '__working_tree__';
  let commitChosen = false;
  // Apart from the commit dialog's preview ids, so each side knows its own replies.
  let workingPreviewRequestId = 1000000;
  let workingDiffMode = null;
  let uncommittedRowRendered = false;
  // Side Bar sections folded away (Branches, Changes), kept with the page's state.
  const collapsedSidebarSections = new Set(Array.isArray(previousState.collapsedSidebarSections)
    ? previousState.collapsedSidebarSections.filter(name => typeof name === 'string') : []);
  // The active repository's branch and commit at the last repository list, to notice HEAD moving.
  let activeHeadSignature = { repositoryPath: null, head: '' };
  let historyDrawnReported = false;
  let changeSummaryRequestId = 0;
  let changeSummarySelection = null;
  let selectedSummaryModelId = '';
  // The chosen model's name until the list loads (it is restored from the extension at start).
  let selectedSummaryModelName = '';
  let selectedModelRestored = false;
  // The model id the extension has saved ('' for Default); after a fallback it differs from the one in use.
  let savedSummaryModelId = '';
  let summaryModels = []; // { id, name } in Copilot's order, once loaded
  let pinnedModelIds = []; // saved by the extension for every workspace; listed first in the Model menu
  // The Repository Review tab's last review, as the extension reports it (ReviewBridge).
  let reviewStatus = { state: 'idle' };
  let historyDateFormat = null; // shared by every history row (see formatHistoryDate)
  let repositoryDataAt = Date.now(); // when the repository list was last received (the page starts with it)
  // Names for the ends of the loaded comparison (e.g. a release tag and a branch), for reviews of it.
  let comparisonLabels = null;
  const changeSummaries = new Map();
  let activeChangeSummaryKey = null;
  let historyContextTarget = null;
  let branchFromCommitTarget = null;

  function hideHistoryContextMenu() {
    document.getElementById('historyContextMenu').hidden = true;
    const branchMenu = document.getElementById('historyBranchMenu');
    if (branchMenu) branchMenu.hidden = true;
    const changesMenu = document.getElementById('changesContextMenu');
    if (changesMenu) changesMenu.hidden = true;
  }

  // Right-click a changed file to open it in the diff editor or review just that file; for
  // uncommitted changes, also Discard (that file or all; picking several is the Side Bar's). The Uncommitted changes row offers Discard All. The host asks before a discard and keeps a
  // copy first.
  let changesContextTarget = null;
  // With uncommitted changes, the diff panel stands for the file it shows: its menu is that file's.
  function workingDiffTarget(target) {
    if (selectedDashboardCommit !== WORKING_TREE || !selectedDashboardFile || !target.closest('#commitContent .diff-panel')) return null;
    return Array.from(document.querySelectorAll('#dashboardChangedFiles .changed-file-item')).find(item => item.dataset.path === selectedDashboardFile) || null;
  }
  function showChangesContextMenu(element, x, y) {
    const file = element.closest('.changed-file-item');
    const local = selectedDashboardCommit === WORKING_TREE || !file;
    if (local ? !dashboardWorkingChanges().length : !changeSummarySelection || changeSummarySelection.local) return false;
    hideHistoryContextMenu();
    const filePath = file ? file.dataset.path : null;
    const paths = filePath ? [filePath] : [];
    changesContextTarget = { repositoryPath: activeDashboardRepository, path: filePath, paths, local };
    const menu = document.getElementById('changesContextMenu');
    // A file still in conflict (after a merge, rebase, pick, revert or stash) can get a suggested resolution.
    menu.querySelector('[data-action="contextSuggestResolution"]').hidden =
      !(file && local && dashboardWorkingChanges().some(change => change.path === file.dataset.path && change.conflicted));
    menu.querySelector('[data-action="contextOpenInEditor"]').hidden = !file || !canOpenInEditor();
    menu.querySelector('[data-action="contextReviewFile"]').hidden = !file;
    const discardFile = menu.querySelector('[data-action="contextDiscardFile"]');
    discardFile.hidden = !file || !local;
    menu.querySelector('[data-action="contextDiscardAll"]').hidden = !local;
    menu.hidden = false;
    const width = window.innerWidth || document.documentElement.clientWidth;
    const height = window.innerHeight || document.documentElement.clientHeight;
    menu.style.left = `${Math.max(0, Math.min(x, width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, height - menu.offsetHeight - 8))}px`;
    menu.querySelector('button:not([hidden])').focus();
    return true;
  }

  // The Model and Copilot settings menus open from items of the ⋯ menu, which closes first: they
  // are placed under the ⋯ button, and focus goes back to it.
  function menuAnchor(toggle) {
    if (toggle && toggle.offsetParent !== null) return toggle;
    return document.getElementById('dashboardMoreButton') || toggle;
  }

  // The ⋯ menu: what is not used on every visit (Refresh, Compare branches, Undo, Include remote
  // branches, Review branch, the Copilot model and settings).
  function hideDashboardMoreMenu(restoreFocus) {
    const menu = document.getElementById('dashboardMoreMenu');
    const toggle = document.getElementById('dashboardMoreButton');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
      if (restoreFocus) toggle.focus();
    }
  }

  function showDashboardMoreMenu() {
    const menu = document.getElementById('dashboardMoreMenu');
    const toggle = document.getElementById('dashboardMoreButton');
    if (!menu || !toggle) return;
    syncIncludeRemotesItem();
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    const anchor = toggle.getBoundingClientRect();
    const width = window.innerWidth || document.documentElement.clientWidth;
    menu.style.left = `${Math.max(0, Math.min(anchor.right - menu.offsetWidth, width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${anchor.bottom + 2}px`;
    menu.querySelector('button:not([disabled])').focus();
  }

  function syncIncludeRemotesItem() {
    const box = document.getElementById('dashboardIncludeRemotes');
    const item = document.getElementById('includeRemotesItem');
    if (box && item) item.setAttribute('aria-checked', String(box.checked));
    const firstParentBox = document.getElementById('dashboardFirstParent');
    const firstParentItem = document.getElementById('firstParentItem');
    if (firstParentBox && firstParentItem) firstParentItem.setAttribute('aria-checked', String(firstParentBox.checked));
    // First-parent only shows one line, so the remote branches filter keeps its state but does nothing.
    if (item) {
      const unused = Boolean(firstParentBox && firstParentBox.checked);
      if (unused) item.setAttribute('aria-disabled', 'true'); else item.removeAttribute('aria-disabled');
      item.title = unused ? 'Not used while First-parent only is on' : 'Include remote branches in the graph';
    }
  }

  // Review branch's menu: the changed files (the button's own review) or every file. Nothing is
  // remembered, so All files, which sends far more code, is always chosen on purpose.
  function hideReviewBranchMenu(restoreFocus) {
    const menu = document.getElementById('reviewBranchMenu');
    const toggle = document.getElementById('reviewBranchMenuButton');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
      if (restoreFocus) toggle.focus();
    }
  }

  function showReviewBranchMenu() {
    const menu = document.getElementById('reviewBranchMenu');
    const toggle = document.getElementById('reviewBranchMenuButton');
    if (!menu || !toggle) return;
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    const anchor = toggle.getBoundingClientRect();
    const width = window.innerWidth || document.documentElement.clientWidth;
    menu.style.left = `${Math.max(0, Math.min(anchor.right - menu.offsetWidth, width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${anchor.bottom + 2}px`;
    menu.querySelector('button').focus();
  }

  // The ⚙ menu next to Model: when to ask before code is sent to Copilot (a VS Code setting the
  // extension owns and reports), and a way to all the extension's settings.
  function hideCopilotSettingsMenu(restoreFocus) {
    const menu = document.getElementById('copilotSettingsMenu');
    const toggle = document.getElementById('copilotSettingsButton');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
      if (restoreFocus) menuAnchor(toggle).focus();
    }
  }

  function showCopilotSettingsMenu() {
    const menu = document.getElementById('copilotSettingsMenu');
    const toggle = document.getElementById('copilotSettingsButton');
    if (!menu || !toggle) return;
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    const anchor = menuAnchor(toggle).getBoundingClientRect();
    const width = window.innerWidth || document.documentElement.clientWidth;
    menu.style.left = `${Math.max(0, Math.min(anchor.right - menu.offsetWidth, width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${anchor.bottom + 2}px`;
    (menu.querySelector('[aria-checked="true"]') || menu.querySelector('button')).focus();
  }

  function renderCopilotSettings(settings) {
    document.querySelectorAll('#copilotSettingsMenu [data-action="setAskBeforeSending"]').forEach(item => {
      item.setAttribute('aria-checked', String(item.dataset.value === settings.askBeforeSending));
    });
  }

  // The Model menu: Default, the pinned models, the rest in Copilot's order, and Reload. Each model
  // row is two items: choose it, or pin it (📌), so a model can be pinned without being chosen.
  function summaryModelRow(model, pinned) {
    const name = escapeHtml(model.name);
    const id = escapeHtml(model.id);
    return `<div class="summary-model-row" role="none">` +
      `<button type="button" role="menuitemradio" class="summary-model-choice" data-action="chooseSummaryModel" data-model-id="${id}" aria-checked="${model.id === selectedSummaryModelId}">${name}</button>` +
      `<button type="button" role="menuitemcheckbox" class="summary-model-pin" data-action="toggleSummaryModelPin" data-model-id="${id}" aria-checked="${pinned}" aria-label="${pinned ? 'Unpin' : 'Pin'} ${name}" title="${pinned ? 'Unpin: list it with the other models' : 'Pin: list it first, in every workspace'}">📌</button>` +
      `</div>`;
  }

  function renderSummaryModelMenu() {
    const menu = document.getElementById('summaryModelMenu');
    const name = document.getElementById('summaryModelName');
    const selected = summaryModels.find(model => model.id === selectedSummaryModelId);
    if (name) {
      name.textContent = selected ? selected.name
        : selectedSummaryModelId && selectedSummaryModelName ? selectedSummaryModelName
          : summaryModelsState === 'loading' && !summaryModels.length ? 'Default (loading list…)' : 'Default';
    }
    if (!menu) return;
    const pinned = summaryModels.filter(model => pinnedModelIds.includes(model.id));
    const others = summaryModels.filter(model => !pinnedModelIds.includes(model.id));
    let html = `<button type="button" role="menuitemradio" class="summary-model-choice" data-action="chooseSummaryModel" data-model-id="" aria-checked="${!selectedSummaryModelId}" title="The first Copilot model VS Code offers">Default</button>`;
    if (summaryModelsState === 'loading') html += '<div class="menu-heading" role="presentation">Loading models…</div>';
    if (pinned.length) {
      html += '<div class="menu-heading" role="presentation">Pinned</div>' + pinned.map(model => summaryModelRow(model, true)).join('');
      if (others.length) html += '<div class="menu-heading" role="presentation">All models</div>';
    }
    html += others.map(model => summaryModelRow(model, false)).join('');
    html += '<div class="menu-separator" role="separator"></div><button type="button" role="menuitem" class="summary-model-choice" data-action="reloadSummaryModels">↻ Reload model list</button>';
    // Rebuilding the menu drops focus: put it back on the same item (a pinned row moves to the top).
    const focused = menu.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused ? [focused.dataset.action, focused.dataset.modelId] : null;
    menu.innerHTML = html;
    if (focusKey && !menu.hidden) {
      const again = Array.from(menu.querySelectorAll('button')).find(item => item.dataset.action === focusKey[0] && item.dataset.modelId === focusKey[1]);
      (again || menu.querySelector('[role="menuitemradio"][aria-checked="true"]') || menu.querySelector('button')).focus();
    }
  }

  function hideSummaryModelMenu(restoreFocus) {
    const menu = document.getElementById('summaryModelMenu');
    const toggle = document.getElementById('summaryModelButton');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
      if (restoreFocus) menuAnchor(toggle).focus();
    }
  }

  function showSummaryModelMenu() {
    const menu = document.getElementById('summaryModelMenu');
    const toggle = document.getElementById('summaryModelButton');
    if (!menu || !toggle) return;
    if (summaryModelsState === 'idle') actions.loadSummaryModels(); // the list loads on first open
    renderSummaryModelMenu();
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    const anchor = menuAnchor(toggle).getBoundingClientRect();
    const width = window.innerWidth || document.documentElement.clientWidth;
    const height = window.innerHeight || document.documentElement.clientHeight;
    menu.style.left = `${Math.max(0, Math.min(anchor.right - menu.offsetWidth, width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${anchor.bottom + 2}px`;
    menu.style.maxHeight = `${Math.max(120, height - anchor.bottom - 12)}px`;
    (menu.querySelector('[role="menuitemradio"][aria-checked="true"]') || menu.querySelector('button')).focus();
  }

  // Arrow keys move between rows (keeping to the choose or pin column), Left/Right between the two.
  function moveInSummaryModelMenu(event) {
    const menu = document.getElementById('summaryModelMenu');
    const current = event.target.closest && event.target.closest('#summaryModelMenu button');
    if (!menu || !current) return;
    const onPin = current.classList.contains('summary-model-pin');
    let next = null;
    if (event.key === 'ArrowRight' && !onPin) next = current.parentElement.querySelector('.summary-model-pin');
    else if (event.key === 'ArrowLeft' && onPin) next = current.parentElement.querySelector('.summary-model-choice');
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const choices = Array.from(menu.querySelectorAll('.summary-model-choice'));
      const at = choices.indexOf(onPin ? current.parentElement.querySelector('.summary-model-choice') : current);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
        : (at + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
      next = choices[index];
      // Stay in the pin column when the row has one.
      const pin = onPin && next.parentElement.classList.contains('summary-model-row') ? next.parentElement.querySelector('.summary-model-pin') : null;
      if (pin) next = pin;
    } else return;
    event.preventDefault();
    if (next) next.focus();
  }

  // Operation paused in each repository ('rebase', 'merge', ...), as last reported by the extension.
  const pendingOperations = {};
  let historyContextMenuPoint = null;

  // Show menu items such as Continue/Abort rebase only while their operation is in progress.
  function applyHistoryMenuOperation() {
    const operation = pendingOperations[activeDashboardRepository] || null;
    document.querySelectorAll('#historyContextMenu [data-requires-operation]').forEach(item => {
      item.hidden = item.dataset.requiresOperation !== operation;
    });
  }

  function positionHistoryContextMenu() {
    const menu = document.getElementById('historyContextMenu');
    if (!menu || !historyContextMenuPoint) return;
    const width = window.innerWidth || document.documentElement.clientWidth;
    const height = window.innerHeight || document.documentElement.clientHeight;
    menu.style.left = `${Math.max(0, Math.min(historyContextMenuPoint.x, width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(0, Math.min(historyContextMenuPoint.y, height - menu.offsetHeight - 8))}px`;
  }

  // The branch a history label stands for in merge and rebase: a local branch, or a remote-tracking one
  // that is not at the same commit as its local branch (those are folded into one label). origin/HEAD is none.
  function historyRefTarget(ref, list) {
    if (!ref || !ref.name) return '';
    if (ref.kind === 'head' || ref.kind === 'local-branch') return ref.name;
    if (ref.kind !== 'remote-branch' || /\/HEAD$/.test(ref.name)) return '';
    const local = ref.name.startsWith('origin/') ? ref.name.slice('origin/'.length) : '';
    return local && (list || []).some(other => (other.kind === 'head' || other.kind === 'local-branch') && other.name === local) ? '' : ref.name;
  }

  // The namespace a label's branch lives in, sent with its name: a local branch can be called origin/x too.
  const branchKindOf = refKind => (refKind === 'remote-branch' || refKind === 'remote') ? 'remote' : 'local';

  function currentBranchName() {
    const repository = getRepository(activeDashboardRepository);
    return (repository && repository.currentBranch) || '';
  }

  // Merge and rebase items for one branch: Git acts on HEAD, so the other end is the current branch.
  function branchActionItems(name, current, kind) {
    const safe = escapeHtml(name);
    const kindAttr = ` data-kind="${kind}"`;
    const now = escapeHtml(current);
    return `<button type="button" role="menuitem" data-action="contextRebaseOntoBranch" data-branch="${safe}"${kindAttr} title="Put ${now}'s own commits on top of ${safe}; you see the commits and the predicted conflicts first">Rebase ${now} onto ${safe}…</button>` +
      `<button type="button" role="menuitem" data-action="contextMergeBranch" data-branch="${safe}"${kindAttr} title="Bring ${safe}'s commits into ${now}; you see them and the predicted conflicts first">Merge ${safe} into ${now}…</button>`;
  }

  // The commit's other branches can be merged or rebased onto; its local ones (not the current one) can be deleted.
  function fillHistoryBranchItems(commit) {
    const box = document.getElementById('historyContextBranches');
    if (!box) return;
    const known = new Map(((repositoryRefs && repositoryRefs.branches) || []).map(branch => [branch.name, branch]));
    const names = (commit.refs || []).filter(ref => ref.kind === 'local-branch' && !ref.isCurrent).map(ref => ref.name);
    box.innerHTML = names.map(name => `<button type="button" role="menuitem" data-action="contextDeleteBranch" data-branch="${escapeHtml(name)}" data-has-remote="${known.get(name) && known.get(name).hasRemote ? 'true' : 'false'}" title="Delete the local branch ${escapeHtml(name)}; you choose whether origin's goes too">Delete Branch '${escapeHtml(name)}'…</button>`).join('');
    box.hidden = !names.length;
    const actionBox = document.getElementById('historyContextBranchActions');
    if (!actionBox) return;
    const current = currentBranchName();
    const refs = commit.refs || [];
    const targets = current
      ? refs.filter(ref => !ref.isCurrent && ref.kind !== 'head').map(ref => ({ name: historyRefTarget(ref, refs), kind: branchKindOf(ref.kind) }))
        .filter((item, index, all) => item.name && item.name !== current && all.findIndex(other => other.name === item.name && other.kind === item.kind) === index)
      : [];
    actionBox.innerHTML = targets.map(item => branchActionItems(item.name, current, item.kind)).join('');
    actionBox.hidden = !targets.length;
  }

  function placeBranchMenu(menu, x, y) {
    menu.hidden = false;
    const width = window.innerWidth || document.documentElement.clientWidth;
    const height = window.innerHeight || document.documentElement.clientHeight;
    menu.style.left = `${Math.max(0, Math.min(x, width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, height - menu.offsetHeight - 8))}px`;
    const first = menu.querySelector('button:not([aria-disabled="true"])');
    (first || menu).focus();
  }

  // The menu of one branch label (right-click, the context-menu key or Shift+F10): what drag offers, and Checkout.
  function showBranchLabelMenu(label, x, y) {
    const row = label.closest('.history-row');
    const menu = document.getElementById('historyBranchMenu');
    const target = label.dataset.target;
    if (!menu || !target) return false;
    hideHistoryContextMenu();
    historyContextTarget = { repositoryPath: activeDashboardRepository, hash: row ? row.dataset.commit : '' };
    const current = currentBranchName();
    const safe = escapeHtml(target);
    const now = escapeHtml(current);
    const kindAttr = ` data-kind="${branchKindOf(label.dataset.kind)}"`;
    const known = new Map(((repositoryRefs && repositoryRefs.branches) || []).map(branch => [branch.name, branch]));
    const items = [];
    if (label.dataset.current !== 'true') {
      items.push(`<button type="button" role="menuitem" data-action="branchLabelCheckout" data-branch="${escapeHtml(label.dataset.branch || target)}">Checkout ${safe}</button>`);
      if (current) {
        items.push(`<button type="button" role="menuitem" data-action="contextMergeBranch" data-branch="${safe}"${kindAttr}>Merge ${safe} into ${now}…</button>`);
        items.push(`<button type="button" role="menuitem" data-action="contextRebaseOntoBranch" data-branch="${safe}"${kindAttr}>Rebase ${now} onto ${safe}…</button>`);
        items.push(`<button type="button" role="menuitem" data-action="branchLabelCompare" data-branch="${safe}">Compare with ${now}</button>`);
      }
      if (label.dataset.kind === 'local-branch') {
        const entry = known.get(target);
        items.push(`<button type="button" role="menuitem" data-action="contextDeleteBranch" data-branch="${safe}" data-has-remote="${entry && entry.hasRemote ? 'true' : 'false'}">Delete Branch ${safe}…</button>`);
      }
    } else {
      // The current branch compared with another: the existing comparison dialog, with it as the base.
      items.push('<button type="button" role="menuitem" data-action="branchLabelCompareDialog">Compare…</button>');
    }
    menu.setAttribute('aria-label', `Actions for ${target}`);
    menu.innerHTML = items.join('');
    placeBranchMenu(menu, x, y);
    return true;
  }

  // A label dropped on a label: only the actions that fit the pair. Nothing runs until one is chosen.
  function showBranchDropMenu(source, target, x, y) {
    const menu = document.getElementById('historyBranchMenu');
    if (!menu || !source || !target || source.name === target.name) return false;
    hideHistoryContextMenu();
    historyContextTarget = { repositoryPath: activeDashboardRepository, hash: '' };
    const s = escapeHtml(source.name);
    const t = escapeHtml(target.name);
    const sk = ` data-kind="${branchKindOf(source.kind)}"`;
    const tk = ` data-kind="${branchKindOf(target.kind)}"`;
    let item;
    if (target.current) {
      item = `<button type="button" role="menuitem" data-action="contextMergeBranch" data-branch="${s}"${sk}>Merge ${s} into ${t}…</button>`;
    } else if (source.current) {
      item = `<button type="button" role="menuitem" data-action="contextRebaseOntoBranch" data-branch="${t}"${tk}>Rebase ${s} onto ${t}…</button>`;
    } else {
      item = `<button type="button" role="menuitem" aria-disabled="true" title="Git merges and rebases the checked-out branch">Check out ${s} or ${t} first</button>`;
    }
    menu.setAttribute('aria-label', `Actions for ${source.name} and ${target.name}`);
    menu.innerHTML = item;
    placeBranchMenu(menu, x, y);
    return true;
  }

  function showHistoryContextMenu(element, x, y) {
    const commit = historyState.findCommit(element.dataset.commit);
    if (!commit) return false;
    historyContextTarget = { repositoryPath: activeDashboardRepository, hash: commit.hash };
    fillHistoryBranchItems(commit);
    const menu = document.getElementById('historyContextMenu');
    historyContextMenuPoint = { x, y };
    applyHistoryMenuOperation();
    menu.hidden = false;
    positionHistoryContextMenu();
    menu.querySelector('button:not([hidden])').focus();
    // The cached state can be stale (e.g. a rebase continued in a terminal); refresh it while the menu is open.
    postMessage('getPendingOperation', { repositoryPath: activeDashboardRepository });
    return true;
  }

  // Webviews cannot show alert(): what is missing is said in the dialog, next to its buttons.
  function showCreateBranchHint(text) {
    const hint = document.getElementById('createBranchHint');
    if (!hint) return;
    hint.textContent = text;
    hint.hidden = !text;
  }

  function restoreBranchModalControls() {
    branchFromCommitTarget = null;
    const baseInput = document.getElementById('baseBranchInput');
    baseInput.disabled = false;
    baseInput.value = '';
    baseInput.placeholder = 'Loading branches...';
    document.getElementById('baseBranch').value = '';
    document.getElementById('baseBranchHint').textContent = '';
    document.getElementById('baseBranchDropdown').style.pointerEvents = '';
    document.getElementById('branchFromCommitCheckoutRow').hidden = true;
    document.querySelectorAll('.branch-repository').forEach(cb => {
      if (cb.dataset.originalDisabled !== undefined) {
        cb.disabled = cb.dataset.originalDisabled === 'true';
      }
    });
  }

  function changeSummaryKey(selection, repositoryPath = activeDashboardRepository) {
    return JSON.stringify([repositoryPath, selection.baseSha, selection.targetSha, selectedSummaryModelId]);
  }

  function cancelPendingChangeSummary() {
    if (!activeChangeSummaryKey) return;
    const record = changeSummaries.get(activeChangeSummaryKey);
    if (record && record.pending) {
      record.pending = false;
      record.status = 'Summary cancelled.';
      postMessage('cancelChangeSummary', {});
    }
    activeChangeSummaryKey = null;
  }

  function resetChangeSummary(cancelPending = false) {
    if (cancelPending) cancelPendingChangeSummary();
    changeSummarySelection = null;
    applyReviewLock(); // nothing for Review commit until the next commit or comparison loads
    const area = document.getElementById('changeSummary');
    const result = document.getElementById('changeSummaryResult');
    const status = document.getElementById('changeSummaryStatus');
    const cancel = document.getElementById('cancelChangeSummaryButton');
    const start = document.getElementById('summarizeChangesButton');
    const actions = document.getElementById('commitHeaderActions');
    if (area) area.hidden = true;
    if (actions) actions.hidden = true;
    if (result) result.innerHTML = '';
    if (status) status.textContent = '';
    if (cancel) cancel.hidden = true;
    if (start) start.disabled = false;
  }

  // The bar under the commit header holds only the summary's status and result, so it shows only
  // while one of them has something to say; its buttons sit in the header.
  function syncChangeSummaryArea() {
    const area = document.getElementById('changeSummary');
    const status = document.getElementById('changeSummaryStatus');
    const result = document.getElementById('changeSummaryResult');
    if (area) area.hidden = !(status && status.textContent.trim()) && !(result && result.innerHTML.trim());
  }

  function restoreChangeSummary() {
    // The header's actions: Review changes (of the uncommitted changes, or of the commit or comparison
    // shown; Commit is in the toolbar), then Summarize.
    const workingActions = document.getElementById('workingTreeActions');
    if (workingActions) workingActions.hidden = !(changeSummarySelection && changeSummarySelection.local);
    const selectionActions = document.getElementById('selectionReviewActions');
    if (selectionActions) selectionActions.hidden = !changeSummarySelection || Boolean(changeSummarySelection.local);
    // Apply, Pop and Drop for a stash shown on its own (not as one side of a comparison).
    const stashActions = document.getElementById('stashActions');
    if (stashActions) stashActions.hidden = !(changeSummarySelection && changeSummarySelection.stash);
    if (!changeSummarySelection) return;
    const record = changeSummaries.get(changeSummaryKey(changeSummarySelection));
    document.getElementById('commitHeaderActions').hidden = false;
    document.getElementById('changeSummaryResult').innerHTML = '';
    document.getElementById('changeSummaryStatus').textContent = record ? record.status : '';
    document.getElementById('summarizeChangesButton').disabled = Boolean(record && record.pending);
    document.getElementById('cancelChangeSummaryButton').hidden = !record || !record.pending;
    if (record && record.summary) {
      renderChangeSummary({ requestId: record.requestId, repositoryPath: record.repositoryPath,
        summary: record.summary, model: record.model });
    }
    syncChangeSummaryArea();
  }

  function isCurrentChangeSummary(payload) {
    return payload && changeSummarySelection && payload.repositoryPath === activeDashboardRepository &&
      changeSummarySelection.targetSha === selectedDashboardCommit &&
      changeSummarySelection.baseSha === comparisonBaseHash &&
      changeSummaries.get(changeSummaryKey(changeSummarySelection))?.requestId === payload.requestId;
  }

  function finishChangeSummary() {
    document.getElementById('cancelChangeSummaryButton').hidden = true;
    document.getElementById('summarizeChangesButton').disabled = false;
  }

  function renderChangeSummary(payload) {
    if (!isCurrentChangeSummary(payload)) return;
    const data = payload.summary;
    if (!data || data.targetSha !== changeSummarySelection.targetSha ||
        data.baseSha !== (changeSummarySelection.baseSha || '4b825dc642cb6eb9a060e54bf8d69288fbee4904')) return;
    finishChangeSummary();
    document.getElementById('changeSummaryStatus').textContent = `Completed · ${payload.model}`;
    const changed = new Set(changeSummarySelection.files.map(file => file.path));
    function claim(item) {
      const refs = (item.evidence || []).map(ref => changed.has(ref)
        ? `<button class="change-summary-evidence" type="button" data-action="selectChangedFile" data-path="${escapeHtml(ref)}">${escapeHtml(ref)}</button>`
        : `<button class="change-summary-evidence" type="button" data-action="selectHistoryCommit" data-commit="${escapeHtml(ref)}">${escapeHtml(ref.slice(0, 12))}</button>`).join('');
      return `<li>${escapeHtml(item.text)}${refs ? `<div>${refs}</div>` : ''}</li>`;
    }
    function section(title, items) {
      return `<section><h4>${title}</h4>${items.length ? `<ul>${items.map(claim).join('')}</ul>` : '<p>None identified from the provided context.</p>'}</section>`;
    }
    const limitations = [...(data.limitations || []), ...(data.coverage.omitted || []),
      ...(data.coverage.truncatedCommits ? ['Commit history was truncated.'] : [])];
    document.getElementById('changeSummaryResult').innerHTML =
      `<p class="change-summary-revisions">${escapeHtml(data.repositoryPath)} · ${data.root ? 'Empty tree' : escapeHtml(data.baseSha)} → ${escapeHtml(data.targetSha)}</p>` +
      `<p>Coverage: ${data.coverage.includedFiles}/${data.coverage.totalFiles} file patches.</p>` +
      section('Summary', [data.intent, ...data.behaviorChanges]) + section('Affected areas', data.affectedAreas) +
      section('Dependency / config', data.dependencyConfigChanges) +
      section('Possible breaking changes', data.possibleBreakingChanges) + section('Risk hints', data.riskHints) +
      section('Suggested tests', data.suggestedTests) +
      `<section><h4>Coverage limitations</h4><ul>${limitations.map(item => `<li>${escapeHtml(item)}</li>`).join('') || '<li>None reported.</li>'}</ul></section>`;
    syncChangeSummaryArea();
  }

  // Save state helper
  function saveState() {
    vscode.setState({
      repositoryData,
      activeDashboardRepository,
      selectedDashboardCommit,
      commitCompareSelection,
      comparisonRepository,
      dashboardHistoryState: historyState.snapshot(),
      historyPanelHeight,
      filesPanelWidth,
      historyColumnWidths,
      collapsedSidebarSections: Array.from(collapsedSidebarSections),
      commitFileFilter: commitDialog.filter()
    });
  }

  function postMessage(type, payload) {
    vscode.postMessage({ type, payload });
  }

  function setToolbarOperationState(operation, state, message) {
    const button = document.querySelector(`[data-operation="${operation}"]`);
    if (!button) return;
    button.classList.remove('is-busy', 'is-success', 'is-error');
    if (state === 'running') {
      runningToolbarOperations.add(operation);
      button.classList.add('is-busy');
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
    } else {
      runningToolbarOperations.delete(operation);
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (state === 'success') button.classList.add('is-success');
      if (state === 'error') button.classList.add('is-error');
      window.setTimeout(function () {
        button.classList.remove('is-success', 'is-error');
      }, 900);
    }
    // Keep the button's own label in its tooltip; append only the latest failure.
    if (!button.dataset.baseTitle) button.dataset.baseTitle = button.title;
    button.title = state === 'error' && message
      ? `${button.dataset.baseTitle}: ${message}`
      : button.dataset.baseTitle;
  }

  function runToolbarOperation(operation, type) {
    if (runningToolbarOperations.has(operation)) return;
    setToolbarOperationState(operation, 'running');
    postMessage(type, { submodule: activeDashboardRepository });
  }

  function reloadActiveDashboardData() {
    requestDashboardHistory(0, false);
    postMessage('getRepositoryRefs', { repositoryPath: activeDashboardRepository });
  }

  // Action handlers
  const actions = {
    contextCherryPick: () => {
      if (!historyContextTarget) return;
      postMessage('applyHistoryCommit', { repositoryPath: historyContextTarget.repositoryPath,
        commit: historyContextTarget.hash, operation: 'cherry-pick' });
      hideHistoryContextMenu();
    },
    contextRevert: () => {
      if (!historyContextTarget) return;
      postMessage('applyHistoryCommit', { repositoryPath: historyContextTarget.repositoryPath,
        commit: historyContextTarget.hash, operation: 'revert' });
      hideHistoryContextMenu();
    },
    contextMerge: () => {
      if (!historyContextTarget) return;
      postMessage('applyHistoryCommit', { repositoryPath: historyContextTarget.repositoryPath,
        commit: historyContextTarget.hash, operation: 'merge' });
      hideHistoryContextMenu();
    },
    // Merge and rebase of a named branch: the host resolves the name again and asks, with a preview.
    contextMergeBranch: (el) => {
      if (!historyContextTarget || !el.dataset.branch) return;
      postMessage('applyHistoryCommit', { repositoryPath: historyContextTarget.repositoryPath,
        branch: el.dataset.branch, kind: el.dataset.kind, operation: 'merge' });
      hideHistoryContextMenu();
    },
    contextRebaseOntoBranch: (el) => {
      if (!historyContextTarget || !el.dataset.branch) return;
      postMessage('rewriteHistoryCommit', { repositoryPath: historyContextTarget.repositoryPath,
        ontoBranch: el.dataset.branch, ontoKind: el.dataset.kind, action: 'rebase' });
      hideHistoryContextMenu();
    },
    branchLabelCheckout: (el) => {
      hideHistoryContextMenu();
      requestBranchCheckout(el.dataset.branch);
    },
    branchLabelCompareDialog: () => {
      hideHistoryContextMenu();
      actions.openBranchCompareModal();
    },
    branchLabelCompare: (el) => {
      const current = currentBranchName();
      const other = el.dataset.branch;
      hideHistoryContextMenu();
      if (!current || !other) return;
      const [base, target] = [current, other];
      commitCompareSelection = [];
      comparisonRepository = activeDashboardRepository;
      loadComparison(base, target, 'branches', { base, target });
    },
    contextReset: () => {
      if (!historyContextTarget) return;
      postMessage('rewriteHistoryCommit', { repositoryPath: historyContextTarget.repositoryPath,
        commit: historyContextTarget.hash, action: 'reset' });
      hideHistoryContextMenu();
    },
    contextDrop: () => {
      if (!historyContextTarget) return;
      postMessage('rewriteHistoryCommit', { repositoryPath: historyContextTarget.repositoryPath,
        commit: historyContextTarget.hash, action: 'drop' });
      hideHistoryContextMenu();
    },
    contextContinueRebase: () => {
      if (!historyContextTarget) return;
      postMessage('resolveHistoryRebase', { repositoryPath: historyContextTarget.repositoryPath, command: 'continue' });
      hideHistoryContextMenu();
    },
    contextAbortRebase: () => {
      if (!historyContextTarget) return;
      postMessage('resolveHistoryRebase', { repositoryPath: historyContextTarget.repositoryPath, command: 'abort' });
      hideHistoryContextMenu();
    },
    contextAddTag: () => {
      if (!historyContextTarget) return;
      postMessage('createTagFromCommit', { repositoryPath: historyContextTarget.repositoryPath,
        commit: historyContextTarget.hash });
      hideHistoryContextMenu();
    },
    contextDeleteBranch: (el) => {
      if (!historyContextTarget || !el.dataset.branch) return;
      // The extension asks whether to delete the local branch only or origin's as well.
      postMessage('deleteBranch', { submodule: historyContextTarget.repositoryPath, branch: el.dataset.branch,
        hasRemote: el.dataset.hasRemote === 'true' });
      hideHistoryContextMenu();
    },
    contextCopyHash: () => {
      if (!historyContextTarget) return;
      postMessage('copyHistoryCommit', { repositoryPath: historyContextTarget.repositoryPath,
        commit: historyContextTarget.hash, field: 'hash' });
      hideHistoryContextMenu();
    },
    contextCopySubject: () => {
      if (!historyContextTarget) return;
      postMessage('copyHistoryCommit', { repositoryPath: historyContextTarget.repositoryPath,
        commit: historyContextTarget.hash, field: 'subject' });
      hideHistoryContextMenu();
    },
    contextCheckoutCommit: () => {
      if (!historyContextTarget) return;
      postMessage('checkoutCommit', { submodule: historyContextTarget.repositoryPath,
        commit: historyContextTarget.hash, fromHistory: true });
      hideHistoryContextMenu();
    },
    contextCreateBranch: () => {
      if (!historyContextTarget) return;
      branchFromCommitTarget = { ...historyContextTarget };
      hideHistoryContextMenu();
      actions.openCreateBranchModal(true);
    },
    // The model list loads when the Model menu is first opened (no separate button).
    loadSummaryModels: () => {
      if (summaryModelsState === 'loading') return;
      summaryModelsState = 'loading';
      renderSummaryModelMenu();
      postMessage('loadSummaryModels', {});
    },
    toggleSummaryModelMenu: () => {
      const menu = document.getElementById('summaryModelMenu');
      if (!menu) return;
      if (menu.hidden) showSummaryModelMenu(); else hideSummaryModelMenu(true);
    },
    // The choice is remembered for every workspace; Default is saved as no model.
    chooseSummaryModel: (el) => {
      const id = el.dataset.modelId || '';
      hideSummaryModelMenu(true);
      const model = summaryModels.find(candidate => candidate.id === id);
      selectedModelRestored = true; // a later settings reply must not undo this choice
      // Choosing Default after a fallback still forgets the saved model, though Default is already in use.
      if (id !== savedSummaryModelId) {
        savedSummaryModelId = id;
        postMessage('setSelectedModel', { model: model ? { id: model.id, name: model.name } : null });
      }
      if (id === selectedSummaryModelId) return;
      cancelPendingChangeSummary();
      selectedSummaryModelId = id;
      selectedSummaryModelName = model ? model.name : '';
      renderSummaryModelMenu();
      restoreChangeSummary();
      publishReviewContext(); // the review tab's Fix uses the same model
    },
    // Pinning keeps the menu open, so several models can be pinned in a row.
    toggleSummaryModelPin: (el) => {
      const id = el.dataset.modelId;
      if (!id) return;
      pinnedModelIds = pinnedModelIds.includes(id) ? pinnedModelIds.filter(pinned => pinned !== id) : pinnedModelIds.concat(id);
      renderSummaryModelMenu();
      postMessage('setPinnedModels', { ids: pinnedModelIds });
    },
    // One list request at a time: replies carry no request id, so an older one could land last.
    reloadSummaryModels: () => {
      if (summaryModelsState === 'loading') return;
      summaryModelsState = 'idle';
      actions.loadSummaryModels();
    },
    summarizeChanges: () => {
      if (!changeSummarySelection) return;
      const key = changeSummaryKey(changeSummarySelection);
      if (changeSummaries.get(key)?.pending) return;
      cancelPendingChangeSummary();
      const requestId = ++changeSummaryRequestId;
      changeSummaries.set(key, { requestId, repositoryPath: activeDashboardRepository,
        pending: true, status: 'Collecting context…', summary: null, model: null });
      activeChangeSummaryKey = key;
      document.getElementById('changeSummaryResult').innerHTML = '';
      restoreChangeSummary();
      // Local changes: the extension summarizes HEAD → a snapshot of the working tree it takes now.
      postMessage('summarizeChanges', { repositoryPath: activeDashboardRepository,
        baseSha: changeSummarySelection.baseSha, targetSha: changeSummarySelection.targetSha,
        local: changeSummarySelection.local === true || undefined, requestId, modelId: selectedSummaryModelId });
    },
    stashAction: (el) => {
      if (!changeSummarySelection || !changeSummarySelection.stash) return;
      postMessage('stashAction', { repositoryPath: activeDashboardRepository,
        stash: changeSummarySelection.targetSha, operation: el.dataset.operation });
    },
    contextReviewFile: () => {
      const target = changesContextTarget;
      hideHistoryContextMenu();
      if (!target || !target.path || target.repositoryPath !== activeDashboardRepository) return;
      if (target.local) startReview({ kind: 'local', scope: 'changes', paths: [target.path] });
      else actions.reviewSelection(undefined, undefined, [target.path]);
    },
    // Undo in plain language: the extension asks what to undo, then shows what it would run.
    naturalUndo: () => {
      if (activeDashboardRepository) postMessage('naturalUndo', { repositoryPath: activeDashboardRepository });
    },
    contextSuggestResolution: () => {
      const target = changesContextTarget;
      hideHistoryContextMenu();
      if (!target || !target.path) return;
      postMessage('suggestConflictResolution', { repositoryPath: target.repositoryPath, path: target.path });
    },
    contextDiscardFile: () => {
      const target = changesContextTarget;
      hideHistoryContextMenu();
      if (!target || !target.paths || !target.paths.length) return;
      postMessage('discardChanges', { repositoryPath: target.repositoryPath, paths: target.paths });
    },
    contextOpenInEditor: () => {
      const target = changesContextTarget;
      hideHistoryContextMenu();
      if (target && target.path && target.repositoryPath === activeDashboardRepository) openInEditor(target.path);
    },
    // The diff panel's Open ↗: the file shown, in VS Code's diff editor.
    openDiffInEditor: () => { if (selectedDashboardFile) openInEditor(selectedDashboardFile); },

    // A Side Bar Changes row: shows its diff in the dashboard (double-click: in an editor tab);
    // Ctrl/Cmd or Shift picks it instead. The dashboard has no list of its own for these files.
    openWorkingChange: (el, event) => {
      const filePath = el.dataset.path;
      if (!filePath) return;
      if (event && (event.ctrlKey || event.metaKey || event.shiftKey)) { toggleWorkingSelection(filePath, event); return; }
      showWorkingFile(filePath);
      postMessage('revealDashboard', {});
    },
    toggleWorkingSelection: (el, event) => { if (el.dataset.path) toggleWorkingSelection(el.dataset.path, event); },
    toggleAllWorkingSelection: () => {
      workingState.selectAllOrClear(activeDashboardRepository);
      syncWorkingSelection();
    },
    clearWorkingSelection: () => {
      workingState.clearSelection();
      syncWorkingSelection();
    },
    discardWorkingSelection: () => {
      const paths = selectedWorkingPaths();
      if (paths.length) postMessage('discardChanges', { repositoryPath: activeDashboardRepository, paths });
    },
    stashWorkingSelection: () => {
      const paths = selectedWorkingPaths();
      if (paths.length) postMessage('stashChanges', { repositoryPath: activeDashboardRepository, paths });
    },
    // A row's own ↶: that file only, whatever else is selected.
    discardWorkingChange: (el) => {
      if (el.dataset.path) postMessage('discardChanges', { repositoryPath: activeDashboardRepository, paths: [el.dataset.path] });
    },
    toggleSidebarSection: (el) => {
      const section = el.dataset.section;
      if (!section) return;
      if (collapsedSidebarSections.has(section)) collapsedSidebarSections.delete(section); else collapsedSidebarSections.add(section);
      applySidebarSections();
      saveState();
    },
    setCommitFilter: (el) => {
      if (!commitDialog.setFilter(el.dataset.filter)) return;
      saveState();
      applyCommitFilter();
    },
    contextDiscardAll: () => {
      const target = changesContextTarget;
      hideHistoryContextMenu();
      if (!target) return;
      postMessage('discardChanges', { repositoryPath: target.repositoryPath, all: true });
    },
    cancelChangeSummary: () => {
      cancelPendingChangeSummary();
      restoreChangeSummary();
    },
    refresh: () => runToolbarOperation('refresh', 'refresh'),

    pullActiveRepository: () => runToolbarOperation('pull', 'pullChanges'),
    pushActiveRepository: () => runToolbarOperation('push', 'pushChanges'),
    fetchActiveRepository: () => runToolbarOperation('fetch', 'fetchUpdates'),

    loadMoreHistory: () => {
      if (historyState.canLoadMore()) requestDashboardHistory(historyState.currentNextOffset(), true);
    },

    selectWorkingTree: () => {
      commitChosen = false;
      selectWorkingTree();
    },
    workingDiffMode: (el) => requestWorkingDiff(el.dataset.mode),

    selectHistoryCommit: (el, event) => {
      const commitHash = el.dataset.commit;
      // Rows of a history being replaced may belong to the previous repository.
      if (!commitHash || (el.closest && el.closest('.history-stale'))) return;
      commitChosen = true;
      // Ctrl/Cmd-click or Shift-click picks the row for a comparison, like the graph node (as Git Graph does).
      if (event && (event.ctrlKey || event.metaKey || event.shiftKey)) {
        toggleCommitCompareNode(commitHash);
        return;
      }
      clearCommitComparison(false);
      loadParentCommitDetail(commitHash);
    },

    showAllContainingBranches: el => {
      const hash = el.dataset.commit;
      if (!hash) return;
      containingExpanded.add(containingKey(hash));
      refreshContainingLine(hash);
    },

    selectChangedFile: (el, event) => {
      const filePath = el.dataset.path;
      if (!filePath || !selectedDashboardCommit) return;
      selectedDashboardFile = filePath;
      document.querySelectorAll('.changed-file-item').forEach(item => {
        item.classList.toggle('active', item.dataset.path === filePath);
      });
      syncWorkingLayout();
      markShownWorkingFile();
      const fileName = document.getElementById('diffFileName');
      const diff = document.getElementById('dashboardDiff');
      if (fileName) fileName.textContent = filePath;
      const openButton = document.getElementById('openDiffInEditorButton');
      if (openButton) openButton.hidden = !canOpenInEditor();
      const workingModes = document.getElementById('workingDiffModes');
      if (selectedDashboardCommit === WORKING_TREE) {
        // A live update re-renders the list: keep the diff on screen until the new one arrives.
        if (diff && diff.dataset.workingPath !== filePath) diff.innerHTML = '<span class="diff-placeholder">Loading patch…</span>';
        requestWorkingDiff(workingDiffMode);
        return;
      }
      if (workingModes) workingModes.hidden = true;
      if (diff) delete diff.dataset.workingPath;
      if (diff) diff.innerHTML = '<span class="diff-placeholder">Loading patch…</span>';
      postMessage('getFileDiff', {
        repositoryPath: activeDashboardRepository,
        commitHash: selectedDashboardCommit,
        baseRevision: comparisonBaseHash || undefined,
        path: filePath
      });
    },

    toggleReferenceSection: (el) => {
      const section = el.dataset.section;
      if (!section) return;
      const panel = document.querySelector(`[data-reference-panel="${section}"]`);
      if (!panel) return;
      const willOpen = panel.hidden;
      document.querySelectorAll('[data-reference-panel]').forEach(item => { item.hidden = true; });
      document.querySelectorAll('.reference-summary-row').forEach(item => item.classList.remove('expanded'));
      panel.hidden = !willOpen;
      el.classList.toggle('expanded', willOpen);
    },

    selectReference: (el) => {
      const revision = el.dataset.revision;
      if (!revision) return;
      setHistoryRevision(revision);
      captureDashboardFilters();
      saveState();
      requestDashboardHistory(0, false);
    },

    toggleBranchFolder: (el) => {
      const folder = el.dataset.folder;
      if (!folder) return;
      const key = `${activeDashboardRepository}\u0000${folder}`;
      if (collapsedBranchFolders.has(key)) collapsedBranchFolders.delete(key); else collapsedBranchFolders.add(key);
      if (repositoryRefs) renderRepositoryRefs(Object.assign({ repositoryPath: activeDashboardRepository }, repositoryRefs));
    },

    selectDashboardBranch: (el) => {
      requestBranchCheckout(el.dataset.branch);
    },

    selectDashboardRepository: (el) => {
      const repositoryPath = el.dataset.path;
      if (!repositoryPath || repositoryPath === activeDashboardRepository) return;
      activateDashboardRepository(repositoryPath);
      renderRepositorySwitcher();
    },

    // The extension host asks for confirmation before moving HEAD.
    syncRepositoryToRecorded: (el) => {
      if (el.dataset.path) postMessage('syncRepositoryToRecorded', { repositoryPath: el.dataset.path });
    },

    replaceLocalBranchFromRemote: (el) => {
      requestBranchCheckout(el.dataset.branch, true);
    },

    deleteDashboardBranch: (el) => {
      const branch = el.dataset.branch;
      if (!branch || !activeDashboardRepository) return;
      // The extension asks whether to delete the local branch only or origin's as well.
      postMessage('deleteBranch', {
        submodule: activeDashboardRepository,
        branch,
        hasRemote: el.dataset.hasRemote === 'true'
      });
    },

    openBranchCompareModal: () => {
      const modal = document.getElementById('branchCompareModal');
      const base = document.getElementById('compareBaseBranch');
      const target = document.getElementById('compareTargetBranch');
      populateBranchCompareSelects(base, target);
      if (modal) modal.classList.add('active');
    },

    compareBranches: () => {
      const base = document.getElementById('compareBaseBranch');
      const target = document.getElementById('compareTargetBranch');
      const hint = document.getElementById('branchCompareHint');
      if (!base || !target || !base.value || !target.value || base.value === target.value) {
        // Webviews cannot show alert(): say it in the dialog.
        if (hint) { hint.hidden = false; hint.textContent = 'Select two different branches or tags to compare.'; }
        return;
      }
      if (hint) hint.hidden = true;
      const modal = document.getElementById('branchCompareModal');
      if (modal) modal.classList.remove('active');
      commitCompareSelection = [];
      comparisonRepository = activeDashboardRepository;
      // The picked names label the comparison and any review of it (not the resolved hashes).
      const label = select => (select.selectedOptions[0] && select.selectedOptions[0].dataset.label) || select.value;
      loadComparison(base.value, target.value, 'branches', { base: label(base), target: label(target) });
    },

    clearCommitComparison: () => clearCommitComparison(true),

    toggleCommitCompareNode: (el) => toggleCommitCompareNode(el.dataset.commit),

    previewWorkingTreeFile: (el) => {
      selectWorkingTreePreview(el.dataset.path);
    },

    // The dialog opened with a Side Bar selection: list every changed file instead.
    showAllCommitFiles: () => {
      commitDialog.showAll();
      postMessage('getWorkingTreeChanges', { repositoryPath: document.getElementById('commitChangesRepositoryPath').value });
    },

    previewWorkingTreeMode: (el) => {
      requestWorkingTreePreview(el.dataset.mode);
    },

    openCommitChangesModal: () => {
      const repository = getRepository(activeDashboardRepository);
      const modal = document.getElementById('commitChangesModal');
      const repositoryLabel = document.getElementById('commitChangesRepository');
      const repositoryPath = document.getElementById('commitChangesRepositoryPath');
      const changesList = document.getElementById('commitChangesList');
      const message = document.getElementById('commitMessage');
      const result = document.getElementById('commitChangesResult');
      const selectAll = document.getElementById('commitSelectAll');
      const commitButton = document.getElementById('commitSelectedFilesButton');

      if (repositoryLabel) repositoryLabel.textContent = repository ? repository.name : activeDashboardRepository;
      if (repositoryPath) repositoryPath.value = activeDashboardRepository;
      if (changesList) changesList.innerHTML = '<div class="dashboard-loading">Loading changed files…</div>';
      const { clearDraft } = commitDialog.open(activeDashboardRepository, selectedWorkingPaths(), Date.now());
      applyCommitFilter(); // the filter kept from last time, its counts until the files load
      const previewPath = document.getElementById('commitPreviewPath');
      const previewModes = document.getElementById('commitPreviewModes');
      const previewDiff = document.getElementById('commitPreviewDiff');
      const truncated = document.getElementById('commitPreviewTruncated');
      if (previewPath) previewPath.textContent = 'Select a file to preview its changes';
      if (previewModes) previewModes.hidden = true;
      if (previewDiff) previewDiff.innerHTML = '<span class="diff-placeholder">Select a file to preview its changes.</span>';
      if (truncated) truncated.textContent = '';
      // A kept draft keeps whether Copilot wrote it; a cleared one is no longer Copilot's.
      if (message && clearDraft) message.value = '';
      if (result) result.textContent = '';
      if (selectAll) selectAll.checked = true;
      if (commitButton) commitButton.disabled = false;
      document.querySelectorAll('input[name="commitPartial"]').forEach(radio => { radio.checked = false; });
      if (commitDialog.messageRequest()) postMessage('cancelCommitMessage', {});
      endCommitMessageRequest('');
      updatePartialChoice();
      if (modal) modal.classList.add('active');

      postMessage('getWorkingTreeChanges', { repositoryPath: activeDashboardRepository });
    },

    // Copilot writes the message for the selected files; a second click while it writes cancels.
    generateCommitMessage: () => {
      if (commitDialog.messageRequest()) {
        postMessage('cancelCommitMessage', {});
        endCommitMessageRequest('Cancelled.');
        return;
      }
      const repositoryPath = document.getElementById('commitChangesRepositoryPath').value;
      const files = commitCheckedFiles();
      if (!files.length) {
        setCommitMessageStatus('Select the files to commit first: the message describes them.');
        return;
      }
      const partialChoice = document.querySelector('input[name="commitPartial"]:checked');
      // The message describes what will be committed: for a partly staged file that depends on the choice.
      if (selectedPartlyStaged().length && !partialChoice) {
        setCommitMessageStatus('Choose how to commit the partly staged files first: the message describes that.');
        return;
      }
      const requestId = commitDialog.startMessage(partialChoice ? partialChoice.value : null);
      const button = document.getElementById('commitMessageGenerate');
      if (button) button.textContent = 'Cancel';
      setCommitMessageStatus('Reading the selected changes…');
      postMessage('generateCommitMessage', { requestId, repositoryPath, files,
        partial: partialChoice ? partialChoice.value : undefined, modelId: selectedSummaryModelId || undefined });
    },
    undoCommitMessage: () => {
      const draft = document.getElementById('commitMessage');
      const previous = commitDialog.undoMessage(); // your own message again
      if (draft && previous !== null) draft.value = previous;
      setCommitMessageStatus('Your earlier message is back.');
    },

    commitSelectedChanges: () => {
      const repositoryPath = document.getElementById('commitChangesRepositoryPath').value;
      const message = document.getElementById('commitMessage').value.trim();
      const files = commitCheckedFiles();
      const result = document.getElementById('commitChangesResult');
      const commitButton = document.getElementById('commitSelectedFilesButton');

      if (files.length === 0) {
        if (result) result.textContent = 'Select at least one changed file.';
        return;
      }
      if (!message) {
        if (result) result.textContent = 'Enter a commit message.';
        return;
      }
      const partialChoice = document.querySelector('input[name="commitPartial"]:checked');
      if (selectedPartlyStaged().length && !partialChoice) {
        if (result) result.textContent = 'Choose how to commit the partly staged files.';
        return;
      }
      const push = Boolean((document.getElementById('commitPushAfter') || {}).checked);

      if (result) result.textContent = push ? 'Creating commit, then pushing…' : 'Creating commit…';
      if (commitButton) commitButton.disabled = true;
      const metrics = commitDialog.metrics(message, Date.now());
      postMessage('commitFiles', { repositoryPath, files, message, push, metrics,
        partial: selectedPartlyStaged().length ? partialChoice.value : undefined });
    },

    openCreateBranchModal: (fromHistory = false) => {
      const fromCommit = fromHistory === true && branchFromCommitTarget;
      restoreBranchModalControls();
      if (fromCommit) branchFromCommitTarget = fromCommit;
      // Reset form fields
      document.getElementById('ticketId').value = '';
      document.getElementById('taskTitle').value = '';
      document.getElementById('productName').value = '';
      document.getElementById('releaseVersion').value = '';
      document.getElementById('devBranchName').value = '';
      document.getElementById('baseBranch').value = '';
      const baseBranchInput = document.getElementById('baseBranchInput');
      if (baseBranchInput) {
        baseBranchInput.value = '';
        baseBranchInput.placeholder = 'Loading branches...';
        baseBranchInput.disabled = Boolean(fromCommit);
      }
      document.getElementById('baseBranchDropdown').style.pointerEvents = fromCommit ? 'none' : '';
      document.getElementById('branchFromCommitCheckoutRow').hidden = !fromCommit;
      document.getElementById('branchFromCommitCheckout').checked = true;
      document.querySelectorAll('.branch-repository').forEach(cb => {
        if (cb.dataset.originalDisabled === undefined) cb.dataset.originalDisabled = cb.disabled ? 'true' : 'false';
        cb.disabled = fromCommit ? cb.value !== fromCommit.repositoryPath : cb.dataset.originalDisabled === 'true';
        cb.checked = fromCommit ? cb.value === fromCommit.repositoryPath : !cb.disabled;
      });
      const baseBranchList = document.getElementById('baseBranchList');
      if (baseBranchList) {
        baseBranchList.innerHTML = '';
      }
      const baseBranchDropdown = document.getElementById('baseBranchDropdown');
      if (baseBranchDropdown) {
        baseBranchDropdown.classList.remove('open');
      }
      // Request branches from the first available repository.
      if (fromCommit) {
        document.getElementById('baseBranch').value = fromCommit.hash;
        baseBranchInput.value = `Commit ${fromCommit.hash.slice(0, 12)}`;
        baseBranchInput.placeholder = '';
        updatePrefixOptions();
        document.getElementById('baseBranchHint').textContent = 'Branch starts at the selected commit.';
      } else {
        postMessage('getBaseBranchesForCreate', {});
      }
      showCreateBranchHint('');
      document.getElementById('createBranchModal').classList.add('active');
      // Retry if branches haven't loaded after 2s
      if (!fromCommit) retryLoadBaseBranches(3);
    },

    closeModal: (el) => {
      const modalId = el.dataset.modal;
      document.getElementById(modalId).classList.remove('active');
      if (modalId === 'createBranchModal') restoreBranchModalControls();
      // Closing the commit dialog stops a message still being written (the draft itself is kept).
      if (modalId === 'commitChangesModal' && commitDialog.messageRequest()) {
        postMessage('cancelCommitMessage', {});
        endCommitMessageRequest('');
      }
    },

    createBranch: () => {
      showCreateBranchHint('');
      const branchName = document.getElementById('branchName').value.trim();
      const baseBranch = document.getElementById('baseBranch').value.trim() || 'main';

      // Validate branch name
      if (!branchName ||
          branchName.includes('your-branch-name') ||
          branchName.endsWith('-') ||
          branchName.endsWith('_') ||
          branchName.includes('x.x.x')) {
        showCreateBranchHint('Fill in every field, so the branch name is complete.');
        return;
      }

      if (branchFromCommitTarget) {
        postMessage('createBranchFromCommit', { repositoryPath: branchFromCommitTarget.repositoryPath,
          commit: branchFromCommitTarget.hash, branchName,
          checkout: document.getElementById('branchFromCommitCheckout').checked });
        document.getElementById('createBranchModal').classList.remove('active');
        restoreBranchModalControls();
        return;
      }

      const checkboxes = document.querySelectorAll('.branch-repository:checked');
      const repositories = Array.from(checkboxes).map(cb => cb.value);
      if (repositories.length === 0) {
        showCreateBranchHint('Select at least one repository.');
        return;
      }

      // Store pending info for review
      pendingBranchInfo = { repositories, branchName, baseBranch };
      postMessage('createBranchWithReview', { submodules: repositories, branchName, baseBranch });
      document.getElementById('createBranchModal').classList.remove('active');
    },

    confirmAndPush: () => {
      if (!pendingBranchInfo) return;
      const shouldPush = document.getElementById('pushAfterCreate').checked;
      if (shouldPush) {
        postMessage('pushCreatedBranches', {
          submodules: pendingBranchInfo.repositories,
          branchName: pendingBranchInfo.branchName
        });
      }
      pendingBranchInfo = null;
      document.getElementById('reviewBranchModal').classList.remove('active');
    },

    // Reviews start at once: "changes" reviews the diff Base → Target, "branch" every file at Target.
    // The current branch: what it adds since the default branch ('changes'), or every file at its tip.
    reviewRelease: (el) => {
      hideReviewBranchMenu(false);
      startReview({ kind: 'release', scope: el.dataset.scope === 'changes' ? 'changes' : 'branch' });
    },
    toggleDashboardMoreMenu: () => {
      const menu = document.getElementById('dashboardMoreMenu');
      if (!menu) return;
      if (menu.hidden) showDashboardMoreMenu(); else hideDashboardMoreMenu(true);
    },
    // The menu stays open, so several choices can be made in a row.
    toggleIncludeRemotes: () => {
      const box = document.getElementById('dashboardIncludeRemotes');
      if (!box) return;
      const item = document.getElementById('includeRemotesItem');
      if (item && item.getAttribute('aria-disabled') === 'true') return;
      box.checked = !box.checked;
      syncIncludeRemotesItem();
      box.dispatchEvent(new Event('change'));
    },
    // First parent only: the history follows the current line, each merge one commit.
    toggleFirstParent: () => {
      const box = document.getElementById('dashboardFirstParent');
      if (!box) return;
      box.checked = !box.checked;
      syncIncludeRemotesItem();
      box.dispatchEvent(new Event('change'));
    },
    // The host asks which folder (a Quick Pick); the Side Bar's copy of this button works the same.
    pickWorkspaceFolder: (el) => {
      if (el.getAttribute('aria-disabled') === 'true') return;
      postMessage('pickWorkspaceFolder', { current: el.dataset.folder || '' });
    },
    toggleCopilotSettingsMenu: () => {
      const menu = document.getElementById('copilotSettingsMenu');
      if (!menu) return;
      if (menu.hidden) showCopilotSettingsMenu(); else hideCopilotSettingsMenu(true);
    },
    // The choice is shown at once; the extension saves it and reports the setting back.
    setAskBeforeSending: (el) => {
      renderCopilotSettings({ askBeforeSending: el.dataset.value });
      hideCopilotSettingsMenu(true);
      postMessage('setCopilotSettings', { askBeforeSending: el.dataset.value });
    },
    openExtensionSettings: () => {
      hideCopilotSettingsMenu(false);
      postMessage('openExtensionSettings', {});
    },
    toggleReviewBranchMenu: () => {
      const menu = document.getElementById('reviewBranchMenu');
      if (!menu || reviewLocked()) return;
      if (menu.hidden) showReviewBranchMenu(); else hideReviewBranchMenu(true);
    },
    // Local changes: HEAD → a snapshot of the working tree the extension takes when the review starts.
    // Whether there is anything to review is decided when the snapshot is taken, not from the last refresh.
    reviewLocal: () => startReview({ kind: 'local', scope: 'changes' }),
    // Review the changes the detail pane shows: the selected commit against its parent, or the
    // loaded comparison from Base to Target. Every file at the branch tip is reviewed from All files in the Review branch menu.
    reviewSelection: (el, event, paths) => {
      if (!changeSummarySelection || changeSummarySelection.local) return;
      const { baseSha, targetSha } = changeSummarySelection;
      const labels = comparisonLabels || {};
      startReview({ scope: 'changes', base: comparisonSource ? baseSha || undefined : undefined, target: targetSha,
        baseLabel: labels.base, targetLabel: labels.target, paths });
    },


    contextReviewCommit: () => {
      if (!historyContextTarget) return;
      hideHistoryContextMenu();
      // No base: the extension reviews the commit against its parent.
      startReview({ scope: 'changes', target: historyContextTarget.hash });
    },

    contextReviewSnapshot: () => {
      if (!historyContextTarget) return;
      hideHistoryContextMenu();
      startReview({ scope: 'branch', target: historyContextTarget.hash });
    },

    // The Repository Review tab: opened beside the dashboard, where reviews run and are read.
    openReviewTab: () => postMessage('openReviewTab', {}),

    syncAll: () => postMessage('syncVersions', { submodules: [] })
  };

  function setCommitMessageStatus(html, isHtml) {
    const status = document.getElementById('commitMessageStatus');
    if (!status) return;
    if (isHtml) status.innerHTML = html; else status.textContent = html;
  }

  function endCommitMessageRequest(message) {
    commitDialog.endMessage();
    const button = document.getElementById('commitMessageGenerate');
    if (button) button.textContent = 'Write with Copilot';
    if (message !== undefined) setCommitMessageStatus(message);
  }

  // What a commit (and Write with Copilot) takes: the ticked files the filter shows. A ticked file
  // the filter hides is not committed, and the count says so.
  function commitCheckedFiles() {
    return Array.from(document.querySelectorAll('.commit-change-checkbox:checked'))
      .filter(checkbox => !checkbox.closest('.commit-change-row').hidden)
      .map(checkbox => checkbox.dataset.path)
      .filter(Boolean);
  }

  function updateCommitSelectionCount() {
    const selected = commitCheckedFiles().length;
    const hidden = document.querySelectorAll('.commit-change-row[hidden] .commit-change-checkbox:checked').length;
    const count = document.getElementById('commitSelectionCount');
    if (count) {
      count.textContent = `${selected} selected` + (hidden ? ` · ${hidden} hidden, not committed` : '');
      count.title = hidden ? 'Ticked files the filter hides are left out of the commit; show All to include them' : '';
    }
    updatePartialChoice();
  }

  // All, Tracked or Untracked: rows the filter leaves out are hidden, and Select all ticks the rest.
  function applyCommitFilter() {
    const counts = commitDialog.counts();
    const filter = commitDialog.filter();
    document.querySelectorAll('#commitFilter [data-filter]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
      const count = button.querySelector('span');
      if (count) count.textContent = String(counts[button.dataset.filter]);
    });
    let shown = 0;
    document.querySelectorAll('#commitChangesList .commit-change-row').forEach(row => {
      row.hidden = !window.RepositoryDashboardCommitDialog.fileShown(filter, row.dataset.untracked === 'true');
      if (!row.hidden) shown++;
    });
    const empty = document.getElementById('commitFilterEmpty');
    if (empty) {
      empty.hidden = shown > 0 || !commitDialog.changes().length;
      empty.textContent = filter === 'untracked' ? 'No untracked files.' : 'No tracked files.';
    }
    syncCommitSelectAll();
    updateCommitSelectionCount();
    // The preview follows the filter: a hidden file gives way to the first one shown.
    const previewed = commitDialog.previewedChange();
    if (previewed && !commitDialog.shown(previewed)) {
      const first = commitDialog.firstShownFile();
      if (first) selectWorkingTreePreview(first.path);
    }
  }

  function syncCommitSelectAll() {
    const selectAll = document.getElementById('commitSelectAll');
    const selectable = Array.from(document.querySelectorAll('#commitChangesList .commit-change-row:not([hidden]) .commit-change-checkbox:not(:disabled)'));
    if (selectAll) selectAll.checked = selectable.length > 0 && selectable.every(checkbox => checkbox.checked);
  }

  // Renders a unified patch with old/new file line numbers. Git's file headers
  // (diff/index/---/+++) are dropped because the panel title already names the file.
  function renderPatchLines(patch) {
    const lines = String(patch || '').replace(/\n$/, '').split('\n');
    let oldLine = 0;
    let newLine = 0;
    let inHunk = false;
    const row = (className, oldNumber, newNumber, text) => `<span class="diff-line ${className}"><i class="diff-ln">${oldNumber}</i><i class="diff-ln">${newNumber}</i><span class="diff-text">${escapeHtml(text) || ' '}</span></span>`;
    return lines.map(line => {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunk) {
        oldLine = Number(hunk[1]);
        newLine = Number(hunk[2]);
        inHunk = true;
        return row('diff-hunk', '', '', line);
      }
      if (!inHunk || line.startsWith('diff --git ')) {
        inHunk = false;
        if (/^(diff --git |index |--- |\+\+\+ )/.test(line)) return '';
        return row('diff-meta', '', '', line);
      }
      if (line.startsWith('+')) return row('diff-addition', '', newLine++, line);
      if (line.startsWith('-')) return row('diff-deletion', oldLine++, '', line);
      if (line.startsWith('\\')) return row('diff-meta', '', '', line);
      return row('diff-context', oldLine++, newLine++, line);
    }).join('');
  }

  function selectWorkingTreePreview(filePath) {
    const change = commitDialog.previewFile(filePath);
    if (!change) return;
    document.querySelectorAll('.commit-change-preview-button').forEach(button => {
      button.classList.toggle('active', button.dataset.path === filePath);
    });
    const heading = document.getElementById('commitPreviewPath');
    const modes = document.getElementById('commitPreviewModes');
    if (heading) heading.textContent = filePath;
    if (modes) {
      modes.hidden = false;
      // Both stay visible: an empty side is disabled and says why, rather than disappearing.
      modes.querySelectorAll('button').forEach(button => {
        const empty = button.dataset.mode === 'staged' ? !change.staged : !change.unstaged && !change.untracked;
        button.disabled = empty;
        button.title = empty
          ? (button.dataset.mode === 'staged' ? 'Nothing of this file is staged' : 'No changes beyond what is staged')
          : (button.dataset.mode === 'staged' ? 'Show the changes already staged (the index)' : 'Show the changes not staged yet (the working tree)');
      });
    }
    requestWorkingTreePreview(change.unstaged || change.untracked ? 'unstaged' : 'staged');
  }

  function requestWorkingTreePreview(mode) {
    const next = commitDialog.nextPreview(mode);
    if (!next) return;
    const modes = document.getElementById('commitPreviewModes');
    if (modes) modes.querySelectorAll('button').forEach(button => {
      button.classList.toggle('active', button.dataset.mode === mode);
      button.setAttribute('aria-pressed', button.dataset.mode === mode ? 'true' : 'false');
    });
    const diff = document.getElementById('commitPreviewDiff');
    const truncated = document.getElementById('commitPreviewTruncated');
    if (diff) diff.innerHTML = '<span class="diff-placeholder">Loading diff…</span>';
    if (truncated) truncated.textContent = '';
    postMessage('getWorkingTreePreview', {
      repositoryPath: document.getElementById('commitChangesRepositoryPath').value,
      path: commitDialog.previewedFile(),
      mode,
      requestId: next.requestId
    });
  }

  function isCurrentWorkingTreePreview(payload) {
    const modal = document.getElementById('commitChangesModal');
    const repositoryPath = document.getElementById('commitChangesRepositoryPath');
    return commitDialog.isCurrentPreview(payload, {
      open: Boolean(modal && modal.classList.contains('active')),
      repositoryPath: repositoryPath ? repositoryPath.value : null
    });
  }

  function renderWorkingTreeChanges(payload) {
    const repositoryPath = document.getElementById('commitChangesRepositoryPath');
    if (!repositoryPath || repositoryPath.value !== payload.repositoryPath) return;

    // Files the user unticked stay unticked when the list is drawn again (Show all files, a refresh).
    const unticked = new Set(Array.from(document.querySelectorAll('#commitChangesList .commit-change-checkbox:not(:checked)')).map(box => box.dataset.path));
    const all = Array.isArray(payload.changes) ? payload.changes : [];
    // Picked files that are no longer changed leave the scope; with none left, every file shows.
    const { changes, scopeNote } = commitDialog.setChanges(all);
    const note = document.getElementById('commitScopeNote');
    if (note) {
      const rest = scopeNote.rest;
      note.hidden = !scopeNote.scoped;
      note.innerHTML = scopeNote.scoped
        ? `<span>${changes.length} file${changes.length === 1 ? '' : 's'} selected in Changes${rest ? ` · ${rest} other${rest === 1 ? '' : 's'} not listed` : ''}</span>` +
          (rest ? '<button type="button" class="link-button" data-action="showAllCommitFiles" title="List every changed file in this dialog">Show all files</button>' : '')
        : '';
    }
    const pushAfter = document.getElementById('commitPushAfter');
    if (pushAfter) pushAfter.checked = Boolean(payload.pushAfterCommit);
    const list = document.getElementById('commitChangesList');
    if (!list) return;
    if (changes.length === 0) {
      list.innerHTML = '<div class="dashboard-empty">Working tree is clean.</div>';
      applyCommitFilter();
      return;
    }

    list.innerHTML = changes.map(change => {
      const state = change.conflicted
        ? 'conflict'
        : change.untracked
          ? 'untracked'
          : change.staged && change.unstaged
            ? 'staged + modified'
            : change.staged
              ? 'staged'
              : 'modified';
      const rename = change.originalPath
        ? '<small>' + escapeHtml(change.originalPath) + ' →</small>'
        : '';
      return '<div class="commit-change-row' + (change.conflicted ? ' conflicted' : '') + '" data-untracked="' + Boolean(change.untracked) + '">' +
        '<input type="checkbox" class="commit-change-checkbox" data-path="' + escapeHtml(change.path) + '"' +
          ' aria-label="Include ' + escapeHtml(change.path) + ' in commit"' +
          (change.conflicted ? ' disabled' : unticked.has(change.path) ? '' : ' checked') + '>' +
        '<button type="button" class="commit-change-preview-button" data-action="previewWorkingTreeFile"' +
          ' data-path="' + escapeHtml(change.path) + '" title="' + escapeHtml(change.path) + '">' +
          '<span class="commit-change-path">' + rename + '<strong>' + escapeHtml(change.path) + '</strong></span>' +
          '<span class="commit-change-state">' + state + '</span>' +
        '</button>' +
      '</div>';
    }).join('') + '<div class="dashboard-empty" id="commitFilterEmpty" hidden></div>';
    const first = commitDialog.firstShownFile() || changes[0];
    selectWorkingTreePreview(first.path);
    applyCommitFilter();
  }

  // Selected files staged, then changed again: the commit takes either the staged part or the whole file.
  function selectedPartlyStaged() {
    return commitDialog.partlyStaged(commitCheckedFiles());
  }

  function updatePartialChoice() {
    const fieldset = document.getElementById('commitPartialChoice');
    if (!fieldset) return;
    const partly = selectedPartlyStaged();
    fieldset.hidden = partly.length === 0;
    const legend = document.getElementById('commitPartialLegend');
    if (legend && partly.length) {
      legend.textContent = partly.length === 1
        ? `${partly[0].path} is partly staged: it was staged, then changed again`
        : `${partly.length} selected files are partly staged: staged, then changed again`;
    }
  }

  function getRepository(path) {
    return repositoryData.find(repository => repository.path === path);
  }

  // Branch alignment: linked repositories should be on the parent repository's branch.
  // Commit alignment (atRecordedCommit) is tracked separately. A submodule checked out
  // detached at the commit the parent records is the normal result of `git submodule update`:
  // it is pinned, not a problem.
  function getRepositoryAlignment(repository, targetBranch) {
    if (repository.isParentRepo) return 'parent';
    // A linked worktree has its own branch and no recorded commit: nothing to align.
    if (repository.worktree) return 'worktree';
    if (repository.status === 'uninitialized') return 'uninitialized';
    // Detached with no recorded commit is "unrecorded" (its own badge): Align has nothing to restore.
    if (!repository.currentBranch) return repository.atRecordedCommit === true ? 'pinned' : repository.atRecordedCommit === false ? 'detached' : 'unrecorded';
    return targetBranch && repository.currentBranch !== targetBranch ? 'drifted' : 'aligned';
  }

  // The heading names what the history shows: the repository and its branch, and how many linked
  // repositories are aligned with the parent.
  function renderDashboardHeading(linkedCount, aligned, targetBranch) {
    const title = document.getElementById('dashboardTitle');
    const subtitle = document.getElementById('dashboardSubtitle');
    const repository = getRepository(activeDashboardRepository);
    if (title) {
      const text = repository ? `${repository.name} · ${repository.currentBranch || `detached at ${(repository.currentCommit || '').slice(0, 7) || 'HEAD'}`}` : 'Repository Manager';
      if (title.textContent !== text) title.textContent = text;
    }
    if (subtitle) {
      const text = 'History of this repository, newest first.' + (linkedCount
        ? ` Linked repositories: ${aligned} of ${linkedCount} on the parent's branch${targetBranch ? ` (${targetBranch})` : ''} and recorded commit.` : '');
      if (subtitle.textContent !== text) subtitle.textContent = text;
    }
    const count = document.getElementById('workspaceFolderCount');
    if (count) {
      const text = `${repositoryData.length} ${repositoryData.length === 1 ? 'repository' : 'repositories'}`;
      if (count.textContent !== text) count.textContent = text;
    }
  }

  function showWorkspaceFolder(folder) {
    const button = document.getElementById('workspaceFolderButton');
    const name = document.getElementById('workspaceFolderName');
    if (!button || !folder || typeof folder.path !== 'string') return;
    button.dataset.folder = folder.path;
    button.title = `${folder.path} — choose another workspace folder`;
    if (name) name.textContent = folder.name || folder.path;
  }

  function renderRepositorySwitcher() {
    const list = document.getElementById('dashboardRepositories');
    const summary = document.getElementById('repositoryAlignment');
    if (!list) return;
    const parent = repositoryData.find(repository => repository.isParentRepo) || repositoryData[0];
    const targetBranch = parent ? parent.currentBranch : '';
    const linked = repositoryData.filter(repository => repository !== parent && !repository.worktree);
    const aligned = linked.filter(repository => ['aligned', 'pinned'].includes(getRepositoryAlignment(repository, targetBranch))
      && repository.atRecordedCommit === true).length;
    if (summary) {
      // The word is hidden in a narrow sidebar; the tooltip keeps the full meaning.
      summary.innerHTML = linked.length ? `${aligned}/${linked.length}<span class="alignment-word"> aligned</span>` : '';
      summary.title = `${aligned} of ${linked.length} linked repositories are at the commit the parent records, on ${targetBranch || 'the parent branch'} or pinned there (detached)`;
      summary.classList.toggle('drifted', aligned < linked.length);
    }
    renderDashboardHeading(linked.length, aligned, targetBranch);

    list.innerHTML = repositoryData.map(repository => {
      const alignment = getRepositoryAlignment(repository, targetBranch);
      const active = repository.path === activeDashboardRepository;
      const unavailable = alignment === 'uninitialized';
      const branch = repository.currentBranch || `(detached) ${repository.currentCommit || ''}`.trim();
      const badges = [
        changeBadges(repository.changeCounts),
        repository.behind > 0 ? `<span class="repo-badge" title="${repository.behind} commit(s) behind its upstream branch: Pull brings them in">↓${repository.behind}</span>` : '',
        repository.ahead > 0 ? `<span class="repo-badge" title="${repository.ahead} commit(s) ahead of its upstream branch: Push sends them">↑${repository.ahead}</span>` : '',
        alignment === 'pinned'
          ? `<span class="repo-badge repo-badge-muted" title="Detached at the commit the parent records, as git submodule update leaves it. Nothing to fix; check out ${escapeHtml(targetBranch || 'a branch')} only to commit here">pinned</span>`
          : '',
        alignment === 'drifted'
          ? `<span class="repo-badge repo-badge-drift" title="On ${escapeHtml(repository.currentBranch)}, not on the parent's branch ${escapeHtml(targetBranch)}. Checkout ${escapeHtml(targetBranch)} to align it">drift</span>`
          : '',
        alignment === 'detached'
          ? `<span class="repo-badge repo-badge-drift" title="Detached at ${escapeHtml(repository.currentCommit || 'a commit')}, which is not the commit the parent records. Align restores the recorded commit">detached</span>`
          : '',
        repository.atRecordedCommit === false
          ? `<span class="repo-badge repo-badge-drift" title="HEAD ${escapeHtml(repository.currentCommit)} differs from the commit ${escapeHtml(repository.recordedCommit)} the parent records. Align (or Reset to recorded) checks out the recorded commit; committing the parent records this one instead">≠ recorded</span>`
          : '',
        !repository.isParentRepo && !repository.worktree && alignment !== 'uninitialized' && repository.atRecordedCommit === undefined
          ? '<span class="repo-badge repo-badge-drift" title="The parent records no commit for this repository yet, for example a submodule added but not committed. Commit the parent to record one">unrecorded</span>'
          : '',
        repository.worktree
          ? `<span class="repo-badge repo-badge-muted repo-badge-worktree" title="Linked Git worktree: ${escapeHtml(repository.path)}">worktree</span>`
          : '',
        alignment === 'uninitialized' ? '<span class="repo-badge repo-badge-muted" title="Declared in .gitmodules but not cloned. Initialize submodules to check it out">not initialized</span>' : ''
      ].join('');
      const title = unavailable
        ? `${repository.name} is not initialized`
        : `${repository.name}${repository.worktree ? ` (worktree at ${repository.path})` : ''} · ${branch} · ${repository.status}${alignment === 'drifted' ? ` (parent is on ${targetBranch})` : ''}`;
      const resetAction = repository.atRecordedCommit === false
        ? `<button class="sidebar-repository-action" type="button" data-action="syncRepositoryToRecorded" data-path="${escapeHtml(repository.path)}" title="Reset ${escapeHtml(repository.name)} to the recorded commit ${escapeHtml(repository.recordedCommit)}">Reset to recorded</button>`
        : '';
      return `<div class="sidebar-repository-row"><button class="sidebar-repository-item${active ? ' active' : ''}" type="button"${active ? ' aria-current="true"' : ''} data-action="selectDashboardRepository" data-path="${escapeHtml(repository.path)}" title="${escapeHtml(title)}"${unavailable ? ' disabled' : ''}>
        <span class="repo-status-dot status-${escapeHtml(repository.status)}" aria-hidden="true"></span>
        <span class="repo-copy"><strong>${escapeHtml(repository.name)}${repository.isParentRepo ? ' <small>parent</small>' : ''}</strong><code>${escapeHtml(branch)}</code></span>
        <span class="repo-badges">${badges}</span>
      </button>${resetAction}</div>`;
    }).join('') || '<span class="sidebar-placeholder">No repositories</span>';
    applyReviewLock();
  }

  // Local changes by kind, as VS Code's Source Control letters; the tooltip spells them out.
  const CHANGE_KINDS = [
    ['staged', 'S', 'staged', 'repo-change-staged'],
    ['modified', 'M', 'modified, not staged', 'repo-change-modified'],
    ['untracked', 'U', 'untracked', 'repo-change-untracked'],
    ['conflicted', 'C', 'with conflicts', 'repo-change-conflicted']
  ];

  function changeBadges(counts) {
    if (!counts) return '';
    return CHANGE_KINDS.filter(([key]) => counts[key] > 0).map(([key, letter, words, className]) => {
      const label = `${counts[key]} file${counts[key] === 1 ? '' : 's'} ${words}`;
      return `<span class="repo-badge repo-change ${className}" title="${label}" aria-label="${label}">${letter}${counts[key]}</span>`;
    }).join('');
  }

  function checkoutBranchFromRef(ref) {
    if (!ref || !ref.name) return '';
    if (ref.kind === 'head' || ref.kind === 'local-branch') return ref.name;
    if (ref.kind === 'remote-branch') {
      const separator = ref.name.indexOf('/');
      return separator >= 0 ? ref.name.slice(separator + 1) : ref.name;
    }
    return '';
  }

  // The icons on a branch label: a cloud when it is on origin, a monitor when it is on this machine.
  const REF_ICON_ATTRS = 'width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"';
  const REF_ICON_CLOUD = `<svg class="ref-icon ref-origin" ${REF_ICON_ATTRS} role="img" aria-label="on origin"><path d="M4.5 12.5h7.2a2.8 2.8 0 0 0 .3-5.6 4 4 0 0 0-7.7-.8A3.2 3.2 0 0 0 4.5 12.5z"/></svg>`;
  const REF_ICON_LOCAL = `<svg class="ref-icon ref-local" ${REF_ICON_ATTRS} role="img" aria-label="on this machine"><rect x="2" y="3" width="12" height="8" rx="1"/><path d="M6 14h4M8 11v3"/></svg>`;

  // The first letters of the first two words of a name ("Thanh Hoang" is "TH"), "?" without one.
  // Initials only cue the author; no avatar is fetched and no email leaves the page.
  function authorInitials(name) {
    const words = String(name || '').split(/\s+/).filter(Boolean).slice(0, 2);
    return words.length ? words.map(word => Array.from(word)[0]).join('').toUpperCase() : '?';
  }

  // The repository's ahead and behind, on the current branch's label only: another branch's
  // numbers would need a Git process each.
  // Only whole positive numbers are shown: anything else in a message is ignored, never inserted.
  function refCountsText(counts) {
    const count = value => {
      const number = typeof value === 'number' ? value : NaN;
      return Number.isInteger(number) && number > 0 ? number : 0;
    };
    const ahead = count(counts && counts.ahead);
    const behind = count(counts && counts.behind);
    return [ahead ? `↑${ahead}` : '', behind ? `↓${behind}` : ''].filter(Boolean).join(' ');
  }

  function refCountsHtml(counts) {
    const text = refCountsText(counts);
    return text ? `<span class="ref-counts">${escapeHtml(text)}</span>` : '';
  }

  // The counts change without a new history page (a fetch, a push): the label is updated in place.
  function syncHistoryBranchCounts(repository) {
    const labels = document.querySelectorAll('#dashboardHistory .history-ref.ref-head, #dashboardHistory .history-ref[data-current="true"]');
    labels.forEach(label => {
      const existing = label.querySelector('.ref-counts');
      if (existing) existing.remove();
      // Built as text, not markup: the counts come from a message.
      const text = refCountsText(repository);
      if (text) {
        const counts = document.createElement('span');
        counts.className = 'ref-counts';
        counts.textContent = text;
        label.appendChild(counts);
      }
    });
    if (labels.length) scheduleFoldHistoryRefs();
  }

  // counts: { ahead, behind } of the repository the history shows.
  // A label's tone is its own branch's, whichever line its commit is on (a detached HEAD has tone 0).
  function refToneOf(ref) {
    if (ref.name === 'HEAD') return 0;
    const name = window.RepositoryHistoryGraph.branchNameOfRef(ref);
    return name ? window.RepositoryHistoryGraph.toneFor(name) : undefined;
  }

  // `tone` is one tone for the row, or a function of the ref (the commit details tone each label by its own name);
  // `fold` adds the "+N" chip the history row folds into (the details do not fold their labels).
  function renderHistoryRefs(refs, interactive, tone, counts, fold = true) {
    const list = refs || [];
    // origin/x at the commit where x is also drawn reads as one label with a cloud icon.
    const isLocal = ref => ref.kind === 'head' || ref.kind === 'local-branch';
    const localNames = new Set(list.filter(isLocal).map(ref => ref.name));
    const mergedRemote = ref => ref.kind === 'remote-branch' && ref.name.startsWith('origin/') && localNames.has(ref.name.slice('origin/'.length));
    const mergedNames = new Set(list.filter(mergedRemote).map(ref => ref.name.slice('origin/'.length)));
    const shown = list.filter(ref => !mergedRemote(ref));
    const pills = shown.map(ref => {
      const merged = isLocal(ref) && mergedNames.has(ref.name);
      // A branch label carries its line's tone as its border and text; tags and the origin/HEAD pointer have none.
      const isBranch = isLocal(ref) || (ref.kind === 'remote-branch' && !/(^|\/)HEAD$/.test(ref.name));
      const refTone = typeof tone === 'function' ? tone(ref) : tone;
      const toned = isBranch && Number.isInteger(refTone);
      const className = `history-ref ref-${escapeHtml(ref.kind)}${toned ? ` ref-tone graph-lane-${refTone}` : ''}${ref.kind === 'remote-branch' && !isBranch ? ' ref-plain' : ''}`;
      const cloud = merged || (ref.kind === 'remote-branch' && isBranch && ref.name.startsWith('origin/')) ? REF_ICON_CLOUD : '';
      const monitor = isLocal(ref) ? REF_ICON_LOCAL : '';
      const isCurrent = ref.isCurrent || ref.kind === 'head';
      const inner = `${cloud}${monitor}<span class="ref-name">${escapeHtml(ref.name)}</span>${isCurrent ? refCountsHtml(counts) : ''}`;
      const branch = interactive ? checkoutBranchFromRef(ref) : '';
      if (!branch) return `<span class="${className}" data-ref-name="${escapeHtml(ref.name)}" title="${escapeHtml(ref.name)}">${inner}</span>`;
      const title = merged
        ? `${ref.name} and origin/${ref.name} are at this commit. Double-click to check out ${ref.name} and update it from origin`
        : `Double-click to checkout ${branch}`;
      // A label with a target can be dragged onto another and has its own menu (merge, rebase, compare).
      const target = historyRefTarget(ref, list);
      const drag = target
        ? ` draggable="true" data-target="${escapeHtml(target)}" data-kind="${escapeHtml(ref.kind === 'head' ? 'local-branch' : ref.kind)}" data-current="${ref.isCurrent || ref.kind === 'head' ? 'true' : 'false'}"`
        : '';
      return `<button class="${className}" type="button" data-branch="${escapeHtml(branch)}" data-ref-name="${escapeHtml(ref.name)}"${drag} title="${escapeHtml(title)}">${inner}</button>`;
    });
    // Labels never wrap: the ones that do not fit fold into this chip (see foldHistoryRefs).
    return pills.join('') + (fold && pills.length > 1 ? '<span class="history-ref-more" hidden></span>' : '');
  }

  // Labels share at most 55% of the message column; the rest fold into a "+N" chip whose title lists
  // them. In a column under 360px only the first label shows. Writes, one read pass, then writes, so
  // 2000 rows do not lay out twice per row.
  const HISTORY_REF_SHARE = .55;
  const HISTORY_REF_NARROW = 360;
  const HISTORY_REF_GAP = 3;
  const HISTORY_REF_MORE_WIDTH = 30;
  const HISTORY_REF_MAX_WIDTH = 320;
  let historyRefFoldFrame = 0;
  function foldHistoryRefs() {
    const history = document.getElementById('dashboardHistory');
    if (!history) return;
    const chips = Array.from(history.querySelectorAll('.history-ref-more'));
    chips.forEach(chip => {
      chip.hidden = true;
      // Measured at natural width: neither the share limit nor shrinking applies while measuring.
      chip.parentElement.classList.add('ref-measuring');
      chip.parentElement.querySelectorAll('.ref-folded').forEach(pill => pill.classList.remove('ref-folded'));
    });
    const plans = chips.map(chip => {
      const container = chip.parentElement;
      const pills = Array.from(container.querySelectorAll('.history-ref'));
      const widths = pills.map(pill => {
        return Math.min(pill.offsetWidth, HISTORY_REF_MAX_WIDTH);
      });
      const badge = container.querySelector('.history-merge-badge');
      return { chip, pills, widths, messageWidth: container.parentElement.clientWidth, extra: badge ? badge.offsetWidth + HISTORY_REF_GAP : 0 };
    });
    plans.forEach(plan => {
      const budget = Math.floor(plan.messageWidth * HISTORY_REF_SHARE) - plan.extra;
      const limit = plan.messageWidth < HISTORY_REF_NARROW ? 1 : plan.pills.length;
      const visible = window.RepositoryHistoryGraph.visibleRefCount(plan.widths, budget, limit, HISTORY_REF_GAP, HISTORY_REF_MORE_WIDTH);
      const folded = plan.pills.slice(visible);
      folded.forEach(pill => pill.classList.add('ref-folded'));
      plan.chip.parentElement.classList.remove('ref-measuring');
      plan.chip.hidden = folded.length === 0;
      plan.chip.textContent = folded.length ? `+${folded.length}` : '';
      plan.chip.title = folded.map(pill => pill.dataset.refName || pill.textContent).join(', ');
    });
  }

  function scheduleFoldHistoryRefs() {
    if (historyRefFoldFrame) return;
    historyRefFoldFrame = requestAnimationFrame(() => {
      historyRefFoldFrame = 0;
      foldHistoryRefs();
    });
  }

  function setBranchCheckoutPending(isPending) {
    document.querySelectorAll('[data-branch]').forEach(item => {
      const matches = pendingBranchCheckout && item.dataset.branch === pendingBranchCheckout.branch;
      item.classList.toggle('checkout-pending', Boolean(isPending && matches));
      if (isPending && matches) item.setAttribute('aria-busy', 'true');
      else item.removeAttribute('aria-busy');
    });
  }

  function requestBranchCheckout(branch, replaceWithRemote = false) {
    if (!branch || pendingBranchCheckout) return;
    const current = getRepository(activeDashboardRepository);
    let requestedHistory = false;
    if (current && current.currentBranch === branch && !replaceWithRemote) {
      // Show this branch's history at once; the update from origin follows the checkout.
      setHistoryRevision('');
      branchHistoryDrawnPending = true;
      requestDashboardHistory(0, false);
      requestedHistory = true;
    }
    pendingBranchCheckout = { repositoryPath: activeDashboardRepository, branch, replaceWithRemote, requestedHistory };
    setBranchCheckoutPending(true);
    postMessage('checkoutBranch', {
      submodule: activeDashboardRepository,
      branch,
      replaceWithRemote
    });
  }

  function updateCommitCompareUI() {
    document.querySelectorAll('.history-row').forEach(row => {
      const marker = commitCompareSelection[0] === row.dataset.commit
        ? 'B'
        : commitCompareSelection[1] === row.dataset.commit
          ? 'T'
          : '';
      row.classList.toggle('compare-base', marker === 'B');
      row.classList.toggle('compare-target', marker === 'T');
    });
    document.querySelectorAll('.graph-node-control').forEach(node => {
      const marker = commitCompareSelection[0] === node.dataset.commit
        ? 'B'
        : commitCompareSelection[1] === node.dataset.commit
          ? 'T'
          : '';
      node.dataset.marker = marker;
      node.setAttribute('aria-pressed', marker ? 'true' : 'false');
      const accessibleLabel = marker
        ? `${marker === 'B' ? 'Base' : 'Target'} commit ${shortRevision(node.dataset.commit)}. Press to remove from comparison.`
        : `Select commit ${shortRevision(node.dataset.commit)} for comparison.`;
      node.setAttribute('aria-label', accessibleLabel);
      const markerLabel = node.querySelector('.graph-node-marker');
      const title = node.querySelector('title');
      if (markerLabel) markerLabel.textContent = marker;
      if (title) title.textContent = accessibleLabel;
    });
    const status = document.getElementById('commitCompareStatus');
    if (!status) return;
    if (commitCompareSelection.length === 0) {
      status.hidden = true;
      status.innerHTML = '';
      return;
    }
    status.hidden = false;
    status.innerHTML = commitCompareSelection.length === 1
      ? `<span class="compare-role">B</span> ${escapeHtml(shortRevision(commitCompareSelection[0]))} · Ctrl+click a second commit <button type="button" data-action="clearCommitComparison" aria-label="Clear comparison">×</button>`
      : `<span class="compare-range" title="Base ${escapeHtml(shortRevision(commitCompareSelection[0]))} → Target ${escapeHtml(shortRevision(commitCompareSelection[1]))}"><span class="compare-role">B</span> ${escapeHtml(shortRevision(commitCompareSelection[0]))} → <span class="compare-role compare-role-target">T</span> ${escapeHtml(shortRevision(commitCompareSelection[1]))}</span> <button type="button" data-action="clearCommitComparison" aria-label="Clear comparison">×</button>`;
    applyReviewLock();
  }

  function loadParentCommitDetail(commitHash) {
    if (!commitHash) return;
    if (commitHash === WORKING_TREE) { selectWorkingTree(); return; }
    resetChangeSummary();
    selectedDashboardCommit = commitHash;
    activeComparisonTarget = commitHash;
    comparisonBaseHash = null;
    comparisonSource = null;
    comparisonLabels = null;
    document.querySelectorAll('.history-row').forEach(row => {
      row.classList.toggle('active', row.dataset.commit === commitHash);
    });
    updateUncommittedRow();
    const workingModes = document.getElementById('workingDiffModes');
    if (workingModes) workingModes.hidden = true;
    updateCommitCompareUI();
    saveState();
    showCommitDetailLoading();
    postMessage('getCommitDetail', {
      repositoryPath: activeDashboardRepository,
      commitHash
    });
    requestContainingBranches(commitHash);
  }

  function clearCommitComparison(restoreParent) {
    const shouldRestoreParent = Boolean(restoreParent && comparisonSource && selectedDashboardCommit);
    commitCompareSelection = [];
    comparisonRepository = activeDashboardRepository;
    updateCommitCompareUI();
    saveState();
    if (shouldRestoreParent) loadParentCommitDetail(selectedDashboardCommit);
  }

  function toggleCommitCompareNode(commitHash) {
    if (!commitHash) return;
    commitChosen = true; // a picked node, or half of a comparison, is not replaced by the working tree
    const transition = window.RepositoryHistoryGraph.transitionCompareSelection(
      commitCompareSelection,
      commitHash,
      Boolean(comparisonSource)
    );
    commitCompareSelection = transition.selection;
    comparisonRepository = activeDashboardRepository;
    updateCommitCompareUI();
    saveState();
    if (transition.action === 'compare') {
      loadComparison(commitCompareSelection[0], commitCompareSelection[1], 'commits');
    } else if (transition.action === 'parent') {
      const remainingCommit = commitCompareSelection[0] || selectedDashboardCommit;
      if (remainingCommit) loadParentCommitDetail(remainingCommit);
    }
  }

  function loadComparison(baseRevision, targetRevision, source, labels) {
    comparisonLabels = labels || null;
    resetChangeSummary();
    selectedDashboardCommit = targetRevision;
    activeComparisonTarget = targetRevision;
    comparisonBaseHash = baseRevision;
    comparisonSource = source;
    document.querySelectorAll('.history-row').forEach(row => {
      row.classList.toggle('active', row.dataset.commit === targetRevision);
    });
    showCommitDetailLoading();
    const status = document.getElementById('commitCompareStatus');
    if (status) {
      status.hidden = false;
      const kind = { branches: 'Compare', review: 'Review' }[source] || 'Commits';
      const base = labels && labels.base ? labels.base : shortRevision(baseRevision);
      const target = labels && labels.target ? labels.target : shortRevision(targetRevision);
      status.innerHTML = `<span class="compare-range" title="${kind}: ${escapeHtml(base)} → ${escapeHtml(target)}">${kind}: ${escapeHtml(base)} → ${escapeHtml(target)}</span> <button type="button" data-action="clearCommitComparison" aria-label="Clear comparison">×</button>`;
      applyReviewLock();
    }
    saveState();
    postMessage('getCommitDetail', {
      repositoryPath: activeDashboardRepository,
      commitHash: targetRevision,
      baseRevision
    });
    requestContainingBranches(targetRevision);
  }

  function populateBranchCompareSelects(baseSelect, targetSelect) {
    if (!baseSelect || !targetSelect) return;
    const branches = repositoryRefs.branches || [];
    const branchOptions = branches.map(branch => {
      const revision = branch.isRemote ? `origin/${branch.name}` : branch.name;
      return `<option value="${escapeHtml(revision)}" data-label="${escapeHtml(revision)}">${escapeHtml(branch.name)}${branch.isRemote ? ' (remote)' : ''}</option>`;
    }).join('');
    // Tags too, newest version first, so a release (1.12.0 → main) is two picks. refs/tags/ keeps a
    // tag apart from a branch of the same name; the label is the tag's own name.
    const tagOptions = sortTagsByVersion(repositoryRefs.tags || []).map(tag =>
      `<option value="refs/tags/${escapeHtml(tag.name)}" data-label="${escapeHtml(tag.name)}">${escapeHtml(tag.name)}</option>`).join('');
    const options = (branchOptions ? `<optgroup label="Branches">${branchOptions}</optgroup>` : '') +
      (tagOptions ? `<optgroup label="Tags">${tagOptions}</optgroup>` : '');
    baseSelect.innerHTML = options || '<option value="">No branches or tags</option>';
    targetSelect.innerHTML = options || '<option value="">No branches or tags</option>';
    const current = branches.find(branch => branch.isCurrent);
    const alternative = branches.find(branch => !branch.isCurrent && !branch.isRemote) || branches.find(branch => !branch.isCurrent);
    if (current) baseSelect.value = current.name;
    if (alternative) targetSelect.value = alternative.isRemote ? `origin/${alternative.name}` : alternative.name;
  }

  // Version tags (1.12.0, v2.0.0) newest first, compared number by number; other tags after, by name.
  function sortTagsByVersion(tags) {
    const version = name => { const match = /^v?(\d+(?:\.\d+)*)$/.exec(name); return match ? match[1].split('.').map(Number) : null; };
    return tags.slice().sort((a, b) => {
      const left = version(a.name);
      const right = version(b.name);
      if (left && right) {
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
          const difference = (right[i] || 0) - (left[i] || 0);
          if (difference) return difference;
        }
        return 0;
      }
      if (left || right) return left ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  function getDashboardFilters(repositoryPath) {
    return historyState.getFilters(repositoryPath);
  }

  function setHistoryRevision(revision) {
    if (!activeDashboardRepository) return;
    historyState.setRevision(activeDashboardRepository, revision);
  }

  function captureDashboardFilters() {
    if (!activeDashboardRepository) return;
    const includeRemotes = document.getElementById('dashboardIncludeRemotes');
    const search = document.getElementById('dashboardSearch');
    const firstParent = document.getElementById('dashboardFirstParent');
    historyState.setFilters(activeDashboardRepository, {
      includeRemotes: Boolean(includeRemotes && includeRemotes.checked),
      search: search ? search.value : '',
      firstParent: Boolean(firstParent && firstParent.checked)
    });
  }

  function applyDashboardFilters(repositoryPath) {
    const filters = getDashboardFilters(repositoryPath);
    const includeRemotes = document.getElementById('dashboardIncludeRemotes');
    const search = document.getElementById('dashboardSearch');
    if (includeRemotes) includeRemotes.checked = filters.includeRemotes;
    const firstParent = document.getElementById('dashboardFirstParent');
    if (firstParent) firstParent.checked = filters.firstParent;
    syncIncludeRemotesItem();
    if (search) search.value = filters.search;
  }

  function activateDashboardRepository(repositoryPath) {
    const repository = getRepository(repositoryPath);
    if (!repository) return;

    if (dashboardActivated) captureDashboardFilters();
    if (repositoryPath !== activeDashboardRepository) {
      cancelPendingChangeSummary();
      changeSummaries.clear();
    }
    if (repositoryPath !== activeDashboardRepository) {
      commitChosen = false;
      workingState.reset();
    }
    activeDashboardRepository = repositoryPath;
    resetChangeSummary();
    const canRestoreComparison = !dashboardActivated && comparisonRepository === repositoryPath;
    if (!canRestoreComparison) {
      selectedDashboardCommit = null;
      commitCompareSelection = [];
      comparisonRepository = repositoryPath;
    }
    selectedDashboardFile = null;
    historyState.reset();
    comparisonBaseHash = null;
    activeComparisonTarget = null;
    comparisonSource = null;
    comparisonLabels = null;
    repositoryRefs = { branches: [], tags: [], remotes: [], stashes: [] };
    applyDashboardFilters(repositoryPath);
    dashboardActivated = true;
    updateCommitCompareUI();
    // The review tab follows the repository the dashboard shows.
    publishReviewContext();
    const behindCount = document.getElementById('dashboardBehindCount');
    const aheadCount = document.getElementById('dashboardAheadCount');
    if (behindCount) {
      behindCount.textContent = repository.behind > 0 ? String(repository.behind) : '';
      behindCount.hidden = repository.behind <= 0;
    }
    if (aheadCount) {
      aheadCount.textContent = repository.ahead > 0 ? String(repository.ahead) : '';
      aheadCount.hidden = repository.ahead <= 0;
    }

    const history = document.getElementById('dashboardHistory');
    showHistoryLoading(history);
    clearCommitDetail();
    renderSidebarChanges(); // "Loading changes…" until this repository's status arrives
    saveState();
    requestDashboardHistory(0, false);
    postMessage('getRepositoryRefs', { repositoryPath });
    // Update the repository list (ahead/behind, changes) only when it is not fresh. It used to send
    // 'refresh', whose result reloads history and refs: opening the dashboard loaded everything twice.
    if (Date.now() - repositoryDataAt > 5000) postMessage('refreshRepositories', {});
  }

  // While new history loads, the old rows stay (dimmed, not clickable) instead of the list
  // flashing to a loading message; with nothing shown yet, the message appears.
  function showHistoryLoading(history) {
    if (!history) return;
    // inert keeps keyboard focus and Enter off the old rows too, not only the pointer.
    if (history.querySelector('.history-row')) { history.classList.add('history-stale'); history.inert = true; }
    else { uncommittedRowRendered = false; history.innerHTML = '<div class="dashboard-loading">Loading history…</div>'; }
  }

  function captureHistoryViewport(history) {
    if (!history) return null;
    const scrollTop = history.scrollTop;
    const rows = Array.from(history.querySelectorAll('.history-row'));
    const anchor = rows.find(row => row.offsetTop + row.offsetHeight > scrollTop);
    return {
      commit: anchor ? anchor.dataset.commit : null,
      offset: anchor ? anchor.offsetTop - scrollTop : 0,
      scrollTop
    };
  }

  function requestDashboardHistory(offset, append, options) {
    const search = document.getElementById('dashboardSearch');
    const includeRemotes = document.getElementById('dashboardIncludeRemotes');
    const history = document.getElementById('dashboardHistory');
    const preserveViewport = Boolean(options && options.preserveViewport && !append);
    const viewport = preserveViewport ? captureHistoryViewport(history) : null;
    captureDashboardFilters();
    const filters = getDashboardFilters(activeDashboardRepository);
    saveState();
    if (!append && !preserveViewport) showHistoryLoading(history);
    // A fresh load supersedes a page still on its way, whose reply will be dropped.
    const requestId = historyState.startLoad({ append, preserveViewport, viewport, repositoryPath: activeDashboardRepository });
    postMessage('getHistory', {
      repositoryPath: activeDashboardRepository,
      limit: 100,
      offset: offset || 0,
      search: search ? search.value.trim() : '',
      branch: filters.branch || undefined,
      includeRemotes: Boolean(includeRemotes && includeRemotes.checked),
      firstParent: filters.firstParent,
      append: Boolean(append),
      requestId
    });
  }

  // Branch names grouped by '/' into folders: feature/a and feature/b sit under "feature".
  // Folders come first, then branches, each alphabetically.
  function buildBranchTree(branches) {
    const root = { folders: new Map(), branches: [], path: '' };
    branches.forEach(branch => {
      const parts = branch.name.split('/');
      let node = root;
      parts.slice(0, -1).forEach(part => {
        if (!part) return;
        if (!node.folders.has(part)) node.folders.set(part, { folders: new Map(), branches: [], path: node.path ? `${node.path}/${part}` : part });
        node = node.folders.get(part);
      });
      node.branches.push(branch);
    });
    return root;
  }

  function countBranches(node) {
    let count = node.branches.length;
    node.folders.forEach(child => { count += countBranches(child); });
    return count;
  }

  function hasCurrentBranch(node) {
    return node.branches.some(branch => branch.isCurrent) || Array.from(node.folders.values()).some(hasCurrentBranch);
  }

  const collapsedBranchFolders = new Set(); // `${repositoryPath}\0${folder}`

  function renderBranchTree(node, depth, renderBranch) {
    const folders = Array.from(node.folders.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([name, child]) => {
      // Any folder folds, the checked-out branch's too; folded, that one says HEAD is inside.
      const expanded = !collapsedBranchFolders.has(`${activeDashboardRepository}\u0000${child.path}`);
      const head = !expanded && hasCurrentBranch(child) ? '<small class="branch-folder-head" title="The checked-out branch is in this folder">HEAD</small>' : '';
      return `<div class="sidebar-branch-folder-row branch-depth-${Math.min(depth, 6)}"><button type="button" class="sidebar-branch-folder" data-action="toggleBranchFolder" data-folder="${escapeHtml(child.path)}" aria-expanded="${expanded}" title="${escapeHtml(child.path)}/"><span class="sidebar-branch-chevron" aria-hidden="true">${expanded ? '▾' : '▸'}</span><span>${escapeHtml(name)}</span>${head}<small>${countBranches(child)}</small></button></div>` +
        (expanded ? `<div role="group" aria-label="${escapeHtml(child.path)}">${renderBranchTree(child, depth + 1, renderBranch)}</div>` : '');
    }).join('');
    const leaves = node.branches.slice().sort((a, b) => a.name.localeCompare(b.name)).map(branch => renderBranch(branch, depth)).join('');
    return folders + leaves;
  }

  function formatHistoryDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || '';
    const ageMs = Date.now() - date.getTime();
    if (ageMs >= 0 && ageMs < 60 * 60 * 1000) return `${Math.max(1, Math.floor(ageMs / 60000))} min ago`;
    if (ageMs >= 0 && ageMs < 24 * 60 * 60 * 1000) return `${Math.floor(ageMs / 3600000)} h ago`;
    if (ageMs >= 0 && ageMs < 7 * 24 * 60 * 60 * 1000) return `${Math.floor(ageMs / 86400000)} d ago`;
    // One formatter for every row: building an Intl.DateTimeFormat per date cost ~140 ms per 2000 rows.
    if (!historyDateFormat) historyDateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: '2-digit', year: 'numeric' });
    return historyDateFormat.format(date);
  }

  // A lane change: an S-curve whose handles meet halfway down, so it leaves and enters each column
  // vertically and turns evenly however tall the row is (fixed 9px handles bent sharply in tall rows).
  function laneCurve(fromX, fromY, toX, toY) {
    const half = (toY - fromY) / 2;
    return `M ${fromX} ${fromY} C ${fromX} ${fromY + half}, ${toX} ${toY - half}, ${toX} ${toY}`;
  }

  function renderHistoryGraph(commits, graphModel, rowHeights = []) {
    const paths = [];
    const nodes = [];
    const controls = [];
    let top = 0;
    graphModel.rows.forEach((layout, index) => {
      const commit = commits[index];
      const rowHeight = rowHeights[index] || graphModel.rowHeight;
      const middle = top + (rowHeight / 2);
      const bottom = top + rowHeight;
      const currentX = window.RepositoryHistoryGraph.laneX(layout.lane);
      // Colours follow branches, not columns: each branch path keeps its colour.
      const tone = value => `graph-lane-${value === undefined ? 0 : value}`;
      // The segment ties each part to its branch line, for the hover and focus highlight.
      const seg = value => (value === undefined ? '' : ` data-segment="${value}"`);
      const beforeSegments = layout.beforeSegments || [];
      const afterSegments = layout.afterSegments || [];
      const color = layout.color === undefined ? layout.lane : layout.color;
      const beforeColors = layout.beforeColors || [];
      const afterColors = layout.afterColors || [];
      const continuingLaneCount = Math.max(layout.before.length, layout.after.length);
      for (let lane = 0; lane < continuingLaneCount; lane += 1) {
        if (lane === layout.lane) continue;
        if (layout.before[lane] && layout.after[lane] && layout.before[lane] === layout.after[lane]) {
          const x = window.RepositoryHistoryGraph.laneX(lane);
          paths.push(`<path class="graph-edge ${tone(afterColors[lane] === undefined ? lane : afterColors[lane])}"${seg(afterSegments[lane])} d="M ${x} ${top} V ${bottom}"/>`);
        }
      }

      if (!layout.startsHere) {
        // The edge from above keeps the child's tone: a line switches tone at a labelled node, not above it.
        paths.push(`<path class="graph-edge ${tone(beforeColors[layout.lane] === undefined ? color : beforeColors[layout.lane])}"${seg(layout.segment)} d="M ${currentX} ${top} V ${middle}"/>`);
      }
      // Other children of this commit arrive from their own columns.
      (layout.incomingLanes || []).forEach(lane => {
        const x = window.RepositoryHistoryGraph.laneX(lane);
        paths.push(`<path class="graph-edge ${tone(beforeColors[lane] === undefined ? lane : beforeColors[lane])}"${seg(beforeSegments[lane])} d="${laneCurve(x, top, currentX, middle)}"/>`);
      });
      layout.parentLanes.forEach((parentLane, parentIndex) => {
        const parentX = window.RepositoryHistoryGraph.laneX(parentLane);
        const edgeColor = layout.parentColors ? layout.parentColors[parentIndex] : parentIndex === 0 ? layout.lane : parentLane;
        const edgeSegment = (layout.parentSegments || [])[parentIndex];
        paths.push(parentLane === layout.lane
          ? `<path class="graph-edge ${tone(edgeColor)}"${seg(edgeSegment)} d="M ${currentX} ${middle} V ${bottom}"/>`
          : `<path class="graph-edge ${tone(edgeColor)}"${seg(edgeSegment)} d="${laneCurve(currentX, middle, parentX, bottom)}"/>`);
      });

      // Every commit is one filled circle in its line's tone with the author's initials; HEAD's is heavier.
      // HEAD's node is ringed in its line's tone (a branch keeps its colour, so the ring, the outlined tip row and the
      // bold label mark the checked-out line). Drawn before the controls, so hover and selection rings stay on top.
      const headRing = layout.isHead ? `<circle class="graph-node-head-ring ${tone(color)}"${seg(layout.segment)} cx="${currentX}" cy="${middle}" r="11.5"/>` : '';
      nodes.push(`<circle class="graph-node${layout.isHead ? ' graph-node-head' : ''} ${tone(color)}"${seg(layout.segment)} cx="${currentX}" cy="${middle}" r="8"/><text class="graph-node-core graph-node-initials"${seg(layout.segment)} x="${currentX}" y="${middle}" text-anchor="middle" dominant-baseline="central">${escapeHtml(authorInitials(commit.authorName))}</text>${headRing}`);
      controls.push(`<g class="graph-node-control"${seg(layout.segment)} data-action="toggleCommitCompareNode" data-commit="${escapeHtml(commit.hash)}" transform="translate(${currentX} ${middle})" role="button" tabindex="0" aria-label="Select commit ${escapeHtml(commit.shortHash)} for comparison" aria-pressed="false" data-marker=""><title>Select ${escapeHtml(commit.shortHash)} for comparison</title><circle class="graph-node-hit" r="12"/><circle class="graph-node-selection" r="10"/><text class="graph-node-marker" text-anchor="middle" dominant-baseline="central"></text></g>`);
      top = bottom;
    });
    return `<svg class="history-graph-overlay" width="${graphModel.width}" height="${top}" viewBox="0 0 ${graphModel.width} ${top}">${paths.join('')}${nodes.join('')}${controls.join('')}</svg>`;
  }

  // First parent only: a merge says how many commits it brought in. A merge the host did not count
  // (past the limit, or the count failed) has no badge.
  function renderMergeBadge(commit, firstParent) {
    if (!firstParent || !commit.parentHashes || commit.parentHashes.length < 2 || !Number.isInteger(commit.mergeCount)) return '';
    const title = `Merge: brought in ${commit.mergeCount} ${commit.mergeCount === 1 ? 'commit' : 'commits'}`;
    return `<span class="history-merge-badge" title="${escapeHtml(title)}">merge · ${commit.mergeCount}</span>`;
  }

  // The branch line whose commit node is pointed at or focused: its segment's parts are marked, the others dimmed. Class
  // toggles only; the graph is not drawn again.
  let highlightedSegment = null;
  function applyHistoryHighlight() {
    const overlay = document.querySelector('#dashboardHistory .history-graph-overlay');
    if (!overlay) return;
    const id = highlightedSegment;
    overlay.querySelectorAll('.graph-edge, .graph-node, .graph-node-core').forEach(item => {
      const active = id !== null && item.getAttribute('data-segment') === id;
      item.classList.toggle('graph-lane-active', active);
      item.classList.toggle('graph-dim', id !== null && !active);
    });
  }

  function setHistoryHighlight(segment) {
    if (segment === highlightedSegment) return;
    highlightedSegment = segment;
    applyHistoryHighlight();
  }

  function historySegmentOf(target) {
    // Only a commit node lights its line; rows, labels, edges and empty graph area do not.
    const part = target && typeof target.closest === 'function' ? target.closest('#dashboardHistory .graph-node-control[data-segment]') : null;
    return part ? part.getAttribute('data-segment') : null;
  }

  document.body.addEventListener('mouseover', event => setHistoryHighlight(historySegmentOf(event.target)));
  document.body.addEventListener('mouseout', event => { if (!event.relatedTarget) setHistoryHighlight(null); });
  document.body.addEventListener('focusin', event => setHistoryHighlight(historySegmentOf(event.target)));
  document.body.addEventListener('focusout', event => setHistoryHighlight(historySegmentOf(event.relatedTarget)));

  function renderGraphCell() {
    return '<span class="history-graph-cell" aria-hidden="true"></span>';
  }

  function scheduleHistoryGraphGeometry() {
    if (historyGraphGeometryFrame) return;
    historyGraphGeometryFrame = requestAnimationFrame(() => {
      historyGraphGeometryFrame = 0;
      const history = document.getElementById('dashboardHistory');
      if (!history || !loadedHistoryGraphModel) return;
      const rows = Array.from(history.querySelectorAll('.history-row'));
      if (!rows.length || rows.length !== historyState.loadedCommits().length) return;
      const heights = rows.map(row => row.offsetHeight);
      const signature = heights.join(',');
      if (signature === historyGraphGeometrySignature) return;
      const overlay = history.querySelector('.history-graph-overlay');
      if (!overlay) return;
      overlay.outerHTML = renderHistoryGraph(historyState.loadedCommits(), loadedHistoryGraphModel, heights);
      historyGraphGeometrySignature = signature;
      applyHistoryHighlight();
      updateCommitCompareUI();
    });
  }

  // Older commits load when the end of the list is within 400px of the view; there is no button.
  function loadHistoryNearEnd() {
    const list = document.getElementById('dashboardHistory');
    if (!list || !historyState.canLoadMore()) return;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 400) actions.loadMoreHistory();
  }

  function renderHistoryRows(commits, firstIndex, graphModel, firstParent, branchCounts) {
    return commits.map((commit, index) => {
      const layout = graphModel.rows[firstIndex + index] || {};
      const refs = renderHistoryRefs(commit.refs, true, refToneOf, branchCounts) + renderMergeBadge(commit, firstParent);
      const segment = layout.segment === undefined ? '' : ` data-segment="${layout.segment}"`;
      // The row is tinted with its line's tone; the checked-out branch's tip is outlined.
      const tint = Number.isInteger(layout.color) ? ` row-tint graph-lane-${layout.color}` : '';
      const tip = (commit.refs || []).some(ref => ref.kind === 'head') ? ' row-head' : '';
      return `<div class="history-row${tint}${tip}" data-action="selectHistoryCommit" data-commit="${escapeHtml(commit.hash)}"${segment} tabindex="0">
        ${renderGraphCell()}
        <span class="history-message">${refs ? `<span class="history-refs">${refs}</span>` : ''}<button class="history-subject" type="button" data-action="selectHistoryCommit" data-commit="${escapeHtml(commit.hash)}">${escapeHtml(commit.subject)}</button></span>
        <span class="history-author" title="${escapeHtml(commit.authorEmail)}"><span class="author-avatar graph-lane-${window.RepositoryHistoryGraph.toneFor(commit.authorName)}" aria-hidden="true">${escapeHtml(authorInitials(commit.authorName))}</span><span class="history-author-name">${escapeHtml(commit.authorName)}</span></span>
        <span class="history-date">${escapeHtml(formatHistoryDate(commit.authoredAt))}</span>
        <code class="history-hash">${escapeHtml(commit.shortHash)}</code>
      </div>`;
    }).join('');
  }

  // --- Branch colours (plan 26) ---------------------------------------------------------------
  // The host numbers every branch of the repository and sends the numbers with each page of history. The theme only
  // changes what a number looks like (--graph-tone-N in webview.css), so changing it needs no new numbers.
  let paletteKey = '';
  let contrastReportedKey = '';

  function relativeLuminance(red, green, blue) {
    const channel = value => { const v = value / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
  }

  function contrastRatio(hex, background) {
    const [red, green, blue] = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
    const a = relativeLuminance(red, green, blue);
    const b = relativeLuminance(background[0], background[1], background[2]);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  // The editor background as [r, g, b], or null when it cannot be read (a transparent or unusual value).
  function editorBackground() {
    const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(getComputedStyle(document.body).backgroundColor || '');
    return match && (match[4] === undefined || Number(match[4]) > 0) ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  }

  // Applies the theme: a built-in one by name (webview.css holds its colours), a custom one by setting --graph-tone-N on
  // the body through CSSOM, which the Content Security Policy allows (it has no inline styles).
  function applyBranchPalette(palette) {
    const theme = palette && typeof palette.theme === 'string' ? palette.theme : 'default';
    const colors = theme === 'custom' && Array.isArray(palette.colors) ? palette.colors.filter(color => /^#[0-9a-f]{6}$/i.test(color)).slice(0, 32) : [];
    const key = `${theme}:${colors.join(',')}`;
    if (key === paletteKey) return;
    paletteKey = key;
    document.body.setAttribute('data-graph-theme', theme);
    for (let tone = 1; tone <= 32; tone += 1) document.body.style.removeProperty(`--graph-tone-${tone}`);
    colors.forEach((color, index) => document.body.style.setProperty(`--graph-tone-${index + 1}`, color));
    if (!colors.length || contrastReportedKey === key) return;
    contrastReportedKey = key;
    const background = editorBackground();
    const weak = background ? colors.filter(color => contrastRatio(color, background) < 3) : [];
    if (weak.length) postMessage('branchColorContrast', { colors: [...new Set(weak)] });
  }

  // A history page's palette and tones. A page without them (an older host, a failed read) keeps the hash tones.
  // A reply read before a palette change must not undo the change: the host numbers each palette (paletteVersion) and the
  // page keeps the newest it has applied. A payload without a number (an older host) is always applied.
  let appliedPaletteVersion = 0;
  function isStalePalette(payload) {
    if (!Number.isInteger(payload.paletteVersion)) return false;
    if (payload.paletteVersion < appliedPaletteVersion) return true;
    appliedPaletteVersion = payload.paletteVersion;
    return false;
  }

  function applyBranchColors(payload) {
    if (isStalePalette(payload)) return; // its commits are still shown; they take the tones the page has
    if (payload.branchPalette) applyBranchPalette(payload.branchPalette);
    if (payload.branchTones) window.RepositoryHistoryGraph.setBranchTones(payload.branchTones, payload.toneCount);
  }

  // Draws the loaded commits again with the tones now set, keeping the scroll position and the selection.
  function redrawLoadedHistory() {
    const history = document.getElementById('dashboardHistory');
    const content = history && history.querySelector('.history-table-content');
    const shownCommits = historyState.loadedCommits();
    if (!content || !shownCommits.length) return;
    const firstParent = getDashboardFilters(activeDashboardRepository).firstParent;
    const graphModel = window.RepositoryHistoryGraph.buildGraphModel(shownCommits, { upstream: historyState.loadedUpstream(), firstParent });
    loadedHistoryGraphModel = graphModel;
    historyGraphGeometrySignature = '';
    historyGraphWidth = graphModel.width;
    const historyRegion = history.closest('.history-region');
    if (historyRegion) historyRegion.style.setProperty('--graph-width', `${graphModel.width}px`);
    const currentRepository = getRepository(activeDashboardRepository);
    const branchCounts = currentRepository ? { ahead: currentRepository.ahead || 0, behind: currentRepository.behind || 0 } : null;
    const scrollTop = history.scrollTop;
    highlightedSegment = null;
    content.innerHTML = renderHistoryGraph(shownCommits, graphModel) + renderHistoryRows(shownCommits, 0, graphModel, firstParent, branchCounts);
    history.scrollTop = scrollTop;
    document.querySelectorAll('.history-row').forEach(row => row.classList.toggle('active', row.dataset.commit === selectedDashboardCommit));
    updateCommitCompareUI();
    scheduleFoldHistoryRefs();
  }

  // A colour setting changed. The same number of colours only changes how they look (CSS); another number gives new tones.
  function branchColorsChanged(payload) {
    if (!payload || !payload.branchPalette || isStalePalette(payload)) return;
    applyBranchPalette(payload.branchPalette);
    const maps = payload.maps || {};
    const sizeChanged = Number.isInteger(payload.toneCount) && payload.toneCount !== window.RepositoryHistoryGraph.getToneCount();
    if (maps[activeDashboardRepository]) window.RepositoryHistoryGraph.setBranchTones(maps[activeDashboardRepository], payload.toneCount);
    if (!sizeChanged) return;
    redrawLoadedHistory();
    // The commit details drew their labels and chips with the old tones.
    if (selectedDashboardCommit && selectedDashboardCommit !== WORKING_TREE) {
      if (comparisonBaseHash) loadComparison(comparisonBaseHash, selectedDashboardCommit, comparisonSource, comparisonLabels);
      else loadParentCommitDetail(selectedDashboardCommit);
    }
  }

  function renderHistoryPage(payload) {
    const history = document.getElementById('dashboardHistory');
    if (!payload || !history) return;
    // A page for another repository or an older request is ignored (the state decides).
    const accepted = historyState.acceptPage(payload, activeDashboardRepository);
    if (!accepted) return;

    applyBranchColors(payload);
    history.classList.remove('history-stale');
    history.inert = false;
    const appendError = history.querySelector('.history-append-error');
    if (appendError) appendError.remove(); // the page that failed has loaded since
    const { renderedCount, addedCommits } = accepted;
    const shownCommits = historyState.loadedCommits();
    const firstParent = getDashboardFilters(activeDashboardRepository).firstParent;
    const graphModel = window.RepositoryHistoryGraph.buildGraphModel(shownCommits, { upstream: historyState.loadedUpstream(), firstParent });
    loadedHistoryGraphModel = graphModel;
    historyGraphGeometrySignature = '';
    const historyRegion = history.closest('.history-region');
    historyGraphWidth = graphModel.width;
    if (historyRegion) historyRegion.style.setProperty('--graph-width', `${graphModel.width}px`);
    const currentRepository = getRepository(activeDashboardRepository);
    const branchCounts = currentRepository ? { ahead: currentRepository.ahead || 0, behind: currentRepository.behind || 0 } : null;
    const renderRows = (commits, firstIndex = 0) => renderHistoryRows(commits, firstIndex, graphModel, firstParent, branchCounts);

    const append = payload.offset > 0;
    // Column widths read the current layout, so they are set before the rows change: reading it
    // after writing 2000 rows forced a full layout right away (~160 ms).
    applyHistoryColumnWidths(historyColumnWidths);
    const content = history.querySelector('.history-table-content');
    if (append && content && content.querySelectorAll('.history-row').length === renderedCount) {
      // Load more adds only the new rows; the graph is redrawn once, from the rows' real heights,
      // by the geometry pass in the next frame. Re-rendering every row made each page slower.
      if (addedCommits.length) content.insertAdjacentHTML('beforeend', renderRows(addedCommits, renderedCount));
      scheduleHistoryGraphGeometry();
    } else {
      highlightedSegment = null; // a new page is drawn without a highlight; the next hover marks it again
      const rows = renderRows(shownCommits);
      const uncommitted = uncommittedRowHtml();
      uncommittedRowRendered = Boolean(uncommitted);
      history.innerHTML = uncommitted + (rows
        ? `<div class="history-table-content">${renderHistoryGraph(shownCommits, graphModel)}${rows}</div>`
        : '<div class="dashboard-empty">No commits match this view.</div>');
    }
    const viewport = historyState.takeViewport(payload);
    if (viewport) {
      const anchor = viewport.commit
        ? Array.from(history.querySelectorAll('.history-row')).find(row => row.dataset.commit === viewport.commit)
        : null;
      history.scrollTop = anchor ? Math.max(0, anchor.offsetTop - viewport.offset) : 0;
    }
    updateCommitCompareUI();
    scheduleFoldHistoryRefs();
    // Once, for repositoryManager.debug.timings: when the first history page is on screen.
    if (!historyDrawnReported && shownCommits.length) {
      historyDrawnReported = true;
      requestAnimationFrame(() => requestAnimationFrame(() => postMessage('dashboardTiming', { name: 'history drawn' })));
    }
    // After a branch switch: when its history is on screen (repositoryManager.debug.timings).
    if (branchHistoryDrawnPending && !append && shownCommits.length) {
      branchHistoryDrawnPending = false;
      requestAnimationFrame(() => requestAnimationFrame(() => postMessage('dashboardTiming', { name: 'branch history drawn' })));
    }
    // A page that does not reach past the view cannot be scrolled to its end: load the next one now.
    requestAnimationFrame(loadHistoryNearEnd);

    if (!append && payload.commits && payload.commits.length > 0) {
      const visibleHashes = new Set(shownCommits.map(commit => commit.hash));
      commitCompareSelection = comparisonRepository === activeDashboardRepository
        ? commitCompareSelection.filter(hash => visibleHashes.has(hash)).slice(0, 2)
        : [];
      const preferred = payload.commits.find(commit => commit.hash === selectedDashboardCommit) || payload.commits[0];
      updateCommitCompareUI();
      if (commitCompareSelection.length === 2) {
        loadComparison(commitCompareSelection[0], commitCompareSelection[1], 'commits');
      } else if (dashboardWorkingChanges().length && (selectedDashboardCommit === WORKING_TREE || (!commitChosen && commitCompareSelection.length === 0))) {
        selectWorkingTree();
      } else {
        loadParentCommitDetail(preferred.hash);
      }
    }
    if (!append) requestWorkingTreeSummary();
  }

  // Set when a stash was applied or popped in this repository; the next status opens its changes.
  let openWorkingTreeAfterStash = null;

  // One status request at a time per repository: a second ask while one runs asks once more afterwards.
  function requestWorkingTreeSummary() {
    if (!workingState.requestSummary(activeDashboardRepository)) return;
    postMessage('getWorkingTreeChanges', { repositoryPath: activeDashboardRepository, purpose: 'dashboard' });
  }

  function workingSummaryAnswered(repositoryPath) {
    if (workingState.summaryAnswered(repositoryPath)) requestWorkingTreeSummary();
  }

  // The active repository's uncommitted changes, without the files a confirmed discard is removing.
  function dashboardWorkingChanges() {
    return workingState.changes(activeDashboardRepository);
  }

  // The selected files in list order (the order Discard names them).
  function selectedWorkingPaths() {
    return workingState.selectedPaths(activeDashboardRepository);
  }

  // A click toggles one file; Shift adds the files from the anchor to it.
  function toggleWorkingSelection(filePath, event) {
    if (workingState.toggle(filePath, Boolean(event && event.shiftKey), activeDashboardRepository)) syncWorkingSelection();
  }

  // Files no longer changed (discarded, committed) leave the selection.
  function pruneWorkingSelection() {
    workingState.prune(activeDashboardRepository);
  }

  function checkboxHtml(checked, action, label, filePath) {
    return `<button type="button" class="change-check" role="checkbox" aria-checked="${checked}" data-action="${action}"` +
      `${filePath === undefined ? '' : ` data-path="${escapeHtml(filePath)}"`} aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"></button>`;
  }

  // The selection's checkboxes, rows and Discard bar in the Side Bar's Changes, without redrawing them.
  // The dashboard's files list only shows diffs, so the selection lives in one place.
  function syncWorkingSelection() {
    const changes = dashboardWorkingChanges();
    const selected = selectedWorkingPaths().length;
    const all = selected > 0 && selected === changes.length ? 'true' : selected ? 'mixed' : 'false';
    document.querySelectorAll('[data-action="toggleWorkingSelection"]').forEach(box => {
      const on = workingState.has(box.dataset.path);
      if (box.getAttribute('aria-checked') !== String(on)) box.setAttribute('aria-checked', String(on));
      const row = box.parentElement;
      if (row && row.classList.contains('selected') !== on) row.classList.toggle('selected', on);
    });
    const selectAll = changes.length ? checkboxHtml(all, 'toggleAllWorkingSelection', all === 'true' ? 'Clear the selection' : 'Select every changed file') : '';
    const tools = document.getElementById('sidebarChangesTools');
    if (tools && tools.innerHTML !== selectAll) tools.innerHTML = selectAll;
    const bar = document.getElementById('sidebarSelectionBar');
    if (bar) {
      const html = selected ? `<span>${selected} selected</span><button type="button" class="sidebar-selection-discard" data-action="discardWorkingSelection" title="Discard the changes to the selected files (asks first)">Discard…</button>` +
        '<button type="button" class="sidebar-selection-stash" data-action="stashWorkingSelection" title="Stash the changes to the selected files; the others stay">Stash…</button>' +
        '<button type="button" class="sidebar-selection-clear" data-action="clearWorkingSelection" title="Clear the selection" aria-label="Clear the selection">×</button>' : '';
      if (bar.innerHTML !== html) bar.innerHTML = html;
      bar.hidden = !selected;
    }
  }

  // The Side Bar draws at most this many changed files; the dashboard's list has them all.
  const SIDEBAR_CHANGES_SHOWN = 500;

  // The Side Bar's Changes, under Branches: each file opens its diff in an editor tab, so a long
  // list or a large diff needs no resizing of the dashboard. A checkbox picks it for Discard, and
  // its ↶ discards it alone.
  function renderSidebarChanges() {
    const list = document.getElementById('dashboardChanges');
    const count = document.getElementById('changesRefCount');
    if (!list) return;
    const known = workingState.isKnown(activeDashboardRepository);
    const changes = dashboardWorkingChanges();
    if (count) count.textContent = known ? String(changes.length) : '—';
    const rows = changes.slice(0, SIDEBAR_CHANGES_SHOWN).map(change => {
      const { status, state } = workingChangeStatus(change);
      const slash = change.path.replace(/\/$/, '').lastIndexOf('/');
      const name = slash >= 0 ? change.path.slice(slash + 1) : change.path;
      const folder = slash >= 0 ? change.path.slice(0, slash) : '';
      const selected = workingState.has(change.path);
      const where = change.originalPath ? `${change.originalPath} → ${change.path}` : change.path;
      const shown = selectedDashboardCommit === WORKING_TREE && selectedDashboardFile === change.path;
      return `<div class="sidebar-change-row${selected ? ' selected' : ''}${shown ? ' shown' : ''}" role="listitem">` +
        checkboxHtml(selected, 'toggleWorkingSelection', `Select ${change.path}`, change.path) +
        `<button type="button" class="sidebar-change-item status-${escapeHtml(status)}" data-action="openWorkingChange" data-path="${escapeHtml(change.path)}" title="${escapeHtml(`${where} · ${state}. Click to show the diff in the dashboard, double-click to open it in an editor tab; Ctrl or Shift+click to select`)}"${shown ? ' aria-current="true"' : ''}>` +
        `<span class="file-status-glyph">${changedFileGlyph(status)}</span><span class="sidebar-change-name">${escapeHtml(name)}</span><small>${escapeHtml(folder)}</small></button>` +
        `<button type="button" class="sidebar-change-discard" data-action="discardWorkingChange" data-path="${escapeHtml(change.path)}" title="${escapeHtml(`Discard changes to ${name}…`)}" aria-label="${escapeHtml(`Discard changes to ${change.path}`)}">↶</button></div>`;
    }).join('');
    const more = changes.length > SIDEBAR_CHANGES_SHOWN
      ? `<span class="sidebar-placeholder">${changes.length - SIDEBAR_CHANGES_SHOWN} more: see Changed files under Uncommitted changes in the dashboard</span>` : '';
    list.innerHTML = rows + more || `<span class="sidebar-placeholder">${known ? 'No uncommitted changes' : 'Loading changes…'}</span>`;
    syncWorkingSelection();
  }

  // The diff editor shows files of the working tree and of commits; a stash's new files live outside its own commit.
  function canOpenInEditor() {
    if (selectedDashboardCommit === WORKING_TREE) return true;
    return Boolean(selectedDashboardCommit && changeSummarySelection && !changeSummarySelection.local && !changeSummarySelection.stash);
  }

  function openInEditor(filePath) {
    if (!activeDashboardRepository || !filePath || !canOpenInEditor()) return;
    if (selectedDashboardCommit === WORKING_TREE) {
      postMessage('openChangeInEditor', { repositoryPath: activeDashboardRepository, path: filePath, working: true });
      return;
    }
    const file = (changeSummarySelection.files || []).find(item => item.path === filePath);
    postMessage('openChangeInEditor', { repositoryPath: activeDashboardRepository, path: filePath,
      oldPath: file && file.oldPath ? file.oldPath : undefined, base: comparisonBaseHash || null, target: selectedDashboardCommit });
  }

  function applySidebarSections() {
    document.querySelectorAll('[data-sidebar-section]').forEach(section => {
      const collapsed = collapsedSidebarSections.has(section.dataset.sidebarSection);
      section.classList.toggle('collapsed', collapsed);
      const toggle = section.querySelector('[data-action="toggleSidebarSection"]');
      if (toggle) {
        toggle.setAttribute('aria-expanded', String(!collapsed));
        const chevron = toggle.querySelector('.sidebar-section-chevron');
        if (chevron) chevron.textContent = collapsed ? '▸' : '▾';
      }
    });
  }

  function uncommittedRowHtml() {
    const changes = dashboardWorkingChanges();
    if (!changes.length) return '';
    const active = selectedDashboardCommit === WORKING_TREE;
    return `<div class="uncommitted-row${active ? ' active' : ''}" id="uncommittedRow" data-action="selectWorkingTree" role="button" tabindex="0" aria-pressed="${active}" title="Your staged and unstaged changes, not committed yet">
      <span class="uncommitted-graph"><span class="uncommitted-dot" aria-hidden="true"></span></span>
      <span class="history-message"><strong class="history-subject">Uncommitted changes</strong><span class="uncommitted-counts">${escapeHtml(workingTreeCountText(changes))}</span></span>
      <span class="history-author"></span><span class="history-date">Now</span><code class="history-hash">*</code>
    </div>`;
  }

  function updateUncommittedRow() {
    const history = document.getElementById('dashboardHistory');
    if (!history) return;
    const html = uncommittedRowHtml();
    // Nothing shown and nothing to show: leave the history alone.
    if (!html && !uncommittedRowRendered) return;
    const existing = uncommittedRowRendered ? document.getElementById('uncommittedRow') : null;
    uncommittedRowRendered = Boolean(html);
    if (existing && html) existing.outerHTML = html;
    else if (existing) existing.remove();
    else if (html) history.insertAdjacentHTML('afterbegin', html);
  }

  // The status of the active repository arrived (on load, after a refresh or a live update).
  function applyWorkingTreeSummary(payload) {
    if (payload) workingSummaryAnswered(payload.repositoryPath);
    if (!payload || payload.repositoryPath !== activeDashboardRepository) return;
    if (!workingState.isLatestStatus(payload, 'dashboard')) return;
    workingState.setStatus(payload.repositoryPath, payload.changes);
    pruneWorkingSelection();
    updateUncommittedRow();
    renderSidebarChanges();
    const hasChanges = dashboardWorkingChanges().length > 0;
    if (openWorkingTreeAfterStash === payload.repositoryPath) {
      // A stash was just applied or popped: show where its changes went.
      openWorkingTreeAfterStash = null;
      if (hasChanges) { selectWorkingTree(); return; }
    }
    if (selectedDashboardCommit === WORKING_TREE) {
      if (hasChanges) renderWorkingTreeDetail();
      else if (historyState.firstCommit()) loadParentCommitDetail(historyState.firstCommit().hash);
      else clearCommitDetail();
    } else if (hasChanges && !commitChosen && !comparisonSource && commitCompareSelection.length === 0) {
      selectWorkingTree();
    }
  }

  // `filePath`: the file to show first (one picked in the Side Bar); otherwise the first file.
  function selectWorkingTree(filePath) {
    if (!dashboardWorkingChanges().length) return;
    if (selectedDashboardCommit !== WORKING_TREE) selectedDashboardFile = filePath || null;
    resetChangeSummary();
    selectedDashboardCommit = WORKING_TREE;
    activeComparisonTarget = null;
    comparisonBaseHash = null;
    comparisonSource = null;
    comparisonLabels = null;
    commitCompareSelection = [];
    updateCommitCompareUI();
    document.querySelectorAll('.history-row').forEach(row => row.classList.remove('active'));
    updateUncommittedRow();
    saveState();
    renderWorkingTreeDetail();
  }

  // A confirmed discard: its files leave every list at once; Git's result (discardFinished, after the
  // new status) puts back any it could not discard.
  function startDiscard(payload) {
    if (!workingState.startDiscard(payload, activeDashboardRepository)) return;
    refreshWorkingViews(true);
  }

  function finishDiscard(payload) {
    const result = workingState.finishDiscard(payload);
    if (result.handled) refreshWorkingViews(result.success);
  }

  // Everything that shows the uncommitted changes, from the status already known.
  function refreshWorkingViews(keepDiff) {
    pruneWorkingSelection();
    updateUncommittedRow();
    renderSidebarChanges();
    if (selectedDashboardCommit !== WORKING_TREE) return;
    if (dashboardWorkingChanges().length) renderWorkingTreeDetail(keepDiff);
    else if (historyState.firstCommit()) loadParentCommitDetail(historyState.firstCommit().hash);
    else clearCommitDetail();
  }

  // The detail pane for the working tree: what the next commit would hold, file by file. With
  // keepDiff (files only removed), the file shown keeps its diff instead of loading it again.
  function renderWorkingTreeDetail(keepDiff) {
    const changes = dashboardWorkingChanges();
    const summary = document.getElementById('dashboardCommitSummary');
    const files = document.getElementById('dashboardChangedFiles');
    const count = document.getElementById('changedFileCount');
    // Laid out like a commit: avatar, title, what and where, the "hash" (*), then its actions.
    // Summarize changes below works on the same snapshot of the working tree a review uses.
    // A summary is of the changes as they were: when the files or their state change, it goes.
    const signature = JSON.stringify(changes.map(change => [change.path, change.staged, change.unstaged, change.untracked, change.conflicted]));
    if (changeSummarySelection && changeSummarySelection.local && changeSummarySelection.signature !== signature) {
      const key = changeSummaryKey(changeSummarySelection);
      if (!(changeSummaries.get(key) || {}).pending) changeSummaries.delete(key);
      changeSummarySelection.signature = signature;
      restoreChangeSummary();
    }
    if (!changeSummarySelection || !changeSummarySelection.local) {
      changeSummarySelection = { local: true, baseSha: null, targetSha: WORKING_TREE, files: [], signature };
      restoreChangeSummary();
    }
    if (summary) {
      const repository = getRepository(activeDashboardRepository);
      const where = repository && repository.currentBranch ? `on ${repository.currentBranch}` : 'detached HEAD';
      const head = repository && repository.currentCommit ? ` · HEAD ${shortRevision(repository.currentCommit)} → working tree` : '';
      summary.innerHTML = `<div class="commit-avatar uncommitted-avatar" aria-hidden="true">*</div><div class="commit-summary-copy"><strong>Uncommitted changes</strong><span>${escapeHtml(workingTreeCountText(changes))} · ${escapeHtml(where)}${escapeHtml(head)}</span></div><code title="Not committed yet">*</code>`;
    }
    if (count) count.textContent = String(changes.length);
    syncWorkingLayout();
    // Review changes follows the review lock; Review commit has no commit to review here.
    applyReviewLock();
    if (!files) return;
    // Picking several files for Discard is the Side Bar's Changes; this list shows their diffs.
    files.innerHTML = changes.map(change => {
      const { status, state } = workingChangeStatus(change);
      return `<button class="changed-file-item status-${escapeHtml(status)}" type="button" data-action="selectChangedFile" data-path="${escapeHtml(change.path)}" title="${escapeHtml(`${state}. Double-click to open the diff in an editor tab`)}"><span class="file-status-glyph">${changedFileGlyph(status)}</span><span class="file-path"><strong>${escapeHtml(change.path.split('/').pop())}</strong><small>${escapeHtml(change.originalPath ? `${change.originalPath} → ${change.path}` : change.path)} · ${escapeHtml(state)}</small></span><span>›</span></button>`;
    }).join('');
    const kept = selectedDashboardFile && Array.from(files.querySelectorAll('.changed-file-item')).find(item => item.dataset.path === selectedDashboardFile);
    if (kept && keepDiff) {
      kept.classList.add('active');
      markShownWorkingFile();
      return;
    }
    const first = kept || files.querySelector('.changed-file-item');
    if (first) actions.selectChangedFile(first);
  }

  // Uncommitted changes show one file's diff at a time, picked in the Side Bar's Changes.
  function showWorkingFile(filePath) {
    if (!dashboardWorkingChanges().some(change => change.path === filePath)) return;
    if (selectedDashboardCommit !== WORKING_TREE) {
      commitChosen = false;
      selectWorkingTree(filePath);
      return;
    }
    actions.selectChangedFile({ dataset: { path: filePath } });
  }

  // For uncommitted changes the Changed files column is hidden: the Side Bar's Changes is the list,
  // and the diff takes the width. A commit or a comparison still lists its files here, and so do
  // changes too many for the Side Bar to list them all.
  function syncWorkingLayout() {
    const content = document.getElementById('commitContent');
    const sidebarListsAll = dashboardWorkingChanges().length <= SIDEBAR_CHANGES_SHOWN;
    if (content) content.classList.toggle('working-tree', selectedDashboardCommit === WORKING_TREE && sidebarListsAll);
  }

  // The Side Bar row of the file whose diff is shown.
  function markShownWorkingFile() {
    const shown = selectedDashboardCommit === WORKING_TREE ? selectedDashboardFile : null;
    document.querySelectorAll('#dashboardChanges .sidebar-change-row').forEach(row => {
      const item = row.querySelector('.sidebar-change-item');
      const on = Boolean(shown && item && item.dataset.path === shown);
      if (row.classList.contains('shown') !== on) row.classList.toggle('shown', on);
      if (item && (item.getAttribute('aria-current') === 'true') !== on) {
        if (on) item.setAttribute('aria-current', 'true'); else item.removeAttribute('aria-current');
      }
    });
  }

  // Staged diff (the index) or Unstaged diff (the working tree) of the selected file.
  function requestWorkingDiff(mode) {
    const change = dashboardWorkingChanges().find(item => item.path === selectedDashboardFile);
    const modes = document.getElementById('workingDiffModes');
    if (!change) return;
    const canStaged = change.staged;
    const canUnstaged = change.unstaged || change.untracked;
    workingDiffMode = mode === 'staged' && canStaged ? 'staged' : mode === 'unstaged' && canUnstaged ? 'unstaged' : canUnstaged ? 'unstaged' : 'staged';
    if (modes) {
      modes.hidden = false;
      modes.querySelectorAll('button').forEach(button => {
        const empty = button.dataset.mode === 'staged' ? !canStaged : !canUnstaged;
        button.disabled = empty;
        button.classList.toggle('active', button.dataset.mode === workingDiffMode);
        button.setAttribute('aria-pressed', button.dataset.mode === workingDiffMode ? 'true' : 'false');
      });
    }
    postMessage('getWorkingTreePreview', { repositoryPath: activeDashboardRepository, path: change.path, mode: workingDiffMode, requestId: ++workingPreviewRequestId });
  }


  function renderRepositoryRefs(payload) {
    if (!payload || payload.repositoryPath !== activeDashboardRepository) return;
    const branches = payload.branches || [];
    const tags = payload.tags || [];
    const remotes = payload.remotes || [];
    const stashes = payload.stashes || [];
    repositoryRefs = { branches, tags, remotes, stashes };
    // A fetch, checkout, merge or branch change moved the refs: what was listed may no longer be true.
    containingBranches.clear();
    containingExpanded.clear();
    // The commit shown asks again at once: an answer still on its way is dropped with the cache, and a line
    // that stayed would say what is no longer true (the checked-out branch, a merged branch).
    const shownLine = document.querySelector('#dashboardCommitSummary .commit-summary-contained');
    if (shownLine && shownLine.dataset.commit) {
      ensureContainingBranches(shownLine.dataset.commit);
      refreshContainingLine(shownLine.dataset.commit);
    }
    const branchList = document.getElementById('dashboardBranches');
    const tagList = document.getElementById('dashboardTags');
    const remoteList = document.getElementById('dashboardRemotes');
    const stashList = document.getElementById('dashboardStashes');

    const branchCount = document.getElementById('branchRefCount');
    const tagCount = document.getElementById('tagRefCount');
    const remoteCount = document.getElementById('remoteRefCount');
    const stashCount = document.getElementById('stashRefCount');
    if (branchCount) branchCount.textContent = branches.length;
    if (tagCount) tagCount.textContent = tags.length;
    if (remoteCount) remoteCount.textContent = remotes.length;
    if (stashCount) stashCount.textContent = stashes.length;

    if (branchList) {
      const renderBranch = (branch, depth) => {
        const useOrigin = branch.hasRemote
          ? `<button class="sidebar-ref-origin-action" type="button" data-action="replaceLocalBranchFromRemote" data-branch="${escapeHtml(branch.name)}" title="Reset local branch to origin/${escapeHtml(branch.name)}">Reset to origin</button>`
          : '';
        const deleteBranch = !branch.isCurrent && !branch.isRemote
          ? `<button class="sidebar-ref-delete-action" type="button" data-action="deleteDashboardBranch" data-branch="${escapeHtml(branch.name)}" data-has-remote="${branch.hasRemote ? 'true' : 'false'}" title="Delete local branch ${escapeHtml(branch.name)}" aria-label="Delete local branch ${escapeHtml(branch.name)}">×</button>`
          : '';
        const branchActions = useOrigin || deleteBranch
          ? `<span class="sidebar-ref-actions">${useOrigin}${deleteBranch}</span>`
          : '';
        const leaf = branch.name.split('/').pop();
        // Right-click opens VS Code's own menu for the row (webview/context in package.json), which
        // also works in the Side Bar view, where the list is a copy of this one.
        const menuContext = !branch.isRemote ? ` data-vscode-context="${escapeHtml(JSON.stringify({
          webviewSection: branch.isCurrent ? 'currentBranch' : 'localBranch', repository: activeDashboardRepository,
          branch: branch.name, hasRemote: Boolean(branch.hasRemote), preventDefaultContextMenuItems: true }))}"` : '';
        const originChip = branch.hasRemote || branch.isRemote ? '<small class="ref-origin">origin</small>' : '';
        const rowTitle = branch.isRemote ? `${branch.name} is only on origin. Click to create it here and check it out` : branch.name;
        return `<div class="sidebar-ref-row branch-depth-${Math.min(depth, 6)}${deleteBranch ? ' has-delete' : ''}"${menuContext}><button class="sidebar-ref-item${branch.isCurrent ? ' current' : ''}${branch.isRemote ? ' remote-only' : ''}" type="button" data-action="selectDashboardBranch" data-branch="${escapeHtml(branch.name)}" title="${escapeHtml(rowTitle)}" aria-pressed="${branch.isCurrent ? 'true' : 'false'}"><span>⑂</span><span>${escapeHtml(leaf)}</span>${originChip}${branch.isCurrent ? '<small>HEAD</small>' : ''}</button>${branchActions}</div>`;
      };
      branchList.innerHTML = renderBranchTree(buildBranchTree(branches), 0, renderBranch) || '<span class="sidebar-placeholder">No branches</span>';
    }
    if (tagList) {
      tagList.innerHTML = tags.map(tag => `<button class="reference-detail-item" type="button" data-action="selectReference" data-revision="${escapeHtml(tag.name)}"><span>◇</span><span class="reference-detail-copy"><strong>${escapeHtml(tag.name)}</strong><small>${escapeHtml(shortRevision(tag.targetHash))}${tag.createdAt ? ` · ${escapeHtml(formatHistoryDate(tag.createdAt))}` : ''}</small></span></button>`).join('') || '<span class="sidebar-placeholder">No tags</span>';
    }
    if (remoteList) {
      remoteList.innerHTML = remotes.map(remote => `<div class="reference-detail-item" title="Fetch: ${escapeHtml(remote.fetchUrl)}&#10;Push: ${escapeHtml(remote.pushUrl)}"><span>☁</span><span class="reference-detail-copy"><strong>${escapeHtml(remote.name)}</strong><small>fetch · ${escapeHtml(remote.fetchUrl || 'not configured')}</small><small>push · ${escapeHtml(remote.pushUrl || 'not configured')}</small></span></div>`).join('') || '<span class="sidebar-placeholder">No remotes</span>';
    }
    if (stashList) {
      stashList.innerHTML = stashes.map(stash => `<button class="reference-detail-item" type="button" data-action="selectReference" data-revision="${escapeHtml(stash.ref)}"><span>▱</span><span class="reference-detail-copy"><strong>${escapeHtml(stash.ref)} · ${escapeHtml(stash.subject)}</strong><small>${escapeHtml(formatHistoryDate(stash.createdAt))}</small></span></button>`).join('') || '<span class="sidebar-placeholder">No stashes</span>';
    }
    updateSelectedBranchUI();
    populateBranchCompareSelects(document.getElementById('compareBaseBranch'), document.getElementById('compareTargetBranch'));
  }

  function updateSelectedBranchUI(revision) {
    const currentBranch = (repositoryRefs.branches || []).find(branch => branch.isCurrent);
    const selectedRevision = revision || (currentBranch ? currentBranch.name : '');
    document.querySelectorAll('#dashboardBranches .sidebar-ref-item').forEach(item => {
      const selected = item.dataset.branch === selectedRevision;
      item.classList.toggle('selected', selected);
      item.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  function clearCommitDetail() {
    selectedDashboardFile = null;
    const summary = document.getElementById('dashboardCommitSummary');
    const files = document.getElementById('dashboardChangedFiles');
    const diff = document.getElementById('dashboardDiff');
    if (summary) summary.innerHTML = '<div class="detail-placeholder">Select a commit to inspect its changed files and diff.</div>';
    if (files) files.innerHTML = '';
    if (diff) diff.innerHTML = '<span class="diff-placeholder">Select a changed file to load its patch.</span>';
    const count = document.getElementById('changedFileCount');
    if (count) count.textContent = '0';
    clearFileListTools();
    syncWorkingLayout();
    markShownWorkingFile();
  }

  function showCommitDetailLoading() {
    const summary = document.getElementById('dashboardCommitSummary');
    const files = document.getElementById('dashboardChangedFiles');
    const diff = document.getElementById('dashboardDiff');
    if (summary) summary.innerHTML = '<div class="dashboard-loading">Loading commit detail…</div>';
    if (files) files.innerHTML = '';
    if (diff) diff.innerHTML = '<span class="diff-placeholder">Select a changed file to load its patch.</span>';
    clearFileListTools();
  }

  // Nothing is open until a file is picked.
  function clearFileListTools() {
    const openButton = document.getElementById('openDiffInEditorButton');
    if (openButton) openButton.hidden = true;
  }

  function changedFileGlyph(status) {
    const glyphs = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R', copied: 'C', 'type-changed': 'T', unmerged: '!', unknown: '?' };
    return glyphs[status] || '?';
  }

  // Which branches contain the shown commit (plan 19). One entry per repository and commit: loading (with the
  // id of the request in flight), done, or error. It doubles as the cache, and is dropped when the refs change.
  const containingBranches = new Map();
  const containingExpanded = new Set();
  const CONTAINING_LIMIT = 12;
  const CONTAINING_GAP = 4;
  const CONTAINING_MORE_WIDTH = 30;
  let containingRequestId = 0;

  function containingKey(hash, repositoryPath) {
    return `${repositoryPath === undefined ? activeDashboardRepository : repositoryPath}\n${hash}`;
  }

  // Posts getCommitBranches unless the answer is cached or already on its way. An error is asked again.
  function ensureContainingBranches(hash) {
    if (!hash || hash === WORKING_TREE || !activeDashboardRepository) return;
    const key = containingKey(hash);
    const entry = containingBranches.get(key);
    if (entry && entry.status !== 'error') return;
    containingRequestId += 1;
    containingBranches.set(key, { status: 'loading', requestId: containingRequestId });
    postMessage('getCommitBranches', { repositoryPath: activeDashboardRepository, commitHash: hash, requestId: containingRequestId });
  }

  // Beside getCommitDetail, so the details never wait for it. A name (a compared branch) is asked for once
  // the details say which commit it is.
  function requestContainingBranches(hash) {
    if (/^[0-9a-f]{4,64}$/i.test(hash || '')) ensureContainingBranches(hash);
  }

  function containingBranchesHtml(hash) {
    const key = containingKey(hash);
    const entry = containingBranches.get(key);
    if (!entry || entry.status === 'loading') return '<span class="contained-note" role="status">Finding branches…</span>';
    if (entry.status === 'error') return '<span class="contained-note contained-error" role="status">Could not list the branches</span>';
    const branches = entry.branches;
    if (!branches.length) return '<span class="contained-note">Not on any branch</span>';
    const all = containingExpanded.has(key);
    const shown = all ? branches : branches.slice(0, CONTAINING_LIMIT);
    const chips = shown.map(branch => {
      // Every chip takes the tone its line has in the graph, the checked-out branch included.
      const bare = branch.kind === 'remote' ? branch.name.slice(branch.name.indexOf('/') + 1) : branch.name;
      const tone = window.RepositoryHistoryGraph.toneFor(bare);
      const title = branch.current ? `${branch.name} is checked out`
        : branch.onOrigin ? `${branch.name} and origin/${branch.name} contain this commit`
          : `${branch.name} contains this commit`;
      // The same pill as a history label: a cloud for origin, a monitor for this machine, no "origin" text.
      const cloud = branch.onOrigin || branch.kind === 'remote' ? REF_ICON_CLOUD : '';
      const monitor = branch.kind === 'remote' ? '' : REF_ICON_LOCAL;
      return `<span class="contained-chip ref-tone graph-lane-${tone}${branch.current ? ' contained-current' : ''}" data-ref-name="${escapeHtml(branch.name)}" title="${escapeHtml(title)}">${cloud}${monitor}<span class="ref-name">${escapeHtml(branch.name)}</span></span>`;
    }).join('');
    // The chips that do not fit the line fold into this button (foldContainingLine); it shows them all in place.
    const hidden = branches.length - shown.length;
    const button = all ? ''
      : `<button type="button" class="link-button contained-more" data-action="showAllContainingBranches" data-commit="${escapeHtml(hash)}"${hidden > 0 ? '' : ' hidden'}>${hidden > 0 ? `+${hidden}` : ''}</button>`;
    return `<span class="contained-label">Contained in ${branches.length} ${branches.length === 1 ? 'branch' : 'branches'}</span>${chips}${button}`;
  }

  // One non-wrapping line: the chips that do not fit fold into "+N" (visibleRefCount, as the history labels do). The
  // button counts the folded chips and those past the limit; its title names them. An expanded line wraps and shows all.
  function foldContainingLine(line) {
    if (!line) return;
    const hash = line.dataset.commit;
    const button = line.querySelector('.contained-more');
    const chips = Array.from(line.querySelectorAll('.contained-chip'));
    const entry = containingBranches.get(containingKey(hash));
    const all = containingExpanded.has(containingKey(hash));
    line.classList.toggle('contained-expanded', all);
    chips.forEach(chip => chip.classList.remove('ref-folded'));
    if (!button || all || !entry || entry.status !== 'done') return;
    const beyond = entry.branches.slice(CONTAINING_LIMIT).map(branch => branch.name);
    // Measured with every chip shown and the button out of the way.
    button.hidden = true;
    const label = line.querySelector('.contained-label');
    const budget = line.clientWidth - (label ? label.offsetWidth + CONTAINING_GAP : 0);
    // Chips past the limit are not drawn: each counts as one that never fits, so the button keeps its room.
    const widths = chips.map(chip => chip.offsetWidth).concat(beyond.map(() => budget + 1));
    let fits = Math.min(chips.length, window.RepositoryHistoryGraph.visibleRefCount(widths, budget, widths.length, CONTAINING_GAP, CONTAINING_MORE_WIDTH));
    const apply = () => {
      chips.forEach((chip, index) => chip.classList.toggle('ref-folded', index >= fits));
      const names = chips.slice(fits).map(chip => chip.dataset.refName).concat(beyond);
      button.hidden = names.length === 0;
      button.textContent = names.length ? `+${names.length}` : '';
      button.title = names.join(', ');
      if (names.length) button.setAttribute('aria-label', `Show ${names.length} more ${names.length === 1 ? 'branch' : 'branches'}: ${names.join(', ')}`);
      else button.removeAttribute('aria-label');
    };
    apply();
    // The estimate keeps one chip and assumes the button's width; with a wider font the line can still stick out, so
    // fold one more chip at a time until it fits (down to none: the count and the button always stay).
    while (fits > 0 && line.scrollWidth > line.clientWidth) {
      fits -= 1;
      apply();
    }
  }

  function refreshContainingLine(hash) {
    document.querySelectorAll('#dashboardCommitSummary .commit-summary-contained').forEach(line => {
      if (line.dataset.commit !== hash) return;
      line.innerHTML = containingBranchesHtml(hash);
      foldContainingLine(line);
    });
  }

  function containingBranchesLoaded(payload) {
    if (!payload || typeof payload.commitHash !== 'string') return;
    const key = containingKey(payload.commitHash, payload.repositoryPath);
    const entry = containingBranches.get(key);
    // Only the latest request for this commit counts: an older one, or one from before the refs changed, is dropped.
    if (!entry || entry.status !== 'loading' || entry.requestId !== payload.requestId) return;
    containingBranches.set(key, payload.error
      ? { status: 'error' }
      : { status: 'done', branches: Array.isArray(payload.branches) ? payload.branches : [] });
    if (payload.repositoryPath === activeDashboardRepository) refreshContainingLine(payload.commitHash);
  }

  // The details' labels come from `git show`, which names a branch without its ref path, so they arrive as kind 'other':
  // an origin/ name is a remote branch, a name in the branch list is a local one, anything else (a stash) stays as it is.
  function classifyDetailRefs(refs) {
    const local = new Set(((repositoryRefs && repositoryRefs.branches) || []).filter(branch => !branch.isRemote).map(branch => branch.name));
    return (refs || []).map(ref => {
      if (!ref || ref.kind !== 'other') return ref;
      if (ref.name.startsWith('origin/')) return Object.assign({}, ref, { kind: 'remote-branch' });
      return local.has(ref.name) ? Object.assign({}, ref, { kind: 'local-branch' }) : ref;
    });
  }

  function renderCommitDetail(payload) {
    if (!payload || payload.repositoryPath !== activeDashboardRepository || !payload.detail) return;
    const detail = payload.detail;
    const expectedTarget = activeComparisonTarget || selectedDashboardCommit;
    if (payload.targetRevision !== expectedTarget && detail.hash !== expectedTarget) return;
    selectedDashboardCommit = detail.hash;
    activeComparisonTarget = detail.hash;
    syncWorkingLayout();
    markShownWorkingFile();
    comparisonBaseHash = detail.comparisonBaseHash || null;
    resetChangeSummary();
    changeSummarySelection = { baseSha: comparisonBaseHash, targetSha: detail.hash, files: detail.files || [],
      stash: Boolean(detail.stash) && detail.comparisonMode === 'parent' };
    applyReviewLock(); // Review commit has something to review
    restoreChangeSummary();
    const summary = document.getElementById('dashboardCommitSummary');
    const files = document.getElementById('dashboardChangedFiles');
    const count = document.getElementById('changedFileCount');
    if (summary) {
      ensureContainingBranches(detail.hash);
      // The same outlined pills as the history, each toned by its own branch name (a detached HEAD has tone 0).
      const refs = renderHistoryRefs(classifyDetailRefs(detail.refs), false, refToneOf, null, false);
      const initials = (detail.authorName || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part.charAt(0)).join('').toUpperCase();
      const comparisonText = detail.comparisonBaseHash
        ? `${detail.comparisonMode === 'parent' ? 'Parent' : 'Compare'} ${escapeHtml(shortRevision(detail.comparisonBaseHash))} → ${escapeHtml(detail.shortHash)}`
        : `Root commit → ${escapeHtml(detail.shortHash)}`;
      // A stash reads as one: its own message, which stash it is and the branch it was made on.
      const stash = detail.stash;
      const title = stash ? stash.message || detail.subject : detail.subject;
      const who = stash ? `Stash ${stash.ref}${stash.branch ? ` · on ${stash.branch}` : ''}` : detail.authorName;
      const avatar = stash ? '<div class="commit-avatar stash-avatar" aria-hidden="true">▱</div>' : `<div class="commit-avatar">${escapeHtml(initials)}</div>`;
      summary.innerHTML = `${avatar}<div class="commit-summary-copy"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(who)} · ${escapeHtml(formatHistoryDate(detail.authoredAt))} · ${comparisonText}</span>${detail.body && detail.body !== detail.subject ? `<p>${escapeHtml(detail.body)}</p>` : ''}</div><code>${escapeHtml(detail.shortHash)}</code><div class="commit-summary-labels"><div class="commit-summary-refs history-refs">${refs}</div><div class="commit-summary-contained" data-commit="${escapeHtml(detail.hash)}">${containingBranchesHtml(detail.hash)}</div></div>`;
      foldContainingLine(summary.querySelector('.commit-summary-contained'));
    }
    if (count) count.textContent = String((detail.files || []).length);
    if (files) {
      files.innerHTML = (detail.files || []).map(file => `<button class="changed-file-item status-${escapeHtml(file.status)}" type="button" data-action="selectChangedFile" data-path="${escapeHtml(file.path)}"><span class="file-status-glyph">${changedFileGlyph(file.status)}</span><span class="file-path"><strong>${escapeHtml(file.path.split('/').pop())}</strong><small>${escapeHtml(file.oldPath ? `${file.oldPath} → ${file.path}` : file.path)}</small></span><span>›</span></button>`).join('') || '<div class="dashboard-empty">No changed files.</div>';
      const jumpFile = pendingEvidenceJump && (detail.files || []).find(file =>
        file.path === pendingEvidenceJump.path || file.oldPath === pendingEvidenceJump.path);
      const firstFile = jumpFile
        ? Array.from(files.querySelectorAll('.changed-file-item')).find(item => item.dataset.path === jumpFile.path)
        : files.querySelector('.changed-file-item');
      if (!jumpFile) pendingEvidenceJump = null;
      if (firstFile) actions.selectChangedFile(firstFile);
    }
  }

  function renderFileDiff(payload) {
    if (!payload || payload.repositoryPath !== activeDashboardRepository || payload.commitHash !== selectedDashboardCommit || payload.path !== selectedDashboardFile) return;
    const diff = document.getElementById('dashboardDiff');
    const truncated = document.getElementById('diffTruncated');
    if (!diff) return;
    diff.innerHTML = renderPatchLines(payload.patch);
    if (truncated) truncated.textContent = payload.truncated ? 'Patch truncated at 1 MiB' : '';
    highlightEvidenceLine();
  }

  function renderDashboardError(payload) {
    if (payload && payload.request === 'getWorkingTreeChanges') {
      // The status could not be read: say so rather than keep showing the last one as current.
      workingSummaryAnswered(payload.repositoryPath);
      if (payload.repositoryPath !== activeDashboardRepository) return;
      workingState.setStatus(payload.repositoryPath, []);
      updateUncommittedRow();
      if (selectedDashboardCommit === WORKING_TREE) {
        const summary = document.getElementById('dashboardCommitSummary');
        if (summary) summary.innerHTML = `<div class="dashboard-error">Cannot read the local changes: ${escapeHtml(payload.message)}</div>`;
      }
      return;
    }
    if (!payload || payload.repositoryPath !== activeDashboardRepository) return;
    const history = document.getElementById('dashboardHistory');
    if (payload.request === 'getHistory' && history) {
      const appending = historyState.failPage();
      history.classList.remove('history-stale');
      history.inert = false;
      // A next page that failed keeps the rows already shown, with a way to ask for it again
      // (scrolling near the end asks again too).
      if (appending && history.querySelector('.history-row')) {
        const previous = history.querySelector('.history-append-error');
        if (previous) previous.remove();
        history.insertAdjacentHTML('beforeend', `<div class="dashboard-error history-append-error" role="alert">${escapeHtml(payload.message)} <button type="button" class="link-button" data-action="loadMoreHistory">Retry</button></div>`);
        return;
      }
      { uncommittedRowRendered = false; history.innerHTML = `<div class="dashboard-error">${escapeHtml(payload.message)}</div>`; }
      return;
    }
    const target = payload.request === 'getCommitDetail'
      ? document.getElementById('dashboardCommitSummary')
      : payload.request === 'getFileDiff'
        ? document.getElementById('dashboardDiff')
        : null;
    if (target) target.innerHTML = `<div class="dashboard-error">${escapeHtml(payload.message)}</div>`;
  }

  // Ripple effect for buttons
  document.body.addEventListener('mousedown', function (e) {
    const btn = e.target.closest('.btn');
    if (!btn) return;
    const ripple = document.createElement('span');
    ripple.className = 'btn-ripple';
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2;
    ripple.style.width = ripple.style.height = size + 'px';
    ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
    ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
    btn.appendChild(ripple);
    ripple.addEventListener('animationend', function () { ripple.remove(); });
  });

  // Event delegation - handle all clicks
  document.body.addEventListener('click', function (e) {
    if (!e.target.closest('#historyContextMenu, #historyBranchMenu, #changesContextMenu')) hideHistoryContextMenu();
    if (!e.target.closest('#reviewBranchMenu, #reviewBranchMenuButton')) hideReviewBranchMenu(false);
    if (!e.target.closest('#copilotSettingsMenu, #copilotSettingsButton')) hideCopilotSettingsMenu(false);
    if (!e.target.closest('#summaryModelMenu, #summaryModelButton')) hideSummaryModelMenu(false);
    const moreItem = e.target.closest('#dashboardMoreMenu [data-action]');
    if (!e.target.closest('#dashboardMoreMenu, #dashboardMoreButton')) hideDashboardMoreMenu(false);
    else if (moreItem && moreItem.dataset.action !== 'toggleIncludeRemotes' && moreItem.dataset.action !== 'toggleFirstParent') hideDashboardMoreMenu(false);
    let el = e.target;

    // Walk up the DOM tree to find element with data-action
    while (el && el !== document.body) {
      if (el.dataset && el.dataset.action) {
        const action = el.dataset.action;
        if (actions[action]) {
          e.preventDefault();
          actions[action](el, e);
        }
        return;
      }
      el = el.parentElement;
    }
  });

  document.body.addEventListener('contextmenu', function (e) {
    const changesElement = e.target.closest('#uncommittedRow, #dashboardChangedFiles .changed-file-item') || workingDiffTarget(e.target);
    if (changesElement) {
      if (showChangesContextMenu(changesElement, e.clientX, e.clientY)) e.preventDefault();
      return;
    }
    const labelElement = e.target.closest('.history-ref[data-target]');
    if (labelElement) {
      if (showBranchLabelMenu(labelElement, e.clientX, e.clientY)) e.preventDefault();
      return;
    }
    const commitElement = e.target.closest('.history-row, .graph-node-control[data-commit]');
    if (!commitElement) {
      hideHistoryContextMenu();
      return;
    }
    if (showHistoryContextMenu(commitElement, e.clientX, e.clientY)) e.preventDefault();
  });
  window.addEventListener('scroll', hideHistoryContextMenu, true);
  window.addEventListener('blur', hideHistoryContextMenu);
  // The menu is placed under its button once: scrolling or resizing would leave it behind.
  // Scrolling inside the Model menu (a long list) keeps it open.
  window.addEventListener('scroll', (e) => {
    hideReviewBranchMenu(false); hideCopilotSettingsMenu(false); hideDashboardMoreMenu(false);
    if (!(e.target && e.target.id === 'summaryModelMenu')) hideSummaryModelMenu(false);
  }, true);
  window.addEventListener('resize', () => { hideReviewBranchMenu(false); hideCopilotSettingsMenu(false); hideSummaryModelMenu(false); hideDashboardMoreMenu(false); });
  document.body.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      hideHistoryContextMenu();
      hideReviewBranchMenu(true);
      hideCopilotSettingsMenu(true);
      hideSummaryModelMenu(true);
      hideDashboardMoreMenu(true);
    }
    moveInSummaryModelMenu(e);
    const changesKeyTarget = (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) &&
      (e.target.closest('#uncommittedRow, #dashboardChangedFiles .changed-file-item') || workingDiffTarget(e.target));
    if (changesKeyTarget) {
      e.preventDefault();
      const rect = changesKeyTarget.getBoundingClientRect();
      showChangesContextMenu(changesKeyTarget, rect.left + 10, rect.top + 10);
    } else if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && e.target.closest('.history-ref[data-target]')) {
      e.preventDefault();
      const label = e.target.closest('.history-ref[data-target]');
      const rect = label.getBoundingClientRect();
      showBranchLabelMenu(label, rect.left + 10, rect.bottom);
    } else if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && e.target.closest('.history-row')) {
      e.preventDefault();
      const rect = e.target.getBoundingClientRect();
      showHistoryContextMenu(e.target.closest('.history-row'), rect.left + 10, rect.top + 10);
    }
  });

  // Drag a branch label onto another: a small menu offers what fits the pair. A drop alone runs nothing.
  let draggedBranchLabel = null;
  const labelEnds = label => ({ name: label.dataset.target, kind: label.dataset.kind, current: label.dataset.current === 'true' });
  const clearBranchDrag = () => {
    document.querySelectorAll('.history-ref.drop-target, .history-ref.dragging').forEach(item => item.classList.remove('drop-target', 'dragging'));
    draggedBranchLabel = null;
  };
  document.body.addEventListener('dragstart', function (e) {
    const label = e.target.closest && e.target.closest('.history-ref[data-target]');
    if (!label) return;
    draggedBranchLabel = label;
    label.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'link';
      try { e.dataTransfer.setData('text/plain', label.dataset.target); } catch (error) { /* the pair is read from the labels */ }
    }
  });
  document.body.addEventListener('dragover', function (e) {
    const label = e.target.closest && e.target.closest('.history-ref[data-target]');
    if (!draggedBranchLabel || !label || label === draggedBranchLabel) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'link';
    label.classList.add('drop-target');
  });
  document.body.addEventListener('dragleave', function (e) {
    const label = e.target.closest && e.target.closest('.history-ref[data-target]');
    if (label) label.classList.remove('drop-target');
  });
  document.body.addEventListener('drop', function (e) {
    const label = e.target.closest && e.target.closest('.history-ref[data-target]');
    const source = draggedBranchLabel;
    clearBranchDrag();
    if (!label || !source || label === source) return;
    e.preventDefault();
    showBranchDropMenu(labelEnds(source), labelEnds(label), e.clientX, e.clientY);
  });
  document.body.addEventListener('dragend', clearBranchDrag);

  document.body.addEventListener('dblclick', function (e) {
    // A changed file in the dashboard: its diff in an editor tab, where it has room.
    const changedFile = e.target.closest('#dashboardChangedFiles .changed-file-item, #dashboardChanges .sidebar-change-item');
    if (changedFile && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      openInEditor(changedFile.dataset.path);
      return;
    }
    const branchRef = e.target.closest('.history-ref[data-branch]');
    if (!branchRef) return;
    e.preventDefault();
    e.stopPropagation();
    requestBranchCheckout(branchRef.dataset.branch);
  });

  // The Uncommitted changes row is a div (it holds no button of its own): Enter and Space open it.
  document.body.addEventListener('keydown', function (e) {
    const row = e.target.closest && e.target.closest('#uncommittedRow');
    if (!row || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    actions.selectWorkingTree();
  });

  document.body.addEventListener('keydown', function (e) {
    const graphNode = e.target.closest && e.target.closest('.graph-node-control');
    if (!graphNode || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    toggleCommitCompareNode(graphNode.dataset.commit);
  });

  // The repository and branch list is shown in VS Code's Side Bar, not in this tab. The dashboard
  // still renders it (hidden here) and owns its state; it sends a copy to the Side Bar after every
  // change and runs the Side Bar's clicks on its own elements, through the same handlers.
  const dashboardSidebar = document.querySelector('.dashboard-shell .dashboard-sidebar');
  // An element's key names what it does (its action and data), so it stays valid across refreshes.
  const mirrorKey = element => JSON.stringify(Object.keys(element.dataset).filter(name => name !== 'mirrorKey').sort()
    .map(name => [name, element.dataset[name]]));
  let sidebarPublishPending = false;
  let lastSidebarSignature;
  let lastSidebarChanges;
  // The list as the Side Bar would show it. A rebuilt row can carry the same attributes in another
  // order (the key is added after the others), which is not a change, so they are sorted here.
  function sidebarSignature() {
    const copy = dashboardSidebar.cloneNode(true);
    copy.querySelectorAll('*').forEach(element => {
      const attributes = Array.from(element.attributes).sort((a, b) => (a.name < b.name ? -1 : 1));
      attributes.forEach(attribute => element.removeAttribute(attribute.name));
      attributes.forEach(attribute => element.setAttribute(attribute.name, attribute.value));
    });
    return copy.innerHTML;
  }
  // A new Side Bar view starts empty, so the host's request posts even an unchanged copy.
  function publishSidebar(force) {
    sidebarPublishPending = false;
    if (!dashboardSidebar) return;
    dashboardSidebar.querySelectorAll('[data-action]').forEach(element => {
      const key = mirrorKey(element);
      if (element.dataset.mirrorKey !== key) element.dataset.mirrorKey = key;
    });
    // The number of uncommitted changes becomes the Activity Bar icon's badge.
    const changes = workingState.count(activeDashboardRepository);
    const html = dashboardSidebar.innerHTML;
    const signature = sidebarSignature();
    if (force !== true && signature === lastSidebarSignature && changes === lastSidebarChanges) return;
    lastSidebarSignature = signature;
    lastSidebarChanges = changes;
    postMessage('sidebarSnapshot', { html, changes });
  }
  // After the changes of the current task, not at the next frame: a dashboard behind another
  // editor tab is not painted, and the Side Bar must not wait for it to be.
  function scheduleSidebarPublish() {
    if (sidebarPublishPending) return;
    sidebarPublishPending = true;
    queueMicrotask(() => publishSidebar());
  }
  if (dashboardSidebar && typeof MutationObserver === 'function') {
    new MutationObserver(records => {
      // Writing the keys is itself a change; only other changes need a new copy.
      if (records.some(record => record.attributeName !== 'data-mirror-key')) scheduleSidebarPublish();
    }).observe(dashboardSidebar, { subtree: true, childList: true, characterData: true, attributes: true });
  }
  function runSidebarAction(payload) {
    if (!dashboardSidebar || !payload || typeof payload.key !== 'string') return;
    const target = Array.from(dashboardSidebar.querySelectorAll('[data-action]')).find(element => mirrorKey(element) === payload.key);
    // A click from an older copy whose item is gone (or now disabled) does nothing.
    if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
    // The keys held with the click: Ctrl/Cmd and Shift pick changed files, as in this page.
    const keys = { bubbles: true, cancelable: true, ctrlKey: payload.ctrlKey === true, metaKey: payload.metaKey === true, shiftKey: payload.shiftKey === true };
    target.dispatchEvent(new MouseEvent(payload.event === 'dblclick' ? 'dblclick' : 'click', keys));
  }

  // Handle messages from extension
  window.addEventListener('message', event => {
    const message = event.data;
    if (!message || !message.type) return;

    try {
      switch (message.type) {
        case 'summaryModelsLoaded': {
          const models = Array.isArray(message.payload?.models) ? message.payload.models : [];
          summaryModels = models.filter(model => model && typeof model.id === 'string' && typeof model.name === 'string');
          // Pins of models Copilot no longer offers are kept (the model may come back), not shown.
          if (Array.isArray(message.payload?.pinned)) pinnedModelIds = message.payload.pinned.filter(id => typeof id === 'string');
          // A chosen model Copilot does not offer now falls back to Default here, but stays saved:
          // it may be back once Copilot is signed in again.
          if (selectedSummaryModelId && !summaryModels.some(model => model.id === selectedSummaryModelId)) {
            cancelPendingChangeSummary();
            selectedSummaryModelId = '';
            selectedSummaryModelName = '';
            publishReviewContext();
          }
          summaryModelsState = 'loaded';
          renderSummaryModelMenu();
          restoreChangeSummary();
          break;
        }
        case 'summaryModelsError': {
          // Opening the menu again retries.
          summaryModelsState = 'idle';
          renderSummaryModelMenu();
          document.getElementById('changeSummaryStatus').textContent = message.payload?.message || 'Unable to load models.';
          syncChangeSummaryArea();
          break;
        }
        case 'changeSummaryProgress':
        case 'changeSummaryLoaded':
        case 'changeSummaryError': {
          const payload = message.payload;
          const entry = Array.from(changeSummaries.entries()).find(([, record]) =>
            record.requestId === payload?.requestId && record.repositoryPath === payload.repositoryPath);
          if (!entry || !entry[1].pending) break;
          const [key, record] = entry;
          if (message.type === 'changeSummaryProgress') {
            record.status = payload.status;
          } else {
            record.pending = false;
            if (activeChangeSummaryKey === key) activeChangeSummaryKey = null;
            if (message.type === 'changeSummaryLoaded') {
              record.summary = payload.summary;
              record.model = payload.model;
              record.status = `Completed · ${payload.model}`;
            } else {
              record.status = payload.message;
            }
          }
          if (isCurrentChangeSummary(payload)) {
            if (record.summary) renderChangeSummary(payload);
            else restoreChangeSummary();
          }
          break;
        }
        case 'workingTreeChangesLoaded':
          if (message.payload && message.payload.purpose === 'dashboard') applyWorkingTreeSummary(message.payload);
          else if (workingState.isLatestStatus(message.payload, 'dialog')) renderWorkingTreeChanges(message.payload);
          break;

        case 'discardStarted':
          startDiscard(message.payload);
          break;

        case 'discardFinished':
          finishDiscard(message.payload);
          break;

        case 'workingTreePreviewLoaded': {
          const payload = message.payload;
          if (payload.requestId === workingPreviewRequestId && selectedDashboardCommit === WORKING_TREE && payload.path === selectedDashboardFile) {
            const dashboardDiff = document.getElementById('dashboardDiff');
            const dashboardTruncated = document.getElementById('diffTruncated');
            if (dashboardDiff) {
              dashboardDiff.dataset.workingPath = payload.path;
              dashboardDiff.innerHTML = payload.patch ? renderPatchLines(payload.patch) : '<span class="diff-placeholder">No changes in this view.</span>';
            }
            if (dashboardTruncated) dashboardTruncated.textContent = payload.truncated ? 'Patch truncated at 1 MiB' : '';
            break;
          }
          if (!isCurrentWorkingTreePreview(payload)) break;
          const diff = document.getElementById('commitPreviewDiff');
          const truncated = document.getElementById('commitPreviewTruncated');
          if (diff) diff.innerHTML = payload.patch
            ? renderPatchLines(payload.patch)
            : '<span class="diff-placeholder">No changes in this view.</span>';
          if (truncated) truncated.textContent = payload.truncated ? 'Patch truncated at 1 MiB' : '';
          break;
        }

        case 'workingTreePreviewError': {
          const payload = message.payload;
          if (payload.requestId === workingPreviewRequestId && selectedDashboardCommit === WORKING_TREE) {
            const dashboardDiff = document.getElementById('dashboardDiff');
            if (dashboardDiff) dashboardDiff.innerHTML = '<span class="dashboard-error">' + escapeHtml(payload.message) + '</span>';
            break;
          }
          if (!isCurrentWorkingTreePreview(payload)) break;
          const diff = document.getElementById('commitPreviewDiff');
          if (diff) diff.innerHTML = '<span class="dashboard-error">' + escapeHtml(payload.message) + '</span>';
          break;
        }

        case 'commitMessageProgress':
          if (commitDialog.isMessage(message.payload.requestId)) setCommitMessageStatus(message.payload.message || '');
          break;

        case 'commitMessageFailed':
          if (commitDialog.isMessage(message.payload.requestId)) endCommitMessageRequest(message.payload.message || 'Could not write a message.');
          break;

        case 'commitMessageGenerated': {
          const payload = message.payload;
          // Only into the dialog it was asked from, still open on the same repository.
          const dialog = document.getElementById('commitChangesModal');
          const dialogRepository = document.getElementById('commitChangesRepositoryPath');
          if (!commitDialog.isMessage(payload.requestId) || !dialog || !dialog.classList.contains('active')
            || !dialogRepository || dialogRepository.value !== payload.repositoryPath) break;
          const draft = document.getElementById('commitMessage');
          // Your own draft is kept for Undo, not lost.
          const previousMessage = commitDialog.messageWritten(payload.message, draft ? draft.value : null);
          if (draft) draft.value = payload.message;
          endCommitMessageRequest();
          // "Written by Claude Haiku 4.5, following AGENTS.md and commitlint.config.js. Check it before committing."
          const sources = (payload.convention || []).filter(source => typeof source === 'string');
          const convention = sources.length
            ? `following ${sources.length > 1 ? `${sources.slice(0, -1).join(', ')} and ${sources.at(-1)}` : sources[0]}`
            : 'in Conventional Commits style, as this repository names no commit convention';
          const omittedCount = (payload.omitted || []).length;
          const omitted = omittedCount === 1 ? ' 1 file was too large to send, so Copilot saw only its name.'
            : omittedCount > 1 ? ` ${omittedCount} files were too large to send, so Copilot saw only their names.` : '';
          setCommitMessageStatus(`Written by ${escapeHtml(payload.model || 'Copilot')}, ${escapeHtml(convention)}.${escapeHtml(omitted)} Check it before committing.` +
            (previousMessage !== null ? ' <button type="button" class="link-button" data-action="undoCommitMessage">Undo</button>' : ''), true);
          break;
        }

        case 'commitFilesResult': {
          const repositoryPath = document.getElementById('commitChangesRepositoryPath');
          if (!repositoryPath || repositoryPath.value !== message.payload.repositoryPath) break;
          const result = document.getElementById('commitChangesResult');
          const commitButton = document.getElementById('commitSelectedFilesButton');
          if (result) result.textContent = message.payload.message || '';
          if (commitButton) commitButton.disabled = false;
          if (message.payload.success) {
            // A message still being written was for the changes just committed.
            if (commitDialog.messageRequest()) { postMessage('cancelCommitMessage', {}); endCommitMessageRequest(''); }
            commitDialog.committed();
            const draft = document.getElementById('commitMessage');
            if (draft) draft.value = '';
            document.getElementById('commitChangesModal').classList.remove('active');
          }
          break;
        }

        // The Repository Review tab's progress or result, for the Review button.
        case 'reviewStatus':
          reviewStatus = message.payload || { state: 'idle' };
          applyReviewLock();
          break;

        // Evidence of a diff review: the comparison it reviewed, with the cited line highlighted.
        case 'showReviewEvidence': {
          const payload = message.payload || {};
          if (payload.folder !== currentWorkspaceFolder() || payload.repositoryPath !== activeDashboardRepository) break;
          pendingEvidenceJump = { path: payload.path, side: payload.side, line: payload.line };
          commitCompareSelection = [];
          updateCommitCompareUI();
          loadComparison(payload.baseSha, payload.targetSha, 'review');
          break;
        }

        case 'pendingOperationLoaded': {
          const payload = message.payload || {};
          pendingOperations[payload.repositoryPath] = payload.operation || null;
          const menu = document.getElementById('historyContextMenu');
          if (menu && !menu.hidden && payload.repositoryPath === activeDashboardRepository) {
            applyHistoryMenuOperation();
            positionHistoryContextMenu();
          }
          break;
        }

        case 'workspaceFolderChanged': {
          // Paths such as '.' now point into a different folder: forget everything tied to the old one.
          repositoryData = (message.payload && message.payload.repositories) || [];
          repositoryDataAt = Date.now();
          showWorkspaceFolder(message.payload && message.payload.folder);
          historyState.clearFilters();
          Object.keys(pendingOperations).forEach(key => delete pendingOperations[key]);
          cancelPendingChangeSummary();
          changeSummaries.clear();
          activeDashboardRepository = null;
          if (repositoryData.length > 0) {
            activateDashboardRepository(repositoryData[0].path);
          } else {
            historyState.clearCommits();
            clearCommitDetail();
            const history = document.getElementById('dashboardHistory');
            if (history) { uncommittedRowRendered = false; history.innerHTML = '<div class="dashboard-empty">No Git repository in this folder.</div>'; }
            saveState();
          }
          renderRepositorySwitcher();
          break;
        }

        case 'updateSubmodules': {
          repositoryData = message.payload.submodules;
          repositoryDataAt = Date.now();
          saveState();
          updateRepositoryRows(repositoryData);
          // The active repository can vanish (e.g. removed from .gitmodules); fall back to one that exists.
          if (repositoryData.length > 0 && !getRepository(activeDashboardRepository)) {
            activateDashboardRepository(repositoryData[0].path);
          }
          renderRepositorySwitcher();
          // The review tab notes uncommitted changes in the reviewed repository: keep it current.
          publishReviewContext();
          // So does the Uncommitted changes row (a refresh, a live update, or an action's result).
          requestWorkingTreeSummary();
          // A commit, checkout or reset made outside the dashboard moved HEAD: its history is reloaded too.
          {
            const active = getRepository(activeDashboardRepository);
            const head = active ? `${active.currentBranch || ''}@${active.currentCommit || ''}` : '';
            if (head && activeHeadSignature.repositoryPath === activeDashboardRepository && activeHeadSignature.head && activeHeadSignature.head !== head) {
              reloadActiveDashboardData();
            }
            activeHeadSignature = { repositoryPath: activeDashboardRepository, head };
          }
          break;
        }

        case 'repositoryOperationResult': {
          const payload = message.payload || {};
          setToolbarOperationState(payload.operation, payload.success ? 'success' : 'error', payload.message);
          if (payload.success) reloadActiveDashboardData();
          break;
        }

        case 'branchCheckoutResult': {
          const payload = message.payload || {};
          const matchesPending = pendingBranchCheckout
            && pendingBranchCheckout.repositoryPath === payload.repositoryPath
            && pendingBranchCheckout.branch === payload.branch;
          const alreadyRequested = Boolean(matchesPending && pendingBranchCheckout.requestedHistory);
          if (matchesPending) {
            setBranchCheckoutPending(false);
            pendingBranchCheckout = null;
          }
          if (payload.success && payload.update) {
            switchedBranch = { repositoryPath: payload.repositoryPath, branch: payload.branch };
          }
          // Nothing was checked out and the click already asked for this branch's history: not twice.
          if (payload.success && payload.unchanged && alreadyRequested) break;
          if (payload.success && payload.repositoryPath === activeDashboardRepository) {
            branchHistoryDrawnPending = true;
            setHistoryRevision('');
            commitCompareSelection = [];
            comparisonBaseHash = null;
            activeComparisonTarget = null;
            comparisonSource = null;
            comparisonLabels = null;
            saveState();
            requestDashboardHistory(0, false, { preserveViewport: true });
            postMessage('getRepositoryRefs', { repositoryPath: activeDashboardRepository });
          }
          break;
        }

        case 'branchUpdateResult': {
          // The update from origin brought commits: reload what the page shows. Other outcomes change no data.
          const payload = message.payload || {};
          if (payload.update !== 'fast-forwarded' || payload.repositoryPath !== activeDashboardRepository) break;
          const repository = getRepository(activeDashboardRepository);
          const shown = (switchedBranch && switchedBranch.repositoryPath === payload.repositoryPath && switchedBranch.branch === payload.branch)
            || Boolean(repository && repository.currentBranch === payload.branch);
          if (!shown) break;
          requestDashboardHistory(0, false, { preserveViewport: true });
          postMessage('getRepositoryRefs', { repositoryPath: activeDashboardRepository });
          break;
        }

        case 'stashActionCompleted': {
          const done = message.payload;
          if (!done || done.repositoryPath !== activeDashboardRepository) break;
          if (done.changedWorkingTree) openWorkingTreeAfterStash = done.repositoryPath;
          // A history filtered to stash@{n} (from the Stashes list) names a moving position: once a
          // stash is removed or a new one pushed it names another stash, so the reload shows all.
          if ((done.removedStash || done.movedStashes) && /^stash(@\{\d+\})?$/.test(getDashboardFilters(activeDashboardRepository).branch || '')) {
            setHistoryRevision('');
            saveState();
          }
          break;
        }

        case 'reloadDashboardHistory': {
          const repositoryPaths = Array.isArray(message.payload && message.payload.repositoryPaths)
            ? message.payload.repositoryPaths
            : [];
          if (repositoryPaths.length === 0 || repositoryPaths.includes(activeDashboardRepository)) {
            reloadActiveDashboardData();
          }
          break;
        }

        case 'historyLoaded':
          renderHistoryPage(message.payload);
          break;

        case 'branchColorsChanged':
          branchColorsChanged(message.payload);
          break;

        case 'repositoryRefsLoaded':
          renderRepositoryRefs(message.payload);
          break;

        case 'commitDetailLoaded':
          renderCommitDetail(message.payload);
          break;

        case 'commitBranchesLoaded':
          containingBranchesLoaded(message.payload);
          break;

        case 'fileDiffLoaded':
          renderFileDiff(message.payload);
          break;

        case 'dashboardError':
          renderDashboardError(message.payload);
          break;

        case 'copilotSettingsLoaded':
          if (message.payload) renderCopilotSettings(message.payload);
          // The remembered model, once at start: later replies (a settings change) leave the menu alone.
          if (message.payload && !selectedModelRestored) {
            selectedModelRestored = true;
            const saved = message.payload.selectedModel;
            if (saved && typeof saved.id === 'string' && saved.id && saved.id !== selectedSummaryModelId) {
              selectedSummaryModelId = saved.id;
              savedSummaryModelId = saved.id;
              selectedSummaryModelName = typeof saved.name === 'string' ? saved.name : saved.id;
              renderSummaryModelMenu();
              restoreChangeSummary();
              publishReviewContext(); // the review tab's Fix uses the same model
              // Check it against Copilot's list now, so a model Copilot withdrew falls back to Default
              // before a review or summary asks for it. Only users who chose a model load the list early.
              if (summaryModelsState === 'idle') actions.loadSummaryModels();
            }
          }
          break;

        case 'publishSidebar':
          publishSidebar(true);
          break;

        case 'sidebarAction':
          runSidebarAction(message.payload);
          break;

        case 'branchCreationResults': {
          const createdBranch = message.payload.branchName;
          const results = message.payload.results;
          showReviewModal(createdBranch, results);
          break;
        }

        case 'baseBranchesForCreate': {
          const baseBranchHidden = document.getElementById('baseBranch');
          const baseBranchInput = document.getElementById('baseBranchInput');
          const baseBranchList = document.getElementById('baseBranchList');
          const availableBranches = (message.payload && message.payload.branches) || [];

          if (baseBranchList && baseBranchInput && baseBranchHidden) {
            if (availableBranches.length === 0) {
              baseBranchList.innerHTML = '<div class="branch-dropdown-item" data-value="main"><span class="branch-name">main</span></div>';
              baseBranchInput.value = 'main';
              baseBranchHidden.value = 'main';
            } else {
              baseBranchList.innerHTML = availableBranches.map(b => {
                let tags = '';
                if (b.isRemote) {
                  tags += '<span class="branch-tag tag-remote">remote</span>';
                } else {
                  tags += '<span class="branch-tag tag-local">local</span>';
                }
                return `<div class="branch-dropdown-item" data-value="${b.name}">
                  <span class="branch-name">${b.name}</span>
                  <span class="branch-tags">${tags}</span>
                </div>`;
              }).join('');

              // Set default value to first branch
              const firstBranch = availableBranches[0];
              baseBranchInput.value = firstBranch.name;
              baseBranchHidden.value = firstBranch.name;
            }
            baseBranchInput.placeholder = 'Select base branch...';
            updatePrefixOptions();
          }
          break;
        }
      }
    } catch (err) {
      console.error('Error handling message:', message.type, err);
    }
  });

  function updateRepositoryRows(repositories) {
    repositories.forEach(repository => {
      if (repository.path === activeDashboardRepository) {
        syncHistoryBranchCounts({ ahead: repository.ahead || 0, behind: repository.behind || 0 });
        const behindCount = document.getElementById('dashboardBehindCount');
        const aheadCount = document.getElementById('dashboardAheadCount');
        if (behindCount) {
          behindCount.textContent = repository.behind > 0 ? String(repository.behind) : '';
          behindCount.hidden = repository.behind <= 0;
        }
        if (aheadCount) {
          aheadCount.textContent = repository.ahead > 0 ? String(repository.ahead) : '';
          aheadCount.hidden = repository.ahead <= 0;
        }
      }
    });
  }

  // Branch naming tool functions
  // Branch hierarchy rules:
  // - main/master -> bugfix/, release/, dev/
  // - dev -> feature/, release/
  // - feature -> feature/, task/
  // - task -> task/
  // - unknown -> no type hint, all prefixes available
  const branchHierarchy = {
    'main': { prefixes: ['bugfix', 'release', 'dev'], hint: 'From main: Create bugfix, release, or dev branches' },
    'master': { prefixes: ['bugfix', 'release', 'dev'], hint: 'From master: Create bugfix, release, or dev branches' },
    'dev': { prefixes: ['feature', 'release'], hint: 'From dev: Create feature or release branches' },
    'feature': { prefixes: ['feature', 'task'], hint: 'From feature: Create feature or task branches' },
    'task': { prefixes: ['task'], hint: 'From task: Create task branches' }
  };

  // Store created branch info for review
  let pendingBranchInfo = null;

  function toKebabCase(str) {
    return str
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

  function getBaseBranchType(baseBranch) {
    const lower = baseBranch.toLowerCase();
    if (lower === 'main' || lower === 'master') return 'main';
    if (lower === 'dev' || lower.startsWith('dev/') || lower.startsWith('dev-')) return 'dev';
    if (lower.startsWith('feature/') || lower.startsWith('feature-')) return 'feature';
    if (lower === 'task' || lower.startsWith('task/') || lower.startsWith('task-')) return 'task';
    return 'unknown';
  }

  function updatePrefixOptions() {
    const baseBranchEl = document.getElementById('baseBranch');
    const baseBranch = (baseBranchEl ? baseBranchEl.value.trim() : '') || 'main';
    const branchType = getBaseBranchType(baseBranch);
    const rules = branchHierarchy[branchType];

    const prefixSelect = document.getElementById('branchPrefix');
    const currentValue = prefixSelect.value;

    let prefixes;
    if (rules) {
      prefixes = [...rules.prefixes, 'none'];
      // Update hints only for known branch types
      document.getElementById('baseBranchHint').textContent = 'Type: ' + branchType;
      document.getElementById('prefixRuleHint').textContent = rules.hint + '. None creates a branch without a prefix';
    } else {
      // Unknown branch type - don't show type hint, show all prefix options
      prefixes = ['bugfix', 'feature', 'task', 'release', 'dev', 'none'];
      document.getElementById('baseBranchHint').textContent = '';
      document.getElementById('prefixRuleHint').textContent = 'None creates a branch without a prefix';
    }

    // Update options based on rules
    prefixSelect.innerHTML = prefixes.map(p => {
      const label = p === 'none' ? 'None' : p + '/';
      return `<option value="${p}">${label}</option>`;
    }).join('');

    // Try to keep current selection if valid, otherwise use first option
    if (prefixes.includes(currentValue)) {
      prefixSelect.value = currentValue;
    } else {
      prefixSelect.value = prefixes[0];
    }

    toggleBranchFormFields();
  }

  function updateBranchPreview() {
    const prefix = document.getElementById('branchPrefix').value;
    const preview = document.getElementById('branchPreview');
    const branchNameInput = document.getElementById('branchName');
    let branchName = '';

    if (prefix === 'release') {
      const productName = document.getElementById('productName').value.trim();
      const version = document.getElementById('releaseVersion').value.trim();
      if (productName && version) {
        branchName = 'release/' + productName + '_' + version;
      } else if (productName) {
        branchName = 'release/' + productName + '_';
      } else {
        branchName = 'release/ProductName_x.x.x';
      }
    } else if (prefix === 'dev') {
      const devName = document.getElementById('devBranchName').value.trim();
      const kebabDevName = toKebabCase(devName);
      if (kebabDevName) {
        branchName = 'dev/' + kebabDevName;
      } else {
        branchName = 'dev/your-branch-name';
      }
    } else {
      const ticketId = document.getElementById('ticketId').value.trim();
      const taskTitle = document.getElementById('taskTitle').value.trim();
      const kebabTitle = toKebabCase(taskTitle);
      const prefixStr = prefix === 'none' ? '' : prefix + '/';

      if (ticketId && kebabTitle) {
        branchName = prefixStr + ticketId + '-' + kebabTitle;
      } else if (ticketId) {
        branchName = prefix === 'none' ? ticketId : prefixStr + ticketId + '-';
      } else if (kebabTitle) {
        branchName = prefixStr + kebabTitle;
      } else {
        branchName = prefixStr + 'your-branch-name';
      }
    }

    preview.textContent = branchName;
    preview.style.color = (branchName.includes('your-branch-name') || branchName.endsWith('_') || branchName.endsWith('-') || branchName.endsWith('x.x.x'))
      ? 'var(--text-secondary)'
      : 'var(--text-primary)';
    branchNameInput.value = branchName;
  }

  function toggleBranchFormFields() {
    const prefix = document.getElementById('branchPrefix').value;
    const ticketIdGroup = document.getElementById('ticketIdGroup');
    const taskTitleGroup = document.getElementById('taskTitleGroup');
    const releaseInfoGroup = document.getElementById('releaseInfoGroup');
    const devBranchGroup = document.getElementById('devBranchGroup');

    // Hide all first
    ticketIdGroup.style.display = 'none';
    taskTitleGroup.style.display = 'none';
    releaseInfoGroup.style.display = 'none';
    devBranchGroup.style.display = 'none';

    if (prefix === 'release') {
      releaseInfoGroup.style.display = 'block';
    } else if (prefix === 'dev') {
      devBranchGroup.style.display = 'block';
    } else {
      // feature, task, bugfix, or no prefix
      ticketIdGroup.style.display = 'block';
      taskTitleGroup.style.display = 'block';
    }
    updateBranchPreview();
  }

  function showReviewModal(branchName, results) {
    const resultsDiv = document.getElementById('branchCreationResults');
    const successCount = results.filter(r => r.success).length;
    const failCount = results.filter(r => !r.success).length;

    let html = '<div style="margin-bottom: 12px;">';
    if (failCount === 0) {
      html += `<span style="color: var(--success);">\u2713 Branch created successfully in ${successCount} repository/repositories</span>`;
    } else {
      html += `<span style="color: var(--warning);">\u26A0 Created in ${successCount}, failed in ${failCount} repository/repositories</span>`;
    }
    html += '</div>';

    // Show per-repository results.
    html += '<div style="max-height: 150px; overflow-y: auto; font-size: 12px;">';
    results.forEach(r => {
      const icon = r.success ? '\u2713' : '\u2717';
      const color = r.success ? 'var(--success)' : 'var(--error)';
      html += `<div style="padding: 4px 0; color: ${color};">${icon} ${r.repository}: ${r.message}</div>`;
    });
    html += '</div>';

    resultsDiv.innerHTML = html;
    document.getElementById('reviewBranchName').textContent = branchName;
    document.getElementById('reviewBranchModal').classList.add('active');
  }

  // Retry mechanism for base branch loading
  let branchRetryTimer = null;
  function retryLoadBaseBranches(retriesLeft) {
    if (branchRetryTimer) {
      clearTimeout(branchRetryTimer);
      branchRetryTimer = null;
    }
    if (retriesLeft <= 0) return;
    branchRetryTimer = setTimeout(function () {
      branchRetryTimer = null;
      const baseBranchList = document.getElementById('baseBranchList');
      if (!baseBranchList) return;
      // Check if still showing loading text (branches not received yet)
      const loadingEl = baseBranchList.querySelector('.branch-select-loading');
      if (loadingEl) {
        console.log('[RepositoryManager] Retrying base branch load, retries left:', retriesLeft - 1);
        postMessage('getBaseBranchesForCreate', {});
        retryLoadBaseBranches(retriesLeft - 1);
      }
    }, 2000);
  }

  // Event listeners for branch naming inputs
  document.getElementById('branchPrefix').addEventListener('change', toggleBranchFormFields);
  document.getElementById('ticketId').addEventListener('input', updateBranchPreview);
  document.getElementById('taskTitle').addEventListener('input', updateBranchPreview);
  document.getElementById('productName').addEventListener('input', updateBranchPreview);
  document.getElementById('releaseVersion').addEventListener('input', updateBranchPreview);
  document.getElementById('devBranchName').addEventListener('input', updateBranchPreview);

  // Custom branch dropdown event handlers
  const baseBranchDropdown = document.getElementById('baseBranchDropdown');
  const baseBranchInput = document.getElementById('baseBranchInput');
  const baseBranchList = document.getElementById('baseBranchList');
  const baseBranchHidden = document.getElementById('baseBranch');

  if (baseBranchInput && baseBranchDropdown) {
    // Toggle dropdown on input click
    baseBranchInput.addEventListener('click', function(e) {
      e.stopPropagation();
      baseBranchDropdown.classList.toggle('open');
    });

    // Handle branch selection
    baseBranchList.addEventListener('click', function(e) {
      const item = e.target.closest('.branch-dropdown-item');
      if (item) {
        const value = item.dataset.value;
        baseBranchInput.value = value;
        baseBranchHidden.value = value;
        baseBranchDropdown.classList.remove('open');
        updatePrefixOptions();
      }
    });

    // Close dropdown when clicking outside
    document.addEventListener('click', function(e) {
      if (!baseBranchDropdown.contains(e.target)) {
        baseBranchDropdown.classList.remove('open');
      }
    });
  }

  // Scrolling near the end loads the next page (keyboard focus on a row scrolls the list too).
  const historyList = document.getElementById('dashboardHistory');
  if (historyList) historyList.addEventListener('scroll', loadHistoryNearEnd, { passive: true });

  const dashboardSearch = document.getElementById('dashboardSearch');
  // Down/Up on the closed Model button opens its menu, as on a select.
  const summaryModelButton = document.getElementById('summaryModelButton');
  if (summaryModelButton) {
    summaryModelButton.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      if (document.getElementById('summaryModelMenu').hidden) showSummaryModelMenu();
    });
  }
  if (dashboardSearch) {
    dashboardSearch.addEventListener('input', function () {
      captureDashboardFilters();
      saveState();
      if (historySearchTimer) clearTimeout(historySearchTimer);
      historySearchTimer = setTimeout(function () {
        requestDashboardHistory(0, false);
      }, 250);
    });
  }

  const commitSelectAll = document.getElementById('commitSelectAll');
  if (commitSelectAll) {
    commitSelectAll.addEventListener('change', function () {
      // The files the filter shows; hidden ones keep their ticks.
      document.querySelectorAll('#commitChangesList .commit-change-row:not([hidden]) .commit-change-checkbox:not(:disabled)').forEach(checkbox => {
        checkbox.checked = commitSelectAll.checked;
      });
      updateCommitSelectionCount();
    });
  }

  // A written message describes one choice for partly staged files: changing it says so.
  const commitPartialChoice = document.getElementById('commitPartialChoice');
  if (commitPartialChoice) {
    commitPartialChoice.addEventListener('change', function () {
      const choice = document.querySelector('input[name="commitPartial"]:checked');
      const writtenPartial = commitDialog.writtenPartial();
      if (writtenPartial && choice && choice.value !== writtenPartial) {
        setCommitMessageStatus(`The message was written for ${writtenPartial === 'staged' ? 'the staged part only' : 'the whole files'}: write it again to match this choice.`);
      }
    });
  }

  const commitChangesList = document.getElementById('commitChangesList');
  if (commitChangesList) {
    commitChangesList.addEventListener('change', function (event) {
      if (!event.target.classList.contains('commit-change-checkbox')) return;
      syncCommitSelectAll();
      updateCommitSelectionCount();
    });
  }

  const dashboardIncludeRemotes = document.getElementById('dashboardIncludeRemotes');
  if (dashboardIncludeRemotes) {
    dashboardIncludeRemotes.addEventListener('change', function () {
      captureDashboardFilters();
      saveState();
      requestDashboardHistory(0, false);
    });
  }
  const dashboardFirstParent = document.getElementById('dashboardFirstParent');
  if (dashboardFirstParent) {
    dashboardFirstParent.addEventListener('change', function () {
      captureDashboardFilters();
      saveState();
      requestDashboardHistory(0, false);
    });
  }

  function clampPanelSize(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function getHistoryColumnMinimum(index) {
    return historyColumnMinimums[index] || 1;
  }

  function applyHistoryColumnWidths(widths) {
    const region = document.querySelector('.history-region');
    const history = document.getElementById('dashboardHistory');
    if (!region || !history) return;

    const contentWidth = history.clientWidth || region.clientWidth;
    const padding = parseFloat(getComputedStyle(region).getPropertyValue('--history-horizontal-padding')) || 12;
    const available = Math.max(1, contentWidth - 2 * padding - 4 * 8);
    const baseMinimums = [
      Math.min(historyGraphWidth, Math.max(34, Math.floor(available * .24))),
      80, 58, 54, 52
    ];
    const minimumTotal = baseMinimums.reduce((sum, value) => sum + value, 0);
    const factor = Math.min(1, available / minimumTotal);
    historyColumnMinimums = baseMinimums.map(value => value * factor);

    const requested = Array.isArray(widths) && widths.length === defaultHistoryColumnWidths.length
      ? widths : defaultHistoryColumnWidths;
    const next = requested.map((width, index) => {
      const normalized = Number.isFinite(Number(width)) ? Number(width) : defaultHistoryColumnWidths[index];
      return Math.max(historyColumnMinimums[index], normalized);
    });
    let remaining = available - next.reduce((sum, width) => sum + width, 0);
    if (remaining < 0) {
      // When space runs out, give up Author and Date before Message, then Commit, then Graph.
      // Message keeps a proportional share here (it is the column people read), but a user can
      // still drag it narrower: the resize minimum stays historyColumnMinimums.
      const messageShare = Math.max(historyColumnMinimums[1], Math.floor(available * .35));
      // Second pass drops the Message share so the columns always fit.
      for (const floorOf of [index => (index === 1 ? messageShare : historyColumnMinimums[index]), index => historyColumnMinimums[index]]) {
        for (const index of [2, 3, 1, 4, 0]) {
          if (remaining >= 0) break;
          const reduction = Math.max(0, Math.min(-remaining, next[index] - floorOf(index)));
          next[index] -= reduction;
          remaining += reduction;
        }
      }
    } else {
      next[1] += remaining;
    }
    renderedHistoryColumnWidths = next;
    region.style.setProperty('--history-content-width', `${contentWidth}px`);
    ['graph', 'message', 'author', 'date', 'commit'].forEach((name, index) => {
      region.style.setProperty(`--history-${name}-column-width`, `${next[index]}px`);
    });
    scheduleHistoryGraphGeometry();
    scheduleFoldHistoryRefs();
  }

  function setupHistoryColumnResizers() {
    const header = document.getElementById('historyTableHeader');
    const history = document.getElementById('dashboardHistory');
    if (!header || !history) return;

    applyHistoryColumnWidths(historyColumnWidths);

    history.scrollLeft = 0;
    // The details' "Contained in" line folds to the width it has: a window or splitter change measures it again.
    const detailHeader = document.querySelector('.commit-header');
    if (detailHeader && typeof ResizeObserver === 'function') {
      let width = 0;
      new ResizeObserver(() => {
        if (detailHeader.clientWidth === width) return;
        width = detailHeader.clientWidth;
        foldContainingLine(document.querySelector('#dashboardCommitSummary .commit-summary-contained'));
      }).observe(detailHeader);
    }
    // A taller list (window or splitter) can bring its end into view without a scroll event.
    new ResizeObserver(() => { applyHistoryColumnWidths(historyColumnWidths); loadHistoryNearEnd(); })
      .observe(history);

    header.querySelectorAll('.history-column-resizer').forEach(handle => {
      const columnIndex = Number(handle.dataset.columnIndex);
      if (columnIndex === 4) {
        handle.remove();
        return;
      }
      let startX = 0;
      let startWidth = 0;
      let adjacentWidth = 0;
      const adjacentIndex = columnIndex + 1;

      handle.addEventListener('pointerdown', function (event) {
        event.preventDefault();
        startX = event.clientX;
        startWidth = renderedHistoryColumnWidths[columnIndex];
        adjacentWidth = renderedHistoryColumnWidths[adjacentIndex];
        handle.classList.add('dragging');
        handle.setPointerCapture(event.pointerId);
      });

      handle.addEventListener('pointermove', function (event) {
        if (!handle.hasPointerCapture(event.pointerId)) return;
        const pairWidth = startWidth + adjacentWidth;
        const nextWidth = clampPanelSize(
          startWidth + event.clientX - startX,
          getHistoryColumnMinimum(columnIndex),
          pairWidth - getHistoryColumnMinimum(adjacentIndex)
        );
        historyColumnWidths = (historyColumnWidths.length ? historyColumnWidths : defaultHistoryColumnWidths).slice();
        historyColumnWidths[columnIndex] = nextWidth;
        historyColumnWidths[adjacentIndex] = pairWidth - nextWidth;
        applyHistoryColumnWidths(historyColumnWidths);
      });

      handle.addEventListener('pointerup', function (event) {
        if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
        handle.classList.remove('dragging');
        saveState();
      });

      handle.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const delta = event.key === 'ArrowRight' ? 16 : -16;
        const pairWidth = renderedHistoryColumnWidths[columnIndex] + renderedHistoryColumnWidths[adjacentIndex];
        historyColumnWidths = (historyColumnWidths.length ? historyColumnWidths : defaultHistoryColumnWidths).slice();
        historyColumnWidths[columnIndex] = clampPanelSize(
          renderedHistoryColumnWidths[columnIndex] + delta,
          getHistoryColumnMinimum(columnIndex),
          pairWidth - getHistoryColumnMinimum(adjacentIndex)
        );
        historyColumnWidths[adjacentIndex] = pairWidth - historyColumnWidths[columnIndex];
        applyHistoryColumnWidths(historyColumnWidths);
        saveState();
      });
    });
  }

  function applyHistoryPanelHeight(height) {
    const main = document.querySelector('.dashboard-main');
    const controls = document.querySelector('.history-controls');
    if (!main || !controls) return;
    const max = main.clientHeight - controls.offsetHeight - 6 - 120;
    historyPanelHeight = clampPanelSize(height, 120, Math.max(120, max));
    main.style.gridTemplateRows = `${controls.offsetHeight}px ${historyPanelHeight}px 6px minmax(120px, 1fr)`;
  }

  function applyFilesPanelWidth(width) {
    const content = document.querySelector('.commit-content');
    if (!content) return;
    const max = content.clientWidth - 6 - 220;
    filesPanelWidth = clampPanelSize(width, 170, Math.max(170, max));
    content.style.gridTemplateColumns = `${filesPanelWidth}px 6px minmax(220px, 1fr)`;
  }

  function setupDashboardSplitters() {
    const historySplitter = document.getElementById('historyDiffSplitter');
    const filesSplitter = document.getElementById('filesDiffSplitter');
    const historyRegion = document.querySelector('.history-region');
    const commitContent = document.querySelector('.commit-content');

    if (historyPanelHeight > 0) applyHistoryPanelHeight(historyPanelHeight);
    if (filesPanelWidth > 0) applyFilesPanelWidth(filesPanelWidth);

    if (historySplitter && historyRegion) {
      historySplitter.addEventListener('pointerdown', function (event) {
        event.preventDefault();
        historySplitter.classList.add('dragging');
        historySplitter.setPointerCapture(event.pointerId);
      });
      historySplitter.addEventListener('pointermove', function (event) {
        if (!historySplitter.hasPointerCapture(event.pointerId)) return;
        applyHistoryPanelHeight(event.clientY - historyRegion.getBoundingClientRect().top);
      });
      historySplitter.addEventListener('pointerup', function (event) {
        if (historySplitter.hasPointerCapture(event.pointerId)) historySplitter.releasePointerCapture(event.pointerId);
        historySplitter.classList.remove('dragging');
        saveState();
      });
      historySplitter.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        applyHistoryPanelHeight((historyPanelHeight || historyRegion.offsetHeight) + (event.key === 'ArrowDown' ? 24 : -24));
        saveState();
      });
    }

    if (filesSplitter && commitContent) {
      filesSplitter.addEventListener('pointerdown', function (event) {
        event.preventDefault();
        filesSplitter.classList.add('dragging');
        filesSplitter.setPointerCapture(event.pointerId);
      });
      filesSplitter.addEventListener('pointermove', function (event) {
        if (!filesSplitter.hasPointerCapture(event.pointerId)) return;
        applyFilesPanelWidth(event.clientX - commitContent.getBoundingClientRect().left);
      });
      filesSplitter.addEventListener('pointerup', function (event) {
        if (filesSplitter.hasPointerCapture(event.pointerId)) filesSplitter.releasePointerCapture(event.pointerId);
        filesSplitter.classList.remove('dragging');
        saveState();
      });
      filesSplitter.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        applyFilesPanelWidth((filesPanelWidth || 300) + (event.key === 'ArrowRight' ? 24 : -24));
        saveState();
      });
    }

    window.addEventListener('resize', function () {
      if (historyPanelHeight > 0) applyHistoryPanelHeight(historyPanelHeight);
      if (filesPanelWidth > 0) applyFilesPanelWidth(filesPanelWidth);
    });
  }

  // ---- Security and compliance review ----
  // Reviews run and are read in the Repository Review tab (resources/review.js). The dashboard
  // starts them from its buttons and history menu, shows their status on the Review button, and
  // shows the evidence of a diff review in its own diff.
  let pendingEvidenceJump = null;
  let lastReviewContext = '';

  // Starts at once with security and team policy, using the model chosen for AI summaries; the
  // extension opens the review tab and asks for consent until it is allowed for the repository.
  function startReview(options) {
    if (!activeDashboardRepository || reviewLocked()) return;
    const repository = getRepository(activeDashboardRepository);
    postMessage('requestReview', Object.assign({}, options, { repositoryPath: activeDashboardRepository, folder: currentWorkspaceFolder(),
      repositoryName: repository ? repository.name : activeDashboardRepository, modelId: selectedSummaryModelId || undefined }));
  }

  // A review runs in the background: the rest of the dashboard stays usable (other repositories,
  // folders, tabs and commits). Only starting a second review waits, since it would replace this one.
  function currentWorkspaceFolder() {
    const button = document.getElementById('workspaceFolderButton');
    return button ? button.dataset.folder || '' : '';
  }

  // What the review tab follows: the repository and folder shown here, and the selected model.
  function publishReviewContext() {
    const repository = getRepository(activeDashboardRepository);
    const payload = { repositoryPath: activeDashboardRepository, folder: currentWorkspaceFolder(),
      repositoryName: repository ? repository.name : activeDashboardRepository || '', modelId: selectedSummaryModelId || '',
      repositories: repositoryData.map(item => ({ path: item.path, name: item.name, hasChanges: Boolean(item.hasChanges) })) };
    const key = JSON.stringify(payload);
    if (key === lastReviewContext) return;
    lastReviewContext = key;
    postMessage('dashboardContext', payload);
  }

  function reviewLocked() {
    return reviewStatus.state === 'running';
  }

  const REVIEW_LOCK_HINT = 'A review is running. Wait for it, or cancel it in the Review tab to start another.';

  // The review buttons wait while a review runs; the Review button shows its progress, then the
  // number of blocking items. Review commit needs a commit or a comparison to review.
  function applyReviewLock() {
    const locked = reviewLocked();
    if (document.body && document.body.classList) document.body.classList.toggle('review-running', locked);
    const badge = document.getElementById('reviewTabBadge');
    if (badge) {
      badge.textContent = reviewStatus.state === 'running' ? `${reviewStatus.percent || 0}%`
        : reviewStatus.state === 'completed' && reviewStatus.blocking ? String(reviewStatus.blocking) : '';
      badge.classList.toggle('review-open-badge-blocking', reviewStatus.state === 'completed' && reviewStatus.blocking > 0);
      // The Review tab is opened from the ⋯ menu: its button carries the same badge.
      const more = document.getElementById('dashboardMoreBadge');
      if (more) {
        more.textContent = badge.textContent;
        more.hidden = !badge.textContent;
        more.classList.toggle('review-open-badge-blocking', reviewStatus.state === 'completed' && reviewStatus.blocking > 0);
      }
    }
    if (locked) hideReviewBranchMenu(false);
    const lockable = '[data-action="reviewRelease"], [data-action="reviewSelection"], [data-action="reviewLocal"], #reviewBranchMenuButton, ' +
      '#historyContextMenu [data-action="contextReviewCommit"], #historyContextMenu [data-action="contextReviewSnapshot"], ' +
      '#changesContextMenu [data-action="contextReviewFile"]';
    document.querySelectorAll(lockable).forEach(element => {
      const nothingSelected = element.dataset.action === 'reviewSelection' && (!changeSummarySelection || changeSummarySelection.local);
      if (locked || nothingSelected) {
        element.setAttribute('aria-disabled', 'true');
        // Saved once per lock, even when it is empty: a button with no title of its own must not
        // save the lock's hint on the next progress update and get it back as its title.
        if (element.dataset.unlockedTitle === undefined) element.dataset.unlockedTitle = element.getAttribute('title') || '';
        element.setAttribute('title', locked ? REVIEW_LOCK_HINT : 'Select a commit, or load a comparison, to review it');
      } else if (element.getAttribute('aria-disabled') === 'true') {
        element.removeAttribute('aria-disabled');
        const title = element.dataset.unlockedTitle;
        delete element.dataset.unlockedTitle;
        if (title) element.setAttribute('title', title); else element.removeAttribute('title');
      }
    });
  }

  function highlightEvidenceLine() {
    if (!pendingEvidenceJump) return;
    const column = pendingEvidenceJump.side === 'base' ? 0 : 1;
    const row = Array.from(document.querySelectorAll('#dashboardDiff .diff-line')).find(line => {
      const number = line.querySelectorAll('.diff-ln')[column];
      return number && number.textContent === String(pendingEvidenceJump.line);
    });
    pendingEvidenceJump = null;
    if (!row) return;
    document.querySelectorAll('#dashboardDiff .diff-line-highlight').forEach(line => line.classList.remove('diff-line-highlight'));
    row.classList.add('diff-line-highlight');
    row.scrollIntoView({ block: 'center' });
  }

  // Dialog behaviour for every .modal-overlay: move focus in when it opens, keep Tab inside,
  // close on Escape through the dialog's own close button, and return focus when it closes.
  const FOCUSABLE = 'button, [href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';
  const dialogReturnFocus = new Map();

  function focusableIn(container) {
    return Array.from(container.querySelectorAll(FOCUSABLE))
      .filter(element => !element.disabled && element.getClientRects().length > 0);
  }

  function topOpenDialog() {
    const open = Array.from(document.querySelectorAll('.modal-overlay.active'));
    return open.length ? open[open.length - 1] : null;
  }

  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    new MutationObserver(() => {
      const isOpen = overlay.classList.contains('active');
      if (isOpen && !dialogReturnFocus.has(overlay)) {
        dialogReturnFocus.set(overlay, document.activeElement);
        // Wait a frame so fields shown while opening (e.g. by prefix rules) are focusable.
        requestAnimationFrame(() => {
          if (!overlay.classList.contains('active') || overlay.contains(document.activeElement)) return;
          const preferred = overlay.querySelector('[data-initial-focus]');
          const target = preferred && preferred.getClientRects().length
            ? preferred
            : focusableIn(overlay).find(element => !element.classList.contains('modal-close'));
          if (target) target.focus();
        });
      } else if (!isOpen && dialogReturnFocus.has(overlay)) {
        const opener = dialogReturnFocus.get(overlay);
        dialogReturnFocus.delete(overlay);
        if (opener && opener.isConnected && typeof opener.focus === 'function' && !topOpenDialog()) opener.focus();
      }
    }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
  });

  document.addEventListener('keydown', function (event) {
    const dialog = topOpenDialog();
    if (!dialog) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      // An open dropdown inside the dialog closes first.
      const dropdown = dialog.querySelector('.branch-dropdown.open');
      if (dropdown) {
        dropdown.classList.remove('open');
        return;
      }
      const close = dialog.querySelector('.modal-close');
      if (close) close.click();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusableIn(dialog);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (!dialog.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  // Initialize UI on load
  setupHistoryColumnResizers();
  setupDashboardSplitters();
  applySidebarSections();
  if (repositoryData.length > 0) {
    if (!getRepository(activeDashboardRepository)) activeDashboardRepository = repositoryData[0].path;
    activateDashboardRepository(activeDashboardRepository);
  }
  renderRepositorySwitcher();
  // The review tab's status lives in the extension; the tab follows here.
  postMessage('getCopilotSettings', {});
  postMessage('getReviewStatus', {});
  publishReviewContext();
  applyReviewLock();
})();
