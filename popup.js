import { siteFor } from './sites.js';
import { siteBadge } from './favicon.js';

const sections = [...document.querySelectorAll('[role="tab"]')];
const tabsStatus = document.querySelector('#tabs-status');
const tabsResults = document.querySelector('#tab-results');
const permission = { permissions: ['history'] };
const permissionCard = document.querySelector('#history-permission');
const allowHistory = document.querySelector('#allow-history');
const historyControls = document.querySelector('#history-controls');
const historyDate = document.querySelector('#history-date');
const historyDay = document.querySelector('#history-day');
const historyStatus = document.querySelector('#history-status');
const historyError = document.querySelector('#history-error');
const historyResults = document.querySelector('#history-results');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
let tabsRequest = 0;
let tabsRefresh;
let historyRequest = 0;

const today = new Date();
const dateParts = [today.getFullYear(), today.getMonth() + 1, today.getDate()];
historyDate.max = dateParts.map(part => String(part).padStart(2, '0')).join('-');
historyDate.value = historyDate.max;

function count(total, noun) {
  return `${total.toLocaleString()} ${noun}${total === 1 ? '' : 's'}`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function groupBySite(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const site = siteFor(entry.url);
    if (!groups.has(site)) groups.set(site, []);
    groups.get(site).push(entry);
  }
  return groups;
}

function groupHeading(tag, site, total, noun) {
  const heading = element(tag, 'group-heading');
  heading.append(element('span', '', site), element('span', '', count(total, noun)));
  return heading;
}

function entryFor({ title, url, faviconUrl, useOrigin, detail, current, open, onError }) {
  const item = document.createElement('li');
  const button = element('button', 'entry');
  button.type = 'button';
  button.title = url || title;
  if (current) button.setAttribute('aria-current', 'true');

  const label = element('span', 'entry-text');
  label.append(element('span', 'entry-title', title || url || 'Untitled tab'));
  if (title && url && title !== url) label.append(element('span', 'entry-address', url));
  button.append(siteBadge(url, { faviconUrl, useOrigin }), label);
  if (detail) button.append(detail);

  let opening = false;
  button.addEventListener('click', async () => {
    if (opening) return;
    opening = true;
    try {
      await open();
    } catch {
      onError();
    } finally {
      opening = false;
    }
  });
  item.append(button);
  return item;
}

function tabEntry(tab, activeWindow, status) {
  const current = tab.active && tab.windowId === activeWindow.id;
  const url = tab.url || tab.pendingUrl;
  const item = entryFor({
    title: tab.title,
    url,
    faviconUrl: tab.favIconUrl,
    useOrigin: true,
    detail: current ? element('span', 'entry-detail', 'Current') : null,
    current,
    open: async () => {
      const selected = await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(selected.windowId, { focused: true });
    },
    onError: () => { status.textContent = 'This tab is no longer available.'; },
  });
  item.dataset.tabId = tab.id;
  return item;
}

function replaceTabResults(results, fragment) {
  const focus = document.activeElement;
  const focusedTab = document.hasFocus() && results.contains(focus) && focus.closest('[data-tab-id]')?.dataset.tabId;
  results.replaceChildren(fragment);
  if (focusedTab) results.querySelector(`[data-tab-id="${focusedTab}"] .entry`)?.focus({ preventScroll: true });
}

async function showTabs() {
  const request = ++tabsRequest;
  try {
    const [tabs, activeWindow] = await Promise.all([
      chrome.tabs.query({}),
      chrome.windows.getCurrent(),
    ]);
    if (request !== tabsRequest) return;

    const sites = groupBySite(tabs);
    const groups = [...sites].sort(([left], [right]) => {
      if (left === null) return 1;
      if (right === null) return -1;
      return left.localeCompare(right);
    });
    const fragment = document.createDocumentFragment();
    for (const [site, siteTabs] of groups) {
      const heading = groupHeading('h2', site || 'Other tabs', siteTabs.length, 'tab');
      const list = document.createElement('ul');
      list.setAttribute('role', 'list');
      for (const tab of siteTabs) list.append(tabEntry(tab, activeWindow, tabsStatus));
      fragment.append(heading, list);
    }

    replaceTabResults(tabsResults, fragment);
    const windows = new Set(tabs.map(tab => tab.windowId)).size;
    tabsStatus.textContent = tabs.length
      ? `${count(tabs.length, 'open tab')} across ${count(windows, 'window')}`
      : 'No open tabs.';
  } catch {
    if (request === tabsRequest) tabsStatus.textContent = 'Couldn’t load open tabs.';
  }
}

function scheduleTabsRefresh() {
  clearTimeout(tabsRefresh);
  tabsRefresh = setTimeout(() => {
    if (!tabsResults.closest('[hidden]')) showTabs();
  }, 75);
}

function showHistoryError(message = '') {
  historyError.textContent = message;
  historyError.hidden = !message;
}

async function showHistory() {
  const request = ++historyRequest;
  showHistoryError();
  try {
    const granted = await chrome.permissions.contains(permission);
    if (request !== historyRequest) return;
    permissionCard.hidden = granted;
    historyControls.hidden = !granted;
    historyResults.replaceChildren();
    if (!granted) return;

    if (!historyDate.value || !historyDate.validity.valid) {
      historyStatus.textContent = 'Choose today or an earlier date.';
      return;
    }
    const start = new Date(`${historyDate.value}T00:00:00`);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    historyDay.textContent = historyDate.value === historyDate.max ? 'Today' : dateFormat.format(start);
    historyStatus.textContent = 'Loading visits…';
    const pages = await chrome.history.search({
      text: '',
      startTime: start.getTime(),
      endTime: end.getTime(),
      maxResults: 0, // Chrome treats zero as no result limit.
    });
    const visits = [];
    for (let index = 0; index < pages.length; index += 16) {
      if (request !== historyRequest) return;
      const batch = await Promise.all(pages.slice(index, index + 16).map(async page => {
        if (!page.url) return [];
        const entries = await chrome.history.getVisits({ url: page.url });
        return entries
          .filter(visit => visit.visitTime >= start.getTime() && visit.visitTime < end.getTime() &&
            visit.transition !== 'auto_subframe' && visit.transition !== 'manual_subframe')
          .map(visit => ({ url: page.url, title: page.title, time: visit.visitTime }));
      }));
      visits.push(...batch.flat());
    }
    if (request !== historyRequest) return;

    const fragment = document.createDocumentFragment();
    const groups = groupBySite(visits.sort((left, right) => right.time - left.time));
    for (const [site, siteVisits] of groups) {
      const heading = groupHeading('h3', site || 'Other pages', siteVisits.length, 'visit');
      const list = document.createElement('ol');
      list.setAttribute('role', 'list');
      for (const visit of siteVisits) {
        const time = element('time', 'entry-detail', timeFormat.format(visit.time));
        time.dateTime = new Date(visit.time).toISOString();
        list.append(entryFor({
          ...visit,
          detail: time,
          open: async () => {
            const { protocol } = new URL(visit.url);
            if (!['https:', 'http:', 'file:', 'chrome-extension:'].includes(protocol)) {
              throw new Error('Unsupported URL');
            }
            await chrome.tabs.create({ url: visit.url });
          },
          onError: () => showHistoryError('This page couldn’t be opened.'),
        }));
      }
      fragment.append(heading, list);
    }
    historyResults.replaceChildren(fragment);
    historyStatus.textContent = visits.length ? count(visits.length, 'visit') : 'No visits on this date.';
  } catch {
    if (request !== historyRequest) return;
    historyStatus.textContent = '';
    showHistoryError('Couldn’t load browsing history.');
  }
}

function selectSection(selected) {
  for (const section of sections) {
    const active = section === selected;
    section.setAttribute('aria-selected', active);
    section.tabIndex = active ? 0 : -1;
    document.getElementById(section.getAttribute('aria-controls')).hidden = !active;
  }
  if (selected.id === 'history-tab') showHistory();
  else {
    historyRequest++;
    if (selected.id === 'tabs-tab') showTabs();
  }
}

for (const [index, section] of sections.entries()) {
  section.addEventListener('click', () => selectSection(section));
  section.addEventListener('keydown', event => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    let next = index + (event.key === 'ArrowLeft' ? -1 : 1);
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = sections.length - 1;
    const target = sections[(next + sections.length) % sections.length];
    selectSection(target);
    target.focus();
  });
}

allowHistory.addEventListener('click', async () => {
  showHistoryError();
  allowHistory.disabled = true;
  try {
    if (await chrome.permissions.request(permission)) {
      await showHistory();
      if (!historyControls.hidden) historyDate.focus();
    } else {
      showHistoryError('Chrome history access wasn’t granted.');
    }
  } catch {
    showHistoryError('Couldn’t request access to Chrome history.');
  } finally {
    allowHistory.disabled = false;
    if (!permissionCard.hidden && !document.querySelector('#history-panel').hidden) allowHistory.focus();
  }
});

historyDate.addEventListener('change', showHistory);
chrome.tabs.onCreated.addListener(scheduleTabsRefresh);
chrome.tabs.onRemoved.addListener(scheduleTabsRefresh);
chrome.tabs.onActivated.addListener(scheduleTabsRefresh);
chrome.tabs.onAttached.addListener(scheduleTabsRefresh);
chrome.tabs.onUpdated.addListener((_id, { title, url, favIconUrl, groupId }) => {
  if (title !== undefined || url !== undefined || favIconUrl !== undefined || groupId !== undefined) {
    scheduleTabsRefresh();
  }
});
chrome.tabs.onMoved.addListener(scheduleTabsRefresh);
chrome.windows.getCurrent()
  .then(window => chrome.runtime.sendMessage({ type: 'arrange-tabs', windowId: window.id }))
  .catch(() => {});
showTabs();
