export type TextSize = 'small' | 'medium' | 'large';

export interface Settings {
  /** Show the transcript panel on video pages. */
  enabled: boolean;
  /** The panel is folded down to its header. */
  collapsed: boolean;
  timestamps: boolean;
  /** Keep the line being spoken in view while the video plays. */
  follow: boolean;
  hideSoundTags: boolean;
  textSize: TextSize;
  /** Caption language the viewer last picked; "" = the browser's language. */
  language: string;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  collapsed: false,
  timestamps: true,
  follow: true,
  hideSoundTags: true,
  textSize: 'medium',
  language: '',
};

const KEY = 'settings';
const TEXT_SIZES: TextSize[] = ['small', 'medium', 'large'];

export function sanitizeSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const bool = (key: keyof Settings) => (typeof s[key] === 'boolean' ? (s[key] as boolean) : (d[key] as boolean));
  return {
    enabled: bool('enabled'),
    collapsed: bool('collapsed'),
    timestamps: bool('timestamps'),
    follow: bool('follow'),
    hideSoundTags: bool('hideSoundTags'),
    textSize: TEXT_SIZES.includes(s.textSize as TextSize) ? (s.textSize as TextSize) : d.textSize,
    language: typeof s.language === 'string' ? s.language : d.language,
  };
}

export async function getSettings(): Promise<Settings> {
  const result = await chrome.storage.sync.get(KEY);
  return sanitizeSettings(result[KEY]);
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.sync.set({ [KEY]: next });
  return next;
}

export function onSettingsChanged(callback: (settings: Settings) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes[KEY]) callback(sanitizeSettings(changes[KEY].newValue));
  });
}
