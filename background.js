import { siteFor } from './sites.js';

const ungrouped = -1;
const pendingWindows = new Set();
let ordering = Promise.resolve();

function movableSite(tab) {
  if (tab.pinned || tab.groupId !== ungrouped || tab.splitViewId >= 0) return null;
  return siteFor(tab.pendingUrl || tab.url);
}

async function moveTab(tabs, tab, target, site) {
  const current = tabs.indexOf(tab);
  if (current === target) return;
  const live = await chrome.tabs.get(tab.id);
  if (live.windowId !== tab.windowId || movableSite(live) !== site || live.index !== current) {
    throw new Error('Tabs changed while arranging the window.');
  }
  const moved = await chrome.tabs.move(tab.id, { index: target });
  if (moved?.index !== target || moved.groupId !== ungrouped) {
    throw new Error('Chrome could not place the tab beside its site.');
  }
  tabs.splice(current, 1);
  tabs.splice(target, 0, tab);
}

async function arrangeTabs(windowId) {
  const tabs = await chrome.tabs.query({ windowId, windowType: 'normal' });
  tabs.sort((left, right) => left.index - right.index);
  const bySite = new Map();
  for (const tab of tabs) {
    const site = movableSite(tab);
    if (!site) continue;
    if (!bySite.has(site)) bySite.set(site, []);
    bySite.get(site).push(tab);
  }

  // An existing single-site Chrome group can anchor loose tabs without changing its members.
  for (let start = 0; start < tabs.length; start++) {
    const first = tabs[start];
    if (first.groupId === ungrouped) continue;
    let end = start;
    while (tabs[end + 1]?.groupId === first.groupId) end++;
    const anchor = tabs[end];
    const site = siteFor(anchor.pendingUrl || anchor.url);
    const neighbors = bySite.get(site);
    if (neighbors && tabs.slice(start, end + 1).every(tab => siteFor(tab.pendingUrl || tab.url) === site)) {
      bySite.delete(site);
      let previous = anchor;
      for (const tab of neighbors) {
        const after = tabs.indexOf(previous);
        const target = tabs.indexOf(tab) < after ? after : after + 1;
        await moveTab(tabs, tab, target, site);
        previous = tab;
      }
    }
    start = tabs.indexOf(anchor);
  }

  for (let index = 0; index < tabs.length; index++) {
    const site = movableSite(tabs[index]);
    const neighbors = bySite.get(site);
    if (!neighbors) continue;
    bySite.delete(site);

    for (let offset = 1; offset < neighbors.length; offset++) {
      await moveTab(tabs, neighbors[offset], index + offset, site);
    }
  }
}

function scheduleArrangement(windowId) {
  if (pendingWindows.has(windowId)) return;
  pendingWindows.add(windowId);
  ordering = ordering.then(async () => {
    pendingWindows.delete(windowId);
    try {
      await arrangeTabs(windowId);
    } catch {
      await new Promise(resolve => setTimeout(resolve, 200));
      await arrangeTabs(windowId);
    }
  }).catch(error => console.warn('Tabs by Site could not arrange tabs.', error));
}

async function arrangeOpenWindows() {
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  for (const window of windows) scheduleArrangement(window.id);
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch(error => console.warn('Tabs by Site could not configure the side panel.', error));
  arrangeOpenWindows();
});
chrome.runtime.onStartup.addListener(arrangeOpenWindows);
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === 'arrange-tabs' && sender.url === chrome.runtime.getURL('popup.html')) {
    scheduleArrangement(message.windowId);
  }
});
chrome.tabs.onCreated.addListener(tab => scheduleArrangement(tab.windowId));
chrome.tabs.onUpdated.addListener((_id, changes, tab) => {
  if (changes.url !== undefined || changes.pinned !== undefined || changes.groupId !== undefined) {
    scheduleArrangement(tab.windowId);
  }
});
chrome.tabs.onAttached.addListener((_id, info) => scheduleArrangement(info.newWindowId));
chrome.tabs.onMoved.addListener((_id, info) => scheduleArrangement(info.windowId));
chrome.tabs.onReplaced.addListener(id => {
  chrome.tabs.get(id).then(tab => scheduleArrangement(tab.windowId)).catch(() => {});
});
