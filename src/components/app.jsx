import { useEffect } from 'preact/hooks';
import { closeMenuOnScroll, openDialog, toast, uploadItems } from '../lib/actions.js';
import { useT } from '../lib/i18n.js';
import { app, proxies, settings } from '../lib/state.js';
import { useStore } from '../lib/store.js';
import { readDrop, readInput } from '../lib/uploads.js';
import { Browser } from './browser.jsx';
import { Sidebar, TopBar } from './chrome.jsx';
import { DialogHost } from './dialogs.jsx';
import { Upload } from './icons.jsx';
import { Landing } from './landing.jsx';
import { MenuHost, Toasts } from './ui.jsx';
import { UploadPanel } from './uploads.jsx';
import { Viewer } from './viewer.jsx';

const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes('Files');

export function App() {
  const t = useT();
  const drive = useStore(proxies, (s) => s.list.length > 0 && !!s.active);
  const modal = useStore(app, (s) => s.dialogs.length > 0);
  const viewing = useStore(app, (s) => !!s.route.file) && drive;
  const dropping = useStore(app, (s) => s.dropping);
  const update = useStore(app, (s) => s.update);

  // First visit: explain how to get and connect a proxy.
  useEffect(() => {
    if (!drive && !settings.get().welcomed && !app.get().dialogs.length) openDialog('setup');
  }, []);

  useEffect(() => {
    if (!update) return;
    toast(t('update.ready'), { duration: 0, action: { label: t('update.reload'), onSelect: () => update.postMessage('skip-waiting') } });
  }, [update]);

  // Dropping files anywhere uploads them into the open folder.
  useEffect(() => {
    if (!drive) return undefined;
    let depth = 0;
    const enter = (event) => {
      if (!hasFiles(event)) return;
      depth++;
      app.set({ dropping: true });
    };
    const leave = (event) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) app.set({ dropping: false });
    };
    const over = (event) => hasFiles(event) && event.preventDefault();
    const drop = async (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      app.set({ dropping: false });
      if (app.get().dialogs.length || app.get().route.file) return;
      const { files, dirs } = await readDrop(event.dataTransfer);
      uploadItems(files, app.get().route.dir, dirs);
    };
    addEventListener('dragenter', enter);
    addEventListener('dragleave', leave);
    addEventListener('dragover', over);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('dragenter', enter);
      removeEventListener('dragleave', leave);
      removeEventListener('dragover', over);
      removeEventListener('drop', drop);
    };
  }, [drive]);

  const onPick = (event) => {
    const items = readInput(event.currentTarget);
    event.currentTarget.value = '';
    uploadItems(items);
  };

  return (
    <>
      <div class={`shell ${drive ? 'shell-drive' : 'shell-landing'}`} inert={modal || viewing} onScrollCapture={closeMenuOnScroll}>
        <a class="skip-link" href="#main">{t('nav.skip')}</a>
        <TopBar drive={drive} />
        {drive ? (
          <>
            <Sidebar />
            <Browser />
            <UploadPanel />
            <input id="pick-files" type="file" multiple hidden onChange={onPick} aria-label={t('action.uploadFiles')} />
            <input id="pick-folder" type="file" multiple webkitdirectory hidden onChange={onPick} aria-label={t('action.uploadFolder')} />
            {dropping && (
              <div class="drop-overlay" aria-hidden="true">
                <div class="drop-card"><Upload size={40} /><strong>{t('upload.dropTitle')}</strong><span>{t('upload.dropText')}</span></div>
              </div>
            )}
          </>
        ) : <Landing />}
      </div>
      {viewing && <Viewer inert={modal} />}
      <DialogHost />
      <MenuHost />
      <Toasts />
    </>
  );
}
