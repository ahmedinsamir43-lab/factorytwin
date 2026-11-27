import { useState } from 'react';
import { translate, type Locale, type MessageKey } from '../i18n';

export function App() {
  const [locale, setLocale] = useState<Locale>('de');
  const t = (key: MessageKey) => translate(locale, key);

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>{t('app.title')}</h1>
          <p className="subtitle">{t('app.subtitle')}</p>
        </div>
        <label className="locale">
          {t('app.language')}
          <select
            value={locale}
            onChange={(e) => {
              setLocale(e.target.value as Locale);
            }}
          >
            <option value="de">Deutsch</option>
            <option value="en">English</option>
          </select>
        </label>
      </header>
      <main className="app-main">
        <p className="status">{t('app.status')}</p>
        <p className="note">{t('app.dataNote')}</p>
      </main>
    </div>
  );
}
