const settings = document.querySelector('#settings');
const settingsButton = document.querySelector('#settings-button');
const radios = [...settings.querySelectorAll('input[name="theme"]')];
const themeError = document.querySelector('#theme-error');

function applyTheme(value) {
  if (value === 'lagoon') value = 'pop';
  if (value === 'peach') value = 'signal';
  const radio = radios.find(option => option.value === value) || radios[0];
  radio.checked = true;
  document.documentElement.dataset.theme = radio.value;
}

settingsButton.addEventListener('click', () => {
  themeError.hidden = true;
  settings.showModal();
  settings.querySelector('input:checked').focus();
});

settings.addEventListener('change', async event => {
  if (event.target.name !== 'theme') return;
  themeError.hidden = true;
  try {
    await chrome.storage.local.set({ theme: event.target.value });
  } catch {
    applyTheme(document.documentElement.dataset.theme);
    themeError.hidden = false;
  }
});

chrome.storage.local.get('theme').then(({ theme }) => applyTheme(theme)).catch(() => {});
chrome.storage.onChanged.addListener(({ theme }, area) => {
  if (area === 'local' && theme) applyTheme(theme.newValue);
});
