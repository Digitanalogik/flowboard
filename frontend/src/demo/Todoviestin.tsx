import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import App from '../App';
import { Brand } from './Brand';
import { DemoBar } from './DemoBar';
import { LanguageSwitch } from './LanguageSwitch';
import {
  rememberLanguage,
  savedLanguage,
  speak,
  type Language,
} from './language';
import { translateColumns } from './storage';

/** The whole page: the same app as on a server, with a brand and a language. */
export function Todoviestin() {
  const queryClient = useQueryClient();
  const [language, setLanguage] = useState(savedLanguage);

  function change(next: Language) {
    rememberLanguage(next);
    speak(next);
    translateColumns();
    // Draws everything again. No component here is memoised, so none of them
    // keeps the old words, and an open dialog and the focus stay as they are.
    setLanguage(next);
    void queryClient.invalidateQueries();
  }

  const languageSwitch = (
    <LanguageSwitch language={language} onChange={change} />
  );
  return (
    <>
      <App name="Todoviestin" brand={<Brand />} headerExtra={languageSwitch} />
      <DemoBar languageSwitch={languageSwitch} />
    </>
  );
}
