import { useCallback } from 'preact/hooks';
import { createStore, useStore } from './store.js';

export const LANGS = ['ja', 'en', 'zh', 'ko', 'vi'];
export const LANG_NAMES = { ja: '日本語', en: 'English', zh: '中文', ko: '한국어', vi: 'Tiếng Việt' };
export const HTML_LANG = { ja: 'ja', en: 'en', zh: 'zh-Hans', ko: 'ko', vi: 'vi' };
/** Code page of zip archives made by older Windows versions in each locale. */
export const ZIP_ENCODING = { ja: 'CP932', zh: 'GB18030', ko: 'CP949', vi: 'CP1258', en: 'CP1252' };

const loaders = {
  ja: () => import('../locales/ja.js'),
  en: () => import('../locales/en.js'),
  zh: () => import('../locales/zh.js'),
  ko: () => import('../locales/ko.js'),
  vi: () => import('../locales/vi.js'),
};

export const i18n = createStore({ lang: 'en', dict: {} });

export function translate(dict, key, vars) {
  const text = (vars?.n === 1 && dict[key + '#one']) || (dict[key] ?? key);
  return vars ? text.replace(/\{(\w+)\}/g, (_, name) => (vars[name] ?? '')) : text;
}

export const t = (key, vars) => translate(i18n.get().dict, key, vars);
export const currentLang = () => i18n.get().lang;

export function useT() {
  const dict = useStore(i18n, (s) => s.dict);
  return useCallback((key, vars) => translate(dict, key, vars), [dict]);
}

export const useLang = () => useStore(i18n, (s) => s.lang);

export async function setLanguage(lang) {
  const code = LANGS.includes(lang) ? lang : 'en';
  const dict = (await loaders[code]()).default;
  i18n.set({ lang: code, dict });
  if (typeof document !== 'undefined') document.documentElement.lang = HTML_LANG[code];
  return code;
}

/** First supported language among the browser's preferences. */
export function detectLanguage(preferred = globalThis.navigator?.languages || []) {
  for (const tag of preferred) {
    const code = String(tag).toLowerCase().split('-')[0];
    if (LANGS.includes(code)) return code;
  }
  return 'en';
}

/** Language fixed by the address ("/ja/"), if any. */
export const langFromPath = (pathname) => (/\/(ja|en|zh|ko|vi)\/(index\.html)?$/.exec(pathname) || [])[1] || null;
