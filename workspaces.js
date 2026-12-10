import { siteBadge } from './favicon.js';

const prefix = 'workspace:';
const list = document.querySelector('#workspace-list');
const status = document.querySelector('#workspaces-status');
const editor = document.querySelector('#workspace-editor');
const form = document.querySelector('#workspace-form');
const nameInput = document.querySelector('#workspace-name');
const linksInput = document.querySelector('#workspace-links');
const linkPreview = document.querySelector('#workspace-link-preview');
const picker = document.querySelector('#workspace-picker');
const choices = document.querySelector('#workspace-tab-choices');
const error = document.querySelector('#workspace-error');
const save = document.querySelector('#save-workspace');
const remove = document.querySelector('#delete-workspace');
const deleteDialog = document.querySelector('#workspace-delete');
const confirmDelete = document.querySelector('#confirm-delete-workspace');
const deleteError = document.querySelector('#workspace-delete-error');
const noteDialog = document.querySelector('#workspace-note');
const noteForm = document.querySelector('#workspace-note-form');
const noteInput = document.querySelector('#workspace-note-text');
const noteStatus = document.querySelector('#workspace-note-status');
const saveNote = document.querySelector('#save-workspace-note');
const cancelNote = document.querySelector('#cancel-workspace-note');
const addDialog = document.querySelector('#add-to-workspace');
const addForm = document.querySelector('#add-to-workspace-form');
const destination = document.querySelector('#workspace-destination');
const addStatus = document.querySelector('#add-to-workspace-status');
const addResult = document.querySelector('#tab-workspace-status');
const confirmAdd = document.querySelector('#confirm-add-to-workspace');
const cancelAdd = document.querySelector('#cancel-add-to-workspace');
const createFromTab = document.querySelector('#add-to-new-workspace');
let editing;
let deleting;
let noteSession;
let addSession;
let editorSource;
let editorRevision = 0;
let listRevision = 0;
let launchQueue = Promise.resolve();

export function webUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function inputUrl(value) {
  if (/\s/.test(value)) return null;
  if (/^[^/:]+\.[^/:]+(?:[/:?#]|$)/.test(value)) return webUrl('https://' + value);
  return webUrl(value);
}

function linkLines() {
  return linksInput.value.split('\n').map(value => value.trim()).filter(Boolean);
}

function showLinkPreview(useOrigin = false) {
  const urls = new Set([...choices.querySelectorAll('input:checked')].map(choice => choice.value));
  for (const line of linkLines()) {
    const url = inputUrl(line);
    if (url) urls.add(url);
  }
  linkPreview.replaceChildren(...[...urls].slice(0, 5).map(url => siteBadge(url, { useOrigin })));
  linkPreview.hidden = !urls.size;
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function editorError(message = '', field) {
  error.textContent = message;
  error.hidden = !message;
  for (const input of [nameInput, linksInput]) {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
  if (field) {
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', error.id);
    field.focus();
  }
}

function tabChoice({ url, title, favIconUrl }, selected = false) {
  const label = make('label', 'workspace-choice', '');
  label.title = title;
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.value = url;
  checkbox.dataset.title = title;
  checkbox.checked = selected;
  label.append(checkbox, siteBadge(url, { faviconUrl: favIconUrl, useOrigin: true }), make('span', '', title));
  return label;
}

async function openEditor(workspace, tab) {
  editing = workspace;
  editorSource = tab;
  const revision = ++editorRevision;
  document.querySelector('#workspace-editor-title').textContent = workspace ? 'Edit workspace' : 'New workspace';
  nameInput.value = workspace?.name ?? '';
  linksInput.value = '';
  const saved = workspace?.links ?? (tab ? [tab.link] : []);
  choices.replaceChildren(...saved.map(link => tabChoice(link, true)));
  const loadStatus = make('p', '', 'Loading open tabs…');
  choices.append(loadStatus);
  showLinkPreview(true);
  picker.open = Boolean(workspace || tab);
  remove.hidden = !workspace;
  editorError();
  editor.showModal();
  nameInput.focus();

  try {
    const window = await chrome.windows.getCurrent();
    const tabs = await chrome.tabs.query({ windowType: 'normal' });
    if (revision !== editorRevision || !editor.open) return;
    const existing = new Set(saved.map(link => link.url));
    const options = [];
    for (const tab of tabs) {
      const url = webUrl(tab.pendingUrl || tab.url);
      if (!url || existing.has(url) || tab.incognito !== window.incognito) continue;
      existing.add(url);
      options.push(tabChoice({ url, title: tab.title || url, favIconUrl: tab.favIconUrl }));
    }
    if (options.length) loadStatus.replaceWith(...options);
    else if (saved.length) loadStatus.remove();
    else loadStatus.textContent = 'No open web tabs to add.';
  } catch {
    loadStatus.textContent = 'Couldn’t load open tabs.';
  }
}

async function openLinks(links, window) {
  const tabs = await chrome.tabs.query({ windowType: 'normal' });
  const openTabs = new Map();
  for (const tab of tabs) {
    if (tab.incognito !== window.incognito) continue;
    const url = webUrl(tab.pendingUrl || tab.url);
    if (url && (!openTabs.has(url) || tab.windowId === window.id)) openTabs.set(url, tab);
  }

  let first;
  let opened = 0;
  let reused = 0;
  let failed = 0;
  for (const { url } of links) {
    const existing = openTabs.get(url);
    if (existing) {
      first ??= existing;
      reused++;
      continue;
    }
    try {
      const tab = await chrome.tabs.create({ windowId: window.id, url, active: false });
      first ??= tab;
      opened++;
    } catch {
      failed++;
    }
  }
  if (first) {
    try {
      await chrome.tabs.update(first.id, { active: true });
      if (first.windowId !== window.id) await chrome.windows.update(first.windowId, { focused: true });
    } catch {
      // A page may have been closed while Chrome opened the remaining links.
    }
  }
  const messages = [];
  if (opened) messages.push(`${opened} opened`);
  if (reused) messages.push(`${reused} already open`);
  if (failed) messages.push(`${failed} couldn’t open`);
  status.textContent = messages.join(' · ');
}

function launch(button, links) {
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const window = await chrome.windows.getCurrent();
      const launch = launchQueue.then(() => openLinks(links, window));
      launchQueue = launch.catch(() => {});
      await launch;
    } catch {
      status.textContent = 'Couldn’t open these links.';
    } finally {
      button.disabled = false;
    }
  });
}

function noteKey(workspaceId) {
  return `note:${workspaceId}`;
}

function savedWorkspaces(records) {
  return Object.entries(records)
    .filter(([key]) => key.startsWith(prefix))
    .map(([id, workspace]) => ({ ...workspace, id }))
    .sort((left, right) => left.createdAt - right.createdAt);
}

function showAddStatus(message = '', isError = false) {
  addStatus.textContent = message;
  addStatus.classList.toggle('error', isError);
  addStatus.hidden = !message;
}

function reportTabAdded(name) {
  addResult.textContent = `Added to “${name}”.`;
  addResult.hidden = false;
}

function focusAddButton(tabId) {
  const trigger = document.querySelector(`[data-tab-id="${CSS.escape(String(tabId))}"] .add-tab-to-workspace`);
  (trigger ?? document.querySelector('#tabs-tab')).focus({ preventScroll: true });
}

export async function chooseWorkspace(link, tabId) {
  const session = { link, tabId, saving: false };
  addSession = session;
  addResult.hidden = true;
  document.querySelector('#add-to-workspace-tab').textContent = link.title;
  destination.replaceChildren();
  destination.disabled = true;
  confirmAdd.disabled = true;
  showAddStatus('Loading workspaces…');
  addDialog.showModal();
  try {
    const workspaces = savedWorkspaces(await chrome.storage.local.get(null));
    if (!addDialog.open || addSession !== session) return;
    const options = workspaces.map(workspace => {
      const exists = workspace.links.some(saved => saved.url === link.url);
      const option = make('option', '', exists ? `${workspace.name} (already added)` : workspace.name);
      option.value = workspace.id;
      option.disabled = exists;
      return option;
    });
    destination.append(...options);
    const hasDestination = options.some(option => !option.disabled);
    destination.disabled = !hasDestination;
    confirmAdd.disabled = !hasDestination;
    if (hasDestination) {
      if (document.activeElement === cancelAdd) destination.focus();
      showAddStatus();
    } else {
      showAddStatus(options.length ? 'This tab is already in every workspace.' : 'Create a workspace to save this tab.');
    }
  } catch {
    if (addDialog.open && addSession === session) showAddStatus('Couldn’t load workspaces.', true);
  }
}

function showNoteStatus(message = '', isError = false) {
  noteStatus.textContent = message;
  noteStatus.classList.toggle('error', isError);
  noteStatus.hidden = !message;
}

async function openNote(workspace) {
  const session = { id: workspace.id, saving: false };
  noteSession = session;
  const key = noteKey(session.id);
  document.querySelector('#workspace-note-title').textContent = `Note for ${workspace.name}`;
  noteInput.value = '';
  noteInput.readOnly = true;
  saveNote.disabled = true;
  showNoteStatus('Loading note…');
  noteDialog.showModal();
  noteInput.focus();
  try {
    const records = await chrome.storage.local.get([session.id, key]);
    if (!noteDialog.open || noteSession !== session) return;
    if (!records[session.id]) {
      showNoteStatus('This workspace was deleted.', true);
      return;
    }
    noteInput.value = records[key] ?? '';
    noteInput.readOnly = false;
    saveNote.disabled = false;
    showNoteStatus();
  } catch {
    if (noteDialog.open && noteSession === session) showNoteStatus('Couldn’t load this note.', true);
  }
}

function workspaceCard(workspace) {
  const card = make('li', 'workspace-card', '');
  card.dataset.workspaceId = workspace.id;
  const actions = make('div', 'workspace-actions', '');
  const edit = make('button', 'workspace-secondary', 'Edit');
  edit.type = 'button';
  edit.setAttribute('aria-label', `Edit ${workspace.name}`);
  edit.setAttribute('aria-haspopup', 'dialog');
  edit.addEventListener('click', () => openEditor(workspace));
  const note = make('button', 'workspace-secondary', 'Note');
  note.type = 'button';
  note.setAttribute('aria-label', `Note for ${workspace.name}`);
  note.setAttribute('aria-haspopup', 'dialog');
  note.setAttribute('aria-controls', noteDialog.id);
  note.addEventListener('click', () => openNote(workspace));
  const open = make('button', 'primary', 'Open all');
  open.type = 'button';
  open.setAttribute('aria-label', `Open all links in ${workspace.name}`);
  launch(open, workspace.links);
  actions.append(edit, note, open);

  const details = document.createElement('details');
  const summary = document.createElement('summary');
  const preview = make('span', 'workspace-site-icons', '');
  preview.setAttribute('aria-hidden', 'true');
  for (const link of workspace.links.slice(0, 5)) preview.append(siteBadge(link.url, { useOrigin: true }));
  summary.append(make('strong', '', workspace.name),
    make('span', 'workspace-link-count', `${workspace.links.length} ${workspace.links.length === 1 ? 'link' : 'links'}`),
    preview);
  const items = document.createElement('ul');
  items.setAttribute('role', 'list');
  for (const link of workspace.links) {
    const row = document.createElement('li');
    const button = make('button', 'workspace-link', '');
    button.type = 'button';
    button.title = link.url;
    const label = make('span', 'workspace-link-label', '');
    label.append(make('strong', '', link.title));
    if (link.title !== link.url) label.append(make('span', 'workspace-link-url', link.url));
    button.append(siteBadge(link.url, { useOrigin: true }), label);
    launch(button, [link]);
    row.append(button);
    items.append(row);
  }
  details.append(summary, items);
  card.append(details, actions);
  return card;
}

async function refreshWorkspaces() {
  const revision = ++listRevision;
  try {
    const records = await chrome.storage.local.get(null);
    if (revision !== listRevision) return;
    const workspaces = savedWorkspaces(records);
    const expanded = new Set([...list.querySelectorAll('details[open]')]
      .map(details => details.closest('li').dataset.workspaceId));
    list.replaceChildren(...workspaces.map(workspace => {
      const card = workspaceCard(workspace);
      card.querySelector('details').open = expanded.has(workspace.id);
      return card;
    }));
    status.textContent = workspaces.length
      ? `${workspaces.length} ${workspaces.length === 1 ? 'workspace' : 'workspaces'}`
      : 'No workspaces yet.';
  } catch {
    if (revision === listRevision) status.textContent = 'Couldn’t load workspaces.';
  }
}

linksInput.addEventListener('input', event => showLinkPreview(event.inputType === 'insertFromPaste'));
linksInput.addEventListener('change', () => showLinkPreview(true));
choices.addEventListener('change', () => showLinkPreview(true));
document.querySelector('#new-workspace').addEventListener('click', () => openEditor());
document.querySelector('#cancel-workspace').addEventListener('click', () => {
  if (!save.disabled) editor.close();
});
editor.addEventListener('cancel', event => {
  if (save.disabled) event.preventDefault();
});
editor.addEventListener('close', () => {
  if (!editor.open && editorSource) {
    focusAddButton(editorSource.tabId);
    editorSource = undefined;
  }
});
cancelAdd.addEventListener('click', () => addDialog.close());
addDialog.addEventListener('cancel', event => {
  if (addSession?.saving) event.preventDefault();
});
addDialog.addEventListener('close', () => {
  if (addDialog.open || !addSession) return;
  if (!editor.open) focusAddButton(addSession.tabId);
  addSession = undefined;
});
createFromTab.addEventListener('click', () => {
  const session = addSession;
  addDialog.close();
  openEditor(undefined, session);
});
addForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!addSession || confirmAdd.disabled || !destination.value) return;
  const session = addSession;
  const id = destination.value;
  session.saving = true;
  for (const control of [destination, confirmAdd, cancelAdd, createFromTab]) control.disabled = true;
  showAddStatus('Adding tab…');
  try {
    const result = await navigator.locks.request(id, async () => {
      const { [id]: workspace } = await chrome.storage.local.get(id);
      if (!workspace) return 'This workspace was deleted. Choose another workspace.';
      if (workspace.links.some(link => link.url === session.link.url)) return 'This tab is already in that workspace.';
      await chrome.storage.local.set({ [id]: { ...workspace, links: [...workspace.links, session.link] } });
      reportTabAdded(workspace.name);
      return '';
    });
    if (result) showAddStatus(result, true);
    else addDialog.close();
  } catch {
    showAddStatus('Couldn’t add this tab. Try again.', true);
  } finally {
    session.saving = false;
    for (const control of [destination, confirmAdd, cancelAdd, createFromTab]) control.disabled = false;
    if (addDialog.open) destination.focus();
  }
});
cancelNote.addEventListener('click', () => noteDialog.close());
noteDialog.addEventListener('cancel', event => {
  if (noteSession?.saving) event.preventDefault();
});
noteDialog.addEventListener('close', () => {
  if (noteDialog.open || !noteSession) return;
  const id = CSS.escape(noteSession.id);
  const trigger = list.querySelector(`[data-workspace-id="${id}"] [aria-controls="${noteDialog.id}"]`);
  (trigger ?? document.querySelector('#new-workspace')).focus({ preventScroll: true });
  noteSession = undefined;
});
noteForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (saveNote.disabled || !noteSession) return;
  const session = noteSession;
  const text = noteInput.value;
  session.saving = true;
  saveNote.disabled = true;
  cancelNote.disabled = true;
  noteInput.readOnly = true;
  showNoteStatus('Saving note…');
  let workspaceExists = true;
  try {
    const records = await chrome.storage.local.get(session.id);
    workspaceExists = Boolean(records[session.id]);
    if (!workspaceExists) {
      showNoteStatus('This workspace was deleted.', true);
      return;
    }
    const key = noteKey(session.id);
    if (text.trim()) await chrome.storage.local.set({ [key]: text });
    else await chrome.storage.local.remove(key);
    noteDialog.close();
  } catch {
    showNoteStatus('Couldn’t save this note. Try again.', true);
  } finally {
    session.saving = false;
    cancelNote.disabled = false;
    saveNote.disabled = !workspaceExists;
    noteInput.readOnly = !workspaceExists;
    if (noteDialog.open) (workspaceExists ? noteInput : cancelNote).focus();
  }
});
remove.addEventListener('click', () => {
  if (!editing || save.disabled) return;
  deleting = editing;
  document.querySelector('#workspace-delete-message').textContent = `Remove “${deleting.name}” from Workspaces?`;
  deleteError.hidden = true;
  deleteDialog.showModal();
});
document.querySelector('#cancel-delete-workspace').addEventListener('click', () => {
  if (!confirmDelete.disabled) deleteDialog.close();
});
deleteDialog.addEventListener('cancel', event => {
  if (confirmDelete.disabled) event.preventDefault();
});
document.querySelector('#workspace-delete-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!deleting || confirmDelete.disabled) return;
  confirmDelete.disabled = true;
  deleteError.hidden = true;
  try {
    const { id } = deleting;
    await navigator.locks.request(id, () => chrome.storage.local.remove([id, noteKey(id)]));
    deleteDialog.close();
    editor.close();
    await refreshWorkspaces();
    document.querySelector('#new-workspace').focus();
  } catch {
    deleteError.hidden = false;
  } finally {
    confirmDelete.disabled = false;
  }
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (save.disabled) return;
  editorError();
  const name = nameInput.value.trim();
  if (!name) return editorError('Enter a workspace name.', nameInput);

  const links = new Map();
  for (const choice of choices.querySelectorAll('input:checked')) {
    links.set(choice.value, { url: choice.value, title: choice.dataset.title });
  }
  for (const line of linkLines()) {
    const url = inputUrl(line);
    if (!url) return editorError(`Enter a valid web address for “${line}”.`, linksInput);
    if (!links.has(url)) links.set(url, { url, title: url });
  }
  if (!links.size) return editorError('Add at least one link or choose an open tab.', linksInput);

  save.disabled = true;
  try {
    const id = editing?.id || prefix + crypto.randomUUID();
    const saved = await navigator.locks.request(id, async () => {
      const { [id]: workspace } = await chrome.storage.local.get(id);
      if (editing && !workspace) return false;
      const original = new Set(editing?.links.map(link => link.url));
      const latest = new Set(workspace?.links.map(link => link.url));
      for (const url of links.keys()) {
        if (original.has(url) && !latest.has(url)) links.delete(url);
      }
      for (const link of workspace?.links ?? []) {
        if (!original.has(link.url) && !links.has(link.url)) links.set(link.url, link);
      }
      if (!links.size) return false;
      await chrome.storage.local.set({
        [id]: { ...workspace, name, createdAt: workspace?.createdAt ?? Date.now(), links: [...links.values()] },
      });
      return true;
    });
    if (!saved) return editorError('This workspace changed. Reopen the editor to see the latest links.');
    if (editorSource && links.has(editorSource.link.url)) reportTabAdded(name);
    editor.close();
    await refreshWorkspaces();
    if (!document.querySelector('#workspaces-panel').hidden) {
      list.querySelector(`[data-workspace-id="${id}"] summary`)?.focus({ preventScroll: true });
    }
  } catch {
    editorError('Couldn’t save this workspace.');
  } finally {
    save.disabled = false;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.keys(changes).some(key => key.startsWith(prefix))) refreshWorkspaces();
});
refreshWorkspaces();
