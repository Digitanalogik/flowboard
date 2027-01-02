import { t } from '../i18n';
import type { Language } from '../i18n/language';

const LANGUAGES: [code: Language, name: string][] = [
  ['fi', 'Suomi'],
  ['en', 'English'],
];

export function LanguageSwitch({
  language,
  onChange,
}: {
  language: Language;
  onChange: (language: Language) => void;
}) {
  return (
    <div className="language-switch" role="group" aria-label={t('Language')}>
      {LANGUAGES.map(([code, name]) => (
        <button
          key={code}
          type="button"
          lang={code}
          title={name}
          aria-pressed={code === language}
          onClick={() => onChange(code)}
        >
          {code.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
