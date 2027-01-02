import { useState } from 'react';
import {
  rememberLanguage,
  savedLanguage,
  speak,
  type Language,
} from './language';

/** The language of the page and a way to change it without a reload. */
export function useLanguage(
  afterChange?: () => void
): [language: Language, change: (next: Language) => void] {
  const [language, setLanguage] = useState(savedLanguage);
  function change(next: Language) {
    rememberLanguage(next);
    speak(next);
    // Draws everything again. No component here is memoised, so none of them
    // keeps the old words, and an open dialog and the focus stay as they are.
    setLanguage(next);
    afterChange?.();
  }
  return [language, change];
}
