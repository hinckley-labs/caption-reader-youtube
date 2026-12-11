import type { PopupMessage, TabStatus } from '../shared/messages';
import { getSettings, updateSettings, type Settings, type TextSize } from '../shared/settings';

const statusEl = document.getElementById('status')!;
const openButton = document.getElementById('open-reader') as HTMLButtonElement;
const toggles = ['enabled', 'timestamps', 'follow', 'hideSoundTags'] as const;
const sizeGroup = document.getElementById('textSize')!;

function describe(status: TabStatus | null): string {
  switch (status?.state) {
    case 'ready':
      return `Transcript ready · ${status.words?.toLocaleString() ?? 0} words, about ${Math.max(1, Math.round((status.words ?? 0) / 238))} min to read`;
    case 'loading':
      return 'Reading captions…';
    case 'no-captions':
      return "This video doesn't have captions.";
    case 'error':
      return "Couldn't load this video's captions.";
    case 'off':
      return 'The transcript panel is turned off.';
    case 'idle':
      return 'Open a YouTube video to see its transcript.';
    default:
      return 'Open a YouTube video to see its transcript. (Already on one? Reload the page.)';
  }
}

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

async function send<T>(message: PopupMessage): Promise<T | null> {
  const id = await activeTabId();
  if (id === undefined) return null;
  try {
    return (await chrome.tabs.sendMessage(id, message)) as T;
  } catch {
    return null; // Not a YouTube tab, or it was open before the extension loaded.
  }
}

async function refreshStatus() {
  const status = await send<TabStatus>({ type: 'status' });
  statusEl.textContent = describe(status);
  openButton.hidden = status?.state !== 'ready';
}

function render(settings: Settings) {
  for (const key of toggles) (document.getElementById(key) as HTMLInputElement).checked = settings[key];
  for (const button of sizeGroup.querySelectorAll<HTMLButtonElement>('button')) {
    button.setAttribute('aria-checked', String(button.dataset.value === settings.textSize));
  }
}

for (const key of toggles) {
  document.getElementById(key)!.addEventListener('change', async (event) => {
    await updateSettings({ [key]: (event.target as HTMLInputElement).checked });
    if (key === 'enabled') setTimeout(refreshStatus, 300);
  });
}

sizeGroup.addEventListener('click', async (event) => {
  const value = (event.target as HTMLElement).closest('button')?.dataset.value as TextSize | undefined;
  if (value) render(await updateSettings({ textSize: value }));
});

openButton.addEventListener('click', async () => {
  await send({ type: 'openReader' });
  window.close();
});

getSettings().then(render);
refreshStatus();
