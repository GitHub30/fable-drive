import { useEffect, useState } from 'preact/hooks';
import cn from 'flag-icons/flags/4x3/cn.svg';
import jp from 'flag-icons/flags/4x3/jp.svg';
import kr from 'flag-icons/flags/4x3/kr.svg';
import us from 'flag-icons/flags/4x3/us.svg';
import vn from 'flag-icons/flags/4x3/vn.svg';
import { changeLanguage, clearSearch, go, openDialog, runSearch, selectProxy, setTheme } from '../lib/actions.js';
import { formatBytes } from '../lib/files.js';
import { HTML_LANG, LANGS, LANG_NAMES, useLang, useT } from '../lib/i18n.js';
import { APP_NAME, REPO } from '../lib/site.js';
import { app, proxies, settings } from '../lib/state.js';
import { useStore } from '../lib/store.js';
import { ChevronDown, CloudOff, ExternalLink, HardDrive, Lock, Logo, Menu, Monitor, Moon, Plus, Search, Settings, Sun, Terminal, X } from './icons.jsx';
import { newItems } from './menus.js';
import { menuAt } from './ui.jsx';

const FLAGS = { ja: jp, en: us, zh: cn, ko: kr, vi: vn };

export function LanguageMenu() {
  const t = useT();
  const lang = useLang();
  const open = (event) => menuAt(event, LANGS.map((code) => ({
    label: LANG_NAMES[code], flag: FLAGS[code], checked: code === lang, lang: HTML_LANG[code], onSelect: () => changeLanguage(code),
  })), t('settings.language'));
  return (
    <button type="button" class="btn ghost lang-btn" aria-haspopup="menu" aria-label={`${t('settings.language')}: ${LANG_NAMES[lang]}`} onClick={open}>
      <img class="flag" src={FLAGS[lang]} alt="" width="20" height="15" />
      <span class="lang-name">{LANG_NAMES[lang]}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
  );
}

export function ThemeMenu() {
  const t = useT();
  const theme = useStore(settings, (s) => s.theme);
  const icons = { light: Sun, dark: Moon, system: Monitor };
  const Icon = icons[theme];
  const open = (event) => menuAt(event, ['light', 'dark', 'system'].map((value) => ({
    label: t('theme.' + value), icon: icons[value], checked: value === theme, onSelect: () => setTheme(value),
  })), t('settings.theme'));
  return (
    <button type="button" class="icon-btn" aria-haspopup="menu" aria-label={`${t('settings.theme')}: ${t('theme.' + theme)}`} onClick={open}>
      <Icon size={20} aria-hidden="true" />
    </button>
  );
}

function SearchBox() {
  const t = useT();
  const active = useStore(app, (s) => !!(s.filter || s.search));
  const [value, setValue] = useState('');
  useEffect(() => {
    if (!active) setValue('');
  }, [active]);
  const onInput = (event) => {
    setValue(event.currentTarget.value);
    app.set({ filter: event.currentTarget.value, search: null });
  };
  return (
    <form class="search" role="search" onSubmit={(event) => { event.preventDefault(); runSearch(value); }}>
      <Search size={18} aria-hidden="true" />
      <input type="search" name="q" value={value} placeholder={t('search.placeholder')} aria-label={t('search.placeholder')}
        autocomplete="off" enterkeyhint="search" onInput={onInput} />
      {value && (
        <button type="button" class="icon-btn sm" aria-label={t('search.clear')} onClick={clearSearch}><X size={16} aria-hidden="true" /></button>
      )}
    </form>
  );
}

export function TopBar({ drive }) {
  const t = useT();
  const online = useStore(app, (s) => s.online);
  return (
    <header class="topbar">
      {drive && (
        <button type="button" class="icon-btn only-narrow" aria-label={t('nav.menu')} onClick={() => app.set({ drawer: true })}>
          <Menu size={22} aria-hidden="true" />
        </button>
      )}
      <a class="brand" href={drive ? '#/' : './'} aria-label={APP_NAME}>
        <Logo />
        <span class="brand-name">{APP_NAME}</span>
      </a>
      {drive ? <SearchBox /> : <span class="grow" />}
      <div class="topbar-actions">
        {drive && !online && <span class="chip warn"><CloudOff size={16} aria-hidden="true" /><span class="chip-text">{t('status.offline')}</span></span>}
        <LanguageMenu />
        <ThemeMenu />
        {!drive && <button type="button" class="btn primary hide-narrow" onClick={() => openDialog('setup')}>{t('landing.cta')}</button>}
      </div>
    </header>
  );
}

export function Sidebar() {
  const t = useT();
  const lang = useLang();
  const { list, active } = useStore(proxies);
  const info = useStore(app, (s) => s.info);
  const drawer = useStore(app, (s) => s.drawer);
  const used = info?.total ? Math.max(0, info.total - (info.free || 0)) : 0;
  const percent = info?.total ? Math.min(100, Math.round((used / info.total) * 100)) : 0;
  const close = () => app.set({ drawer: false });
  return (
    <>
      {drawer && <div class="drawer-backdrop" onClick={close} />}
      <aside class={`sidebar ${drawer ? 'open' : ''}`} aria-label={t('nav.sidebar')}>
        <div class="drawer-head only-narrow">
          <span class="brand"><Logo /><span class="brand-name">{APP_NAME}</span></span>
          <button type="button" class="icon-btn" aria-label={t('action.close')} onClick={close}><X size={20} aria-hidden="true" /></button>
        </div>
        <button type="button" class="btn primary new-btn" aria-haspopup="menu" onClick={(event) => menuAt(event, newItems(t), t('action.new'))}>
          <Plus size={20} aria-hidden="true" />{t('action.new')}
        </button>
        <nav class="side-nav" aria-label={t('nav.proxies')}>
          <h2 class="side-title">{t('nav.proxies')}</h2>
          <ul class="side-list">
            {list.map((proxy) => (
              <li key={proxy.id}>
                <button type="button" class={`side-item ${proxy.id === active ? 'active' : ''}`} aria-current={proxy.id === active ? 'true' : undefined}
                  title={proxy.url} onClick={() => (proxy.id === active ? (go('/'), close()) : selectProxy(proxy.id))}>
                  <HardDrive size={18} aria-hidden="true" />
                  <span class="side-item-name">{proxy.name}</span>
                  {proxy.token && <Lock size={14} class="side-item-lock" role="img" aria-label={t('proxy.protected')} />}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" class="side-item subtle" onClick={() => openDialog('setup')}><Plus size={18} aria-hidden="true" /><span class="side-item-name">{t('proxy.add')}</span></button>
          <button type="button" class="side-item subtle" onClick={() => openDialog('proxies')}><Settings size={18} aria-hidden="true" /><span class="side-item-name">{t('proxy.manage')}</span></button>
          <button type="button" class="side-item subtle" onClick={() => openDialog('commands')}><Terminal size={18} aria-hidden="true" /><span class="side-item-name">{t('commands.title')}</span></button>
        </nav>
        <span class="grow" />
        {info?.total ? (
          <div class="storage">
            <div class="storage-title">{t('storage.title')}</div>
            <div class="meter" role="progressbar" aria-label={t('storage.title')} aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
              <span style={{ width: percent + '%' }} />
            </div>
            <div class="storage-text">{t('storage.used', { used: formatBytes(used, lang), total: formatBytes(info.total, lang) })}</div>
          </div>
        ) : null}
        <a class="side-link" href={REPO} target="_blank" rel="noopener">GitHub<ExternalLink size={14} aria-hidden="true" /></a>
      </aside>
    </>
  );
}
