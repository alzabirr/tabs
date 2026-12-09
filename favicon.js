import { siteFor } from './sites.js';

let defaultIcon;

function cachedFavicon(url) {
  const favicon = new URL(chrome.runtime.getURL('/_favicon/'));
  favicon.searchParams.set('pageUrl', url);
  favicon.searchParams.set('size', '32');
  return favicon.href;
}

function signature(image) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, 8, 8);
  return context.getImageData(0, 0, 8, 8).data.join(',');
}

function defaultIconSignature() {
  if (!defaultIcon) {
    const icon = new Image();
    icon.src = cachedFavicon('https://missing-favicon.invalid/');
    defaultIcon = icon.decode().then(() => signature(icon)).catch(() => null);
  }
  return defaultIcon;
}

export function siteBadge(url, { faviconUrl, useOrigin = false } = {}) {
  const site = siteFor(url);
  const badge = document.createElement('span');
  badge.className = 'entry-mark';
  badge.textContent = site ? site[0].toUpperCase() : '•';
  badge.setAttribute('aria-hidden', 'true');
  if (!site) return badge;

  const sources = [cachedFavicon(url)];
  if (/^(https?:|data:image\/)/i.test(faviconUrl ?? '')) sources.push(faviconUrl);
  if (useOrigin) sources.push(new URL('/favicon.ico', url).href);

  const icon = document.createElement('img');
  icon.alt = '';
  icon.loading = 'lazy';
  icon.referrerPolicy = 'no-referrer';
  icon.style.visibility = 'hidden';
  let sourceIndex = 0;

  function nextIcon() {
    if (!badge.isConnected) return;
    sourceIndex++;
    if (sourceIndex < sources.length) icon.src = sources[sourceIndex];
    else icon.remove();
  }

  icon.addEventListener('load', async () => {
    if (sourceIndex === 0 && signature(icon) === await defaultIconSignature()) {
      nextIcon();
      return;
    }
    badge.replaceChildren(icon);
    icon.style.visibility = '';
  });
  icon.addEventListener('error', nextIcon);
  icon.src = sources[0];
  badge.append(icon);
  return badge;
}
