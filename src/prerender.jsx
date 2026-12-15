// Server-side rendering of the landing page, used by the build to pre-render one page per language.
import { renderToString } from 'preact-render-to-string';
import { App } from './components/app.jsx';
import { FAQ_KEYS, FEATURE_KEYS } from './components/landing.jsx';
import { HTML_LANG, LANGS, LANG_NAMES, i18n, setLanguage } from './lib/i18n.js';

export { FAQ_KEYS, FEATURE_KEYS, HTML_LANG, LANGS, LANG_NAMES };

export async function renderPage(lang) {
  await setLanguage(lang);
  return { html: renderToString(<App />), dict: i18n.get().dict };
}
