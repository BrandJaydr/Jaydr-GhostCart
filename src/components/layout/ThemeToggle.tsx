'use client';

import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';

export type ThemeChoice = 'light' | 'dark' | 'system';
const CHANGE_EVENT = 'gc-theme-change';
const STORAGE_KEY = 'gc-theme';
const ORDER: ThemeChoice[] = ['system', 'light', 'dark'];

/** Applies the stored theme choice to <html>; mirrors the inline script in the root layout. */
export function applyTheme(choice: ThemeChoice): void {
  const dark =
    choice === 'dark' ||
    (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);
}

/** Store + apply a theme choice and let every toggle on the page update. */
export function setThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Storage unavailable: the choice still applies for this page view.
  }
  applyTheme(choice);
  window.dispatchEvent(new CustomEvent<ThemeChoice>(CHANGE_EVENT, { detail: choice }));
}

function readChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>('system');

  useEffect(() => {
    setChoice(readChoice());
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (readChoice() === 'system') applyTheme('system');
    };
    const onPick = (e: Event) => setChoice((e as CustomEvent<ThemeChoice>).detail);
    media.addEventListener('change', onChange);
    window.addEventListener(CHANGE_EVENT, onPick);
    return () => {
      media.removeEventListener('change', onChange);
      window.removeEventListener(CHANGE_EVENT, onPick);
    };
  }, []);

  const next = ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length]!;
  const Icon = choice === 'dark' ? Moon : choice === 'light' ? Sun : Monitor;
  const label = `Theme: ${choice}. Switch to ${next}`;

  return (
    <button
      type="button"
      className="btn-ghost h-10 w-10 px-0"
      aria-label={label}
      title={label}
      onClick={() => setThemeChoice(next)}
    >
      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
    </button>
  );
}

/** Runs before paint (see layout.tsx) so the page never flashes the wrong theme. */
export const THEME_INIT_SCRIPT = `(function(){try{var c=localStorage.getItem('${STORAGE_KEY}');var d=c==='dark'||(c!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var e=document.documentElement;e.classList.toggle('dark',d);e.classList.toggle('light',!d);}catch(_){}})();`;
