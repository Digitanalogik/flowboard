import { useQueryClient } from '@tanstack/react-query';
import App from '../App';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { useLanguage } from '../i18n/useLanguage';
import { Brand } from './Brand';
import { DemoBar } from './DemoBar';
import { translateColumns } from './storage';

/** The whole page: the same app as on a server, with a brand and a language. */
export function Todoviestin() {
  const queryClient = useQueryClient();
  const [language, change] = useLanguage(() => {
    translateColumns();
    void queryClient.invalidateQueries();
  });

  const languageSwitch = (
    <LanguageSwitch language={language} onChange={change} />
  );
  return (
    <>
      <App
        name="Todoviestin"
        brand={<Brand />}
        languageSwitch={languageSwitch}
        managesBoard={false}
      />
      <DemoBar languageSwitch={languageSwitch} />
    </>
  );
}
