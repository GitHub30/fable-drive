import { hydrate, render } from 'preact';
import { App } from './components/app.jsx';
import { initApp } from './lib/actions.js';
import { detectLanguage, langFromPath, setLanguage, t } from './lib/i18n.js';
import { SITE } from './lib/site.js';
import { app, proxies, settings } from './lib/state.js';

async function start() {
  const root = document.getElementById('app');
  const lang = langFromPath(location.pathname) || settings.get().lang || detectLanguage();
  await setLanguage(lang);
  document.title = t('meta.title');
  // The page arrives pre-rendered for first-time visitors in the page's language; anything else is drawn afresh.
  initApp();
  const fresh = document.documentElement.classList.contains('boot') || root.dataset.lang !== lang || proxies.get().list.length > 0;
  if (fresh) {
    root.textContent = '';
    render(<App />, root);
  } else {
    hydrate(<App />, root);
  }
  document.documentElement.classList.remove('boot');
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const announce = (worker) => worker && navigator.serviceWorker.controller && app.set({ update: worker });
  navigator.serviceWorker.register(SITE + 'sw.js', { scope: SITE }).then((registration) => {
    announce(registration.waiting);
    // Once a drive is in use, fetch the editor in the background so that it also opens offline.
    navigator.serviceWorker.ready.then((ready) => {
      if (proxies.get().list.length && !navigator.connection?.saveData) setTimeout(() => ready.active?.postMessage('warm'), 5000);
    });
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => worker.state === 'installed' && announce(worker));
    });
  }).catch(() => { /* offline support is optional */ });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || !app.get().update) return;
    reloading = true;
    location.reload();
  });
}

start();
if (document.readyState === 'complete') registerServiceWorker();
else addEventListener('load', registerServiceWorker);
