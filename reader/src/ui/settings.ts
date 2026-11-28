// Per-device preferences (theme, text size, voice…) kept in localStorage. Safe if storage is unavailable.
import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark' | 'sepia';
export interface Settings {
  theme: Theme;
  fontSize: number; // px
  lineHeight: number;
  engine: 'kokoro' | 'browser';
  kokoroVoice: string;
  browserVoice: string;
  pitch: number;
  volume: number;
  rate: number;
  wakeWord: 'whilePlaying' | 'always';
  useQwen: boolean;
  autoScroll: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  fontSize: 20, lineHeight: 1.7, engine: 'kokoro', kokoroVoice: 'af_heart', browserVoice: '', pitch: 1, volume: 1, rate: 1,
  wakeWord: 'whilePlaying', useQwen: true, autoScroll: true,
};

const KEY = 'murph-reader.settings.v1';

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
  } catch (err) {
    console.warn('settings.load: localStorage unavailable', { message: (err as Error).message });
    return DEFAULT_SETTINGS;
  }
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [s, setS] = useState<Settings>(load);
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (err) { console.warn('settings.save: localStorage unavailable', { message: (err as Error).message }); }
    document.documentElement.dataset.theme = s.theme;
    document.documentElement.style.setProperty('--reading-size', `${s.fontSize}px`);
    document.documentElement.style.setProperty('--reading-leading', String(s.lineHeight));
  }, [s]);
  const update = useCallback((patch: Partial<Settings>) => setS((prev) => ({ ...prev, ...patch })), []);
  return [s, update];
}
