import { fi } from './fi';
import { fiServer } from './fiServer';
import { setLanguage } from './index';

export type Language = 'fi' | 'en';

const KEY = 'flowboard-language';

/** Finnish when the browser speaks it or its clock is in Finland. */
function firstLanguage(): Language {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return timeZone === 'Europe/Helsinki' ||
    navigator.languages.some(tag => tag.startsWith('fi'))
    ? 'fi'
    : 'en';
}

export function savedLanguage(): Language {
  const saved = localStorage.getItem(KEY);
  return saved === 'fi' || saved === 'en' ? saved : firstLanguage();
}

export function rememberLanguage(language: Language): void {
  try {
    localStorage.setItem(KEY, language);
  } catch {
    // The browser has no room left. The choice lasts until the next reload.
  }
}

/** From here on every text and date is in this language. */
export function speak(language: Language): void {
  if (language === 'fi') setLanguage(fi, 'fi', fiServer);
  else
    // British when the browser has no English: the day comes before the month.
    setLanguage(
      {},
      navigator.languages.find(tag => tag.startsWith('en')) ?? 'en-GB'
    );
  document.documentElement.lang = language;
}
