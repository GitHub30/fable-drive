import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  client, closeViewer, copyLink, downloadEntries, errorText, loadListing, mayLeave, openDialog, openFile, setLeaveGuard, toast, toastError, syncRoute,
} from '../lib/actions.js';
import { MAX_EDIT_SIZE, canPreview, decodeText, formatBytes, formatDate, kindOf, visibleEntries } from '../lib/files.js';
import { useLang, useT } from '../lib/i18n.js';
import { hashFor, joinPath } from '../lib/paths.js';
import { app, settings } from '../lib/state.js';
import { useStore } from '../lib/store.js';
import { writeFile } from '../lib/uploads.js';
import { ArrowLeft, ChevronLeft, ChevronRight, CircleAlert, Download, EllipsisVertical, KindIcon, Link, Save, WrapText } from './icons.jsx';
import { entryItems } from './menus.js';
import { Modal, Spinner, menuAt } from './ui.jsx';

function Problem({ title, text, entry, children }) {
  const t = useT();
  return (
    <div class="state viewer-state">
      <CircleAlert size={44} class="state-icon" aria-hidden="true" />
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      <div class="state-actions">
        {children}
        {entry && <button type="button" class="btn primary" onClick={() => downloadEntries([entry])}><Download size={18} aria-hidden="true" />{t('action.download')}</button>}
      </div>
    </div>
  );
}

function ImageView({ entry, path }) {
  const t = useT();
  const c = client();
  // The file's own address first (served by the web server itself), then through the proxy.
  const sources = useMemo(() => [c.directUrl(path) + '?v=' + entry.mtime, c.fileUrl(path, { action: 'preview', params: { v: entry.mtime } }), c.fileUrl(path)], [path, entry.mtime]);
  const [step, setStep] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [loaded, setLoaded] = useState(false);
  if (step >= sources.length) return <Problem title={t('viewer.cannotShow')} text={t('viewer.cannotShowText')} entry={entry} />;
  return (
    <div class={`viewer-image ${zoom ? 'zoom' : ''}`}>
      {!loaded && <Spinner size={28} label={t('status.loading')} />}
      <img key={sources[step]} src={sources[zoom && step === 1 ? 2 : step]} alt={entry.name} class={loaded ? '' : 'pending'}
        ref={(img) => img && img.complete && img.naturalWidth && !loaded && setLoaded(true)}
        onLoad={() => setLoaded(true)} onError={() => setStep(step + 1)}
        onClick={() => setZoom(!zoom)} title={t(zoom ? 'viewer.fit' : 'viewer.zoom')} />
    </div>
  );
}

function MediaView({ entry, path, kind }) {
  const t = useT();
  const c = client();
  // First the file's own address (the web server handles seeking), then the proxy.
  const [tries, setTries] = useState(0);
  const setFailed = () => setTries((n) => n + 1);
  useEffect(() => setTries(0), [path]);
  if (tries > 1) return <Problem title={t('viewer.cannotPlay')} text={t('viewer.cannotPlayText')} entry={entry} />;
  const src = tries ? c.fileUrl(path) : c.directUrl(path);
  if (kind === 'audio') {
    return (
      <div class="viewer-audio">
        <KindIcon kind="audio" size={96} />
        <p class="break">{entry.name}</p>
        <audio key={src} src={src} controls autoplay preload="metadata" onError={() => setFailed(true)} />
      </div>
    );
  }
  const poster = entry.thumb ? c.fileUrl(path, { action: 'preview', params: { v: entry.mtime } }) : undefined;
  return <video key={src} class="viewer-video" src={src} poster={poster} controls autoplay playsinline preload="metadata" onError={() => setFailed(true)} />;
}

function PdfView({ entry, path }) {
  const t = useT();
  const c = client();
  const ref = useRef(null);
  const native = typeof navigator !== 'undefined' && navigator.pdfViewerEnabled && !new URLSearchParams(location.search).has('pdfjs');
  const [state, setState] = useState('loading');
  const [frame, setFrame] = useState('');
  // The built-in viewer gets the bytes as a PDF blob, never the server's address: whatever a (possibly hostile)
  // proxy sends can then only ever be read as a PDF, not run as a page inside the app.
  useEffect(() => {
    if (!native) return undefined;
    let gone = false;
    let made = '';
    setState('loading');
    setFrame('');
    c.read(path).then((response) => response.arrayBuffer()).then((buffer) => {
      if (gone) return;
      made = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
      setFrame(made);
      setState('ready');
    }).catch(() => !gone && setState('error'));
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  useEffect(() => {
    if (native) return undefined;
    let cleanup = null;
    let gone = false;
    setState('loading');
    import('../pdf.js')
      .then(({ renderPdf }) => renderPdf(ref.current, { url: c.url(path), headers: c.auth }))
      .then((stop) => { if (gone) stop(); else { cleanup = stop; setState('ready'); } })
      .catch(() => !gone && setState('error'));
    return () => { gone = true; cleanup?.(); };
  }, [path]);
  if (native && frame) return <iframe class="viewer-frame" src={frame} title={entry.name} />;
  if (state === 'error') return <Problem title={t('viewer.cannotShow')} text={t('viewer.cannotShowText')} entry={entry} />;
  return (
    <div class="viewer-pdf" ref={ref} tabIndex={0} aria-label={entry.name}>
      {state === 'loading' && <Spinner size={28} label={t('status.loading')} />}
    </div>
  );
}

const etagOf = (entry) => `"${Number(entry.mtime).toString(16)}-${Number(entry.size).toString(16)}"`;

function TextView({ entry, path, onReady }) {
  const t = useT();
  const host = useRef(null);
  const editor = useRef(null);
  const etag = useRef('');
  const format = useRef({ bom: false, eol: '\n' });   // written back as found: line endings and byte-order mark
  const [state, setState] = useState('loading');   // loading | ready | large | binary | error
  const [error, setError] = useState(null);
  const [info, setInfo] = useState({ readOnly: false, encoding: 'UTF-8', language: '' });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [wrap, setWrap] = useState(true);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const save = async () => {
    const c = client();
    if (!editor.current || !dirtyRef.current || saving || !c) return;
    setSaving(true);
    const text = editor.current.getText();
    const body = new Blob([format.current.bom ? '\uFEFF' : '', format.current.eol === '\n' ? text : text.replace(/\n/g, format.current.eol)], { type: 'application/octet-stream' });
    try {
      let saved;
      try {
        saved = await writeFile(c.proxy.id, path, body, etag.current);
      } catch (err) {
        if (err.code !== 'precondition_failed') throw err;
        const overwrite = await openDialog('confirm', { title: t('editor.changedTitle'), message: t('editor.changedText'), confirm: t('editor.overwrite'), danger: true });
        if (!overwrite) return;
        saved = await writeFile(c.proxy.id, path, body);
      }
      etag.current = etagOf(saved);
      setDirty(false);
      toast(t('editor.saved'), { type: 'success', duration: 2500 });
      loadListing();
    } catch (err) {
      toastError(err);
    } finally {
      setSaving(false);
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    let gone = false;
    setState('loading');
    setDirty(false);
    if (entry.size > MAX_EDIT_SIZE) {
      setState('large');
      return undefined;
    }
    (async () => {
      try {
        const [response, module] = await Promise.all([client().read(path), import('../editor.js')]);
        const decoded = decodeText(await response.arrayBuffer());
        if (gone) return;
        if (!decoded) return setState('binary');
        etag.current = response.headers.get('ETag') || '';
        const readOnly = decoded.encoding !== 'UTF-8';
        format.current = { bom: decoded.bom, eol: decoded.eol };
        setInfo({ readOnly, encoding: decoded.encoding, language: module.languageName(entry.name) });
        setState('ready');
        editor.current = module.createEditor({
          parent: host.current, doc: decoded.text, filename: entry.name, readOnly,
          onChange: () => setDirty(true), onSave: () => saveRef.current(),
        });
        if (matchMedia('(hover: hover)').matches) editor.current.focus();
      } catch (err) {
        if (!gone) { setError(err); setState('error'); }
      }
    })();
    return () => {
      gone = true;
      editor.current?.destroy();
      editor.current = null;
    };
  }, [path]);

  // Unsaved text is protected against Back, closing the viewer and closing the tab. (A layout effect, so that
  // the guard is gone in the same instant in which the screen shows the text as saved.)
  useLayoutEffect(() => {
    if (!dirty) return undefined;
    setLeaveGuard(() => !dirtyRef.current || openDialog('confirm', { title: t('editor.discardTitle'), message: t('editor.discardText'), confirm: t('editor.discard'), danger: true }));
    const warn = (event) => event.preventDefault();
    addEventListener('beforeunload', warn);
    return () => {
      setLeaveGuard(null);
      removeEventListener('beforeunload', warn);
    };
  }, [dirty]);

  useEffect(() => {
    onReady(state === 'ready' ? (
      <>
        <button type="button" class={`icon-btn hide-narrow ${wrap ? 'on' : ''}`} aria-pressed={wrap} aria-label={t('editor.wrap')} title={t('editor.wrap')}
          onClick={() => { editor.current?.setWrap(!wrap); setWrap(!wrap); }}><WrapText size={20} aria-hidden="true" /></button>
        {!info.readOnly && (
          <button type="button" class="btn primary sm" disabled={!dirty || saving} onClick={save}>
            {saving ? <Spinner size={16} /> : <Save size={16} aria-hidden="true" />}<span>{t('action.save')}</span>
          </button>
        )}
      </>
    ) : null);
  }, [state, dirty, saving, wrap, info.readOnly]);
  useEffect(() => () => onReady(null), []);

  if (state === 'large') return <Problem title={t('editor.tooLarge')} text={t('editor.tooLargeText', { size: formatBytes(MAX_EDIT_SIZE) })} entry={entry} />;
  if (state === 'binary') return <Problem title={t('editor.binary')} text={t('editor.binaryText')} entry={entry} />;
  if (state === 'error') return <Problem title={t('state.error')} text={errorText(error)} entry={entry} />;
  return (
    <div class="viewer-text">
      {state === 'loading' && <Spinner size={28} label={t('status.loading')} />}
      <div class="editor-host" ref={host} />
      {state === 'ready' && (
        <div class="editor-status">
          <span>{info.language || t('editor.plain')}</span>
          <span>{info.encoding}</span>
          {info.readOnly && <span class="warn-text">{t('editor.readOnly')}</span>}
          <span class="grow" />
          <span role="status">{dirty ? t('editor.unsaved') : ''}</span>
        </div>
      )}
    </div>
  );
}

export function Viewer({ inert }) {
  const t = useT();
  const lang = useLang();
  const { route, listing, filter } = useStore(app);
  const { sort, desc } = useStore(settings);
  const [asText, setAsText] = useState(false);
  const [tools, setTools] = useState(null);
  const dir = route.dir;
  const files = useMemo(() => visibleEntries(listing.entries, { filter, sort, desc, lang }).filter((e) => e.type !== 'dir'), [listing.entries, filter, sort, desc, lang]);
  const entry = listing.entries.find((e) => e.type !== 'dir' && e.name === route.file);
  useEffect(() => setAsText(false), [route.file]);
  // "#/docs" names a folder without its closing slash: show the folder.
  const folder = !entry && route.file && listing.entries.some((e) => e.type === 'dir' && e.name === route.file);
  useEffect(() => {
    if (!folder) return;
    history.replaceState(null, '', hashFor(joinPath(dir, route.file)));
    syncRoute();
  }, [folder]);

  if (!route.file) return null;
  if (!entry) {
    const waiting = listing.status === 'loading' || listing.busy;
    return (
      <Modal title={route.file} size="full" bare inert={inert} onClose={closeViewer}>
        <header class="viewer-bar">
          <button type="button" class="icon-btn" aria-label={t('action.close')} onClick={closeViewer}><ArrowLeft size={22} aria-hidden="true" /></button>
          <div class="viewer-title"><span class="viewer-name">{route.file}</span></div>
        </header>
        <div class="viewer-body">
          {waiting ? <Spinner size={28} label={t('status.loading')} /> : <Problem title={t('state.notFound')} text={t('err.not_found')} />}
        </div>
      </Modal>
    );
  }

  const path = joinPath(dir, entry.name);
  const kind = asText ? 'text' : kindOf(entry);
  const index = files.findIndex((e) => e.name === entry.name);
  const step = async (delta) => {
    const next = files[index + delta];
    if (next && (await mayLeave())) openFile(dir, next.name, true);
  };
  const onKeyDown = (event) => {
    if (event.target.closest('.cm-editor, input, textarea, video, audio') || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'ArrowRight') step(1);
  };
  const menu = (event) => menuAt(event, entryItems(entry, t, {
    inViewer: true,
    after: {
      rename: (name) => name && openFile(dir, name, true),
      remove: (done) => done && closeViewer(),
    },
  }), entry.name);

  let body;
  if (kind === 'image') body = <ImageView key={path} entry={entry} path={path} />;
  else if (kind === 'video' || kind === 'audio') body = <MediaView entry={entry} path={path} kind={kind} />;
  else if (kind === 'pdf') body = <PdfView entry={entry} path={path} />;
  else if (kind === 'text') body = <TextView key={path} entry={entry} path={path} onReady={setTools} />;
  else {
    body = (
      <Problem title={t('viewer.noPreview')} text={t('viewer.noPreviewText')} entry={entry}>
        {entry.size <= MAX_EDIT_SIZE && <button type="button" class="btn" onClick={() => setAsText(true)}>{t('viewer.openAsText')}</button>}
      </Problem>
    );
  }

  return (
    <Modal title={entry.name} size="full" bare inert={inert} onClose={closeViewer}>
      <div class="viewer-wrap" onKeyDown={onKeyDown}>
      <header class="viewer-bar">
        <button type="button" class="icon-btn" aria-label={t('action.close')} title={t('action.close')} onClick={closeViewer}><ArrowLeft size={22} aria-hidden="true" /></button>
        <KindIcon kind={kindOf(entry)} size={22} />
        <div class="viewer-title">
          <span class="viewer-name">{entry.name}</span>
          <span class="viewer-sub">{formatBytes(entry.size, lang)} · {formatDate(entry.mtime, lang)}</span>
        </div>
        <div class="viewer-tools">
          {kind === 'text' && tools}
          <button type="button" class="icon-btn hide-narrow" aria-label={t('action.copyLink')} title={t('action.copyLink')} onClick={() => copyLink(entry)}><Link size={20} aria-hidden="true" /></button>
          <button type="button" class="icon-btn" aria-label={t('action.download')} title={t('action.download')} onClick={() => downloadEntries([entry])}><Download size={20} aria-hidden="true" /></button>
          <button type="button" class="icon-btn" aria-haspopup="menu" aria-label={t('action.more')} title={t('action.more')} onClick={menu}><EllipsisVertical size={20} aria-hidden="true" /></button>
        </div>
      </header>
      <div class={`viewer-body is-${kind}`}>
        {body}
        {files.length > 1 && canPreview(entry) && (
          <>
            <button type="button" class="viewer-nav prev" disabled={index <= 0} aria-label={t('viewer.previous')} title={t('viewer.previous')} onClick={() => step(-1)}>
              <ChevronLeft size={26} aria-hidden="true" /></button>
            <button type="button" class="viewer-nav next" disabled={index < 0 || index >= files.length - 1} aria-label={t('viewer.next')} title={t('viewer.next')} onClick={() => step(1)}>
              <ChevronRight size={26} aria-hidden="true" /></button>
          </>
        )}
      </div>
      </div>
    </Modal>
  );
}
