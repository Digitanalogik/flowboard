import App from './App';
import { LanguageSwitch } from './components/LanguageSwitch';
import { useLanguage } from './i18n/useLanguage';

/** The app on a server. `src/demo` has the other edition. */
export function Flowboard() {
  const [language, change] = useLanguage();
  return (
    <App
      languageSwitch={<LanguageSwitch language={language} onChange={change} />}
    />
  );
}
