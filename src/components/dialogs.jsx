import { useEffect, useState } from 'preact/hooks';
import {
  client, closeDialog, connectProxy, errorText, linkFor, openDialog, pathOf, removeProxy, selectProxy, toast, toastError,
} from '../lib/actions.js';
import { TOOLS, TOOL_NAMES, commandsFor } from '../lib/commands.js';
import { copyText, downloadBlob, formatBytes, formatDate, kindOf } from '../lib/files.js';
import { useLang, useT } from '../lib/i18n.js';
import { joinPath, parentOf, segmentsOf } from '../lib/paths.js';
import { PROXY_DOWNLOAD, PROXY_FILE } from '../lib/site.js';
import { activeProxy, app, proxies, settings } from '../lib/state.js';
import { useStore } from '../lib/store.js';
import { ArrowUp, ChevronRight, Copy, Download, Folder, HardDrive, KeyRound, KindIcon, Lock, Pencil, Plus, Trash2 } from './icons.jsx';
import { CopyField, Modal, Spinner } from './ui.jsx';

const TOKEN_RULE = /^[A-Za-z0-9._~+-]{1,128}$/;
/** A name nobody can guess, e.g. "k3v9x2ap7mq4.php". */
function randomFileName() {
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return [...crypto.getRandomValues(new Uint8Array(12))].map((n, i) => letters[n % (i ? 36 : 26)]).join('') + '.php';
}
const FILE_RULE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}\.php$/;

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const withToken = (source, token) => (token ? source.replace(/^const TOKEN = '';/m, `const TOKEN = '${token}';`) : source);

/** Explains a failed connection in the words of the person's language. */
function ConnectError({ error }) {
  const t = useT();
  if (!error) return null;
  const hints = { network: 'setup.hintNetwork', timeout: 'setup.hintNetwork', not_a_proxy: 'setup.hintNotProxy', mixed_content: 'setup.hintMixed' };
  return (
    <div class="form-error" role="alert">
      <strong>{errorText(error)}</strong>
      {hints[error.code] && <span>{t(hints[error.code])}</span>}
    </div>
  );
}

/** First-run dialog (and "Add proxy"): get the proxy file, upload it, connect to it. */
function SetupDialog({ id, inert }) {
  const t = useT();
  const first = useStore(proxies, (s) => s.list.length === 0);
  const [source, setSource] = useState('');
  const [fileToken, setFileToken] = useState('');
  const [fileName, setFileName] = useState(PROXY_FILE);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    fetch(PROXY_DOWNLOAD).then((r) => (r.ok ? r.text() : '')).then(setSource, () => setSource(''));
    settings.set({ welcomed: true });
  }, []);

  const tokenOk = fileToken === '' || TOKEN_RULE.test(fileToken);
  const nameOk = fileName === '' || FILE_RULE.test(fileName);
  const name = fileName && nameOk ? fileName : PROXY_FILE;
  const command = fileToken && tokenOk
    ? `wget -qO- ${PROXY_DOWNLOAD} | sed "s/^const TOKEN = '';/const TOKEN = '${fileToken}';/" > ${name}`
    : name === PROXY_FILE ? `wget ${PROXY_DOWNLOAD}` : `wget -O ${name} ${PROXY_DOWNLOAD}`;
  const copied = async (text, message) => toast((await copyText(text)) ? message : t('err.clipboard'), { type: 'success' });
  const changeFileToken = (value) => {
    if (token === fileToken) setToken(value);
    setFileToken(value);
  };
  const download = (event) => {
    if (!source || !tokenOk) return;   // falls back to the plain link
    event.preventDefault();
    downloadBlob(new Blob([withToken(source, fileToken)], { type: 'application/octet-stream' }), name);
  };
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const found = await connectProxy({ url, token });
      closeDialog(id, true);
      toast(t('proxy.connected', { name: new URL(found.url).host }), { type: 'success' });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t(first ? 'setup.welcome' : 'setup.title')} size="lg" inert={inert} focus="self" onClose={() => closeDialog(id)}>
      <p class="setup-intro">{t('setup.intro')}</p>
      <ol class="setup-steps">
        <li>
          <h3>{t('setup.step1')}</h3>
          <p>{t('setup.step1Text')}</p>
          <div class="btn-row">
            <a class="btn primary" href={PROXY_DOWNLOAD} download={name} onClick={download}><Download size={18} aria-hidden="true" />{t('setup.download', { name })}</a>
            <button type="button" class="btn" disabled={!source || !tokenOk} onClick={() => copied(withToken(source, fileToken), t('setup.codeCopied'))}>
              <Copy size={18} aria-hidden="true" />{t('setup.copyCode')}
            </button>
          </div>
          <p class="field-label" id="wget-label">{t('setup.wget')}</p>
          <CopyField value={command} label={t('setup.wget')} copyLabel={t('setup.copyCommand')} onCopy={() => copied(command, t('setup.commandCopied'))} />
          <details class="setup-more">
            <summary><KeyRound size={16} aria-hidden="true" />{t('setup.tokenOptional')}</summary>
            <p>{t('setup.tokenText')}</p>
            <div class="copy-field">
              <input class="mono" type="text" value={fileToken} placeholder={t('setup.tokenPlaceholder')} aria-label={t('setup.token')} aria-invalid={!tokenOk}
                autocomplete="off" spellcheck={false} onInput={(event) => changeFileToken(event.currentTarget.value.trim())} />
              <button type="button" class="btn" onClick={() => changeFileToken(randomToken())}>{t('setup.generate')}</button>
            </div>
            {!tokenOk && <p class="field-error" role="alert">{t('setup.tokenInvalid')}</p>}
          </details>
          <details class="setup-more">
            <summary><Pencil size={16} aria-hidden="true" />{t('setup.renameOptional')}</summary>
            <p>{t('setup.renameText')}</p>
            <div class="copy-field">
              <input class="mono" type="text" value={fileName} placeholder={PROXY_FILE} aria-label={t('setup.fileName')} aria-invalid={!nameOk}
                autocomplete="off" autocapitalize="off" spellcheck={false} maxLength={64} onInput={(event) => setFileName(event.currentTarget.value.trim())} />
              <button type="button" class="btn" aria-label={t('setup.generateName')} title={t('setup.generateName')} onClick={() => setFileName(randomFileName())}>{t('setup.generate')}</button>
            </div>
            {!nameOk && <p class="field-error" role="alert">{t('setup.fileNameInvalid')}</p>}
          </details>
        </li>
        <li>
          <h3>{t('setup.step2')}</h3>
          <p>{t('setup.step2Text')}</p>
        </li>
        <li>
          <h3>{t('setup.step3')}</h3>
          <form class="form" onSubmit={submit}>
            <label class="field">
              <span class="field-label">{t('setup.url')}</span>
              <input type="url" inputmode="url" required value={url} placeholder={`https://example.com/drive/${name}`} autocomplete="url" spellcheck={false}
                onInput={(event) => setUrl(event.currentTarget.value)} />
            </label>
            <label class="field">
              <span class="field-label">{t('setup.token')} <span class="muted">({t('setup.optional')})</span></span>
              <input type="password" value={token} autocomplete="off" onInput={(event) => setToken(event.currentTarget.value)} />
            </label>
            <ConnectError error={error} />
            <div class="btn-row">
              <button type="submit" class="btn primary" disabled={busy}>{busy && <Spinner size={16} />}{t('setup.connect')}</button>
            </div>
          </form>
          <p class="muted small">{t('setup.tip')}</p>
        </li>
      </ol>
    </Modal>
  );
}

function ProxyForm({ proxy, onDone }) {
  const t = useT();
  const [name, setName] = useState(proxy.name);
  const [url, setUrl] = useState(proxy.url);
  const [token, setToken] = useState(proxy.token);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await connectProxy({ id: proxy.id, url, token, name });
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="form proxy-form" onSubmit={submit}>
      <label class="field"><span class="field-label">{t('proxy.name')}</span>
        <input type="text" value={name} data-autofocus maxlength={80} onInput={(event) => setName(event.currentTarget.value)} /></label>
      <label class="field"><span class="field-label">{t('setup.url')}</span>
        <input type="url" required value={url} spellcheck={false} onInput={(event) => setUrl(event.currentTarget.value)} /></label>
      <label class="field"><span class="field-label">{t('setup.token')} <span class="muted">({t('setup.optional')})</span></span>
        <input type="password" value={token} autocomplete="off" onInput={(event) => setToken(event.currentTarget.value)} /></label>
      <ConnectError error={error} />
      <div class="btn-row end">
        <button type="button" class="btn" onClick={onDone}>{t('action.cancel')}</button>
        <button type="submit" class="btn primary" disabled={busy}>{busy && <Spinner size={16} />}{t('action.save')}</button>
      </div>
    </form>
  );
}

function ProxiesDialog({ id, inert }) {
  const t = useT();
  const { list, active } = useStore(proxies);
  const [editing, setEditing] = useState(null);
  const remove = async (proxy) => {
    const ok = await openDialog('confirm', {
      title: t('proxy.removeTitle'), message: t('proxy.removeText', { name: proxy.name }), detail: t('proxy.removeDetail'), confirm: t('proxy.remove'), danger: true,
    });
    if (ok) removeProxy(proxy.id);
  };
  return (
    <Modal title={t('proxy.manage')} size="lg" inert={inert} onClose={() => closeDialog(id)}
      footer={<>
        <button type="button" class="btn" onClick={() => openDialog('setup')}><Plus size={18} aria-hidden="true" />{t('proxy.add')}</button>
        <button type="button" class="btn primary" onClick={() => closeDialog(id)}>{t('action.done')}</button>
      </>}>
      <p class="muted">{t('proxy.storedHere')}</p>
      {list.length === 0 && <p class="empty-note">{t('proxy.none')}</p>}
      <ul class="proxy-list">
        {list.map((proxy) => (
          <li key={proxy.id} class={proxy.id === active ? 'active' : ''}>
            {editing === proxy.id ? <ProxyForm proxy={proxy} onDone={() => setEditing(null)} /> : (
              <div class="proxy-row">
                <HardDrive size={20} aria-hidden="true" />
                <div class="proxy-text">
                  <div class="proxy-name">{proxy.name}{proxy.token && <Lock size={14} role="img" aria-label={t('proxy.protected')} />}
                    {proxy.id === active && <span class="badge">{t('proxy.current')}</span>}</div>
                  <div class="proxy-url">{proxy.url}</div>
                </div>
                {proxy.id !== active && <button type="button" class="btn sm" onClick={() => selectProxy(proxy.id)}>{t('proxy.use')}</button>}
                <button type="button" class="icon-btn" aria-label={t('proxy.editNamed', { name: proxy.name })} title={t('action.edit')} onClick={() => setEditing(proxy.id)}>
                  <Pencil size={18} aria-hidden="true" /></button>
                <button type="button" class="icon-btn danger" aria-label={t('proxy.removeNamed', { name: proxy.name })} title={t('proxy.remove')} onClick={() => remove(proxy)}>
                  <Trash2 size={18} aria-hidden="true" /></button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function TokenDialog({ id, inert, proxy }) {
  const t = useT();
  const [token, setToken] = useState('');
  return (
    <Modal title={t('token.title')} size="sm" inert={inert} onClose={() => closeDialog(id)}>
      <form class="form" onSubmit={(event) => { event.preventDefault(); closeDialog(id, token); }}>
        <p>{t(proxy.token ? 'token.wrong' : 'token.needed', { name: proxy.name })}</p>
        <label class="field"><span class="field-label">{t('setup.token')}</span>
          <input type="password" required value={token} autocomplete="off" data-autofocus onInput={(event) => setToken(event.currentTarget.value)} /></label>
        <div class="btn-row end">
          <button type="button" class="btn" onClick={() => closeDialog(id)}>{t('action.cancel')}</button>
          <button type="submit" class="btn primary">{t('setup.connect')}</button>
        </div>
      </form>
    </Modal>
  );
}

function PromptDialog({ id, inert, title, label, value = '', confirm, validate, selectStem }) {
  const t = useT();
  const [text, setText] = useState(value);
  const [touched, setTouched] = useState(false);
  const problem = validate ? validate(text) : '';
  const submit = (event) => {
    event.preventDefault();
    setTouched(true);
    if (!problem) closeDialog(id, text.trim());
  };
  return (
    <Modal title={title} size="sm" inert={inert} onClose={() => closeDialog(id)}>
      <form class="form" onSubmit={submit}>
        <label class="field"><span class="field-label">{label}</span>
          <input type="text" value={text} maxlength={255} autocomplete="off" spellcheck={false} data-autofocus={selectStem ? 'stem' : 'select'}
            aria-invalid={touched && !!problem} onInput={(event) => { setText(event.currentTarget.value); setTouched(true); }} /></label>
        {touched && problem && <p class="field-error" role="alert">{problem}</p>}
        <div class="btn-row end">
          <button type="button" class="btn" onClick={() => closeDialog(id)}>{t('action.cancel')}</button>
          <button type="submit" class="btn primary">{confirm}</button>
        </div>
      </form>
    </Modal>
  );
}

function ConfirmDialog({ id, inert, title, message, detail, confirm, danger }) {
  const t = useT();
  return (
    <Modal title={title} size="sm" inert={inert} onClose={() => closeDialog(id, false)}
      footer={<>
        <button type="button" class="btn" data-autofocus={danger || undefined} onClick={() => closeDialog(id, false)}>{t('action.cancel')}</button>
        <button type="button" class={`btn ${danger ? 'danger-solid' : 'primary'}`} data-autofocus={!danger || undefined} onClick={() => closeDialog(id, true)}>{confirm}</button>
      </>}>
      <p class="confirm-text">{message}</p>
      {detail && <p class="muted break">{detail}</p>}
    </Modal>
  );
}

function ConflictDialog({ id, inert, names }) {
  const t = useT();
  return (
    <Modal title={t('conflict.title')} size="sm" inert={inert} onClose={() => closeDialog(id)}
      footer={<>
        <button type="button" class="btn" onClick={() => closeDialog(id)}>{t('action.cancel')}</button>
        <button type="button" class="btn" onClick={() => closeDialog(id, 'rename')}>{t('conflict.keepBoth')}</button>
        <button type="button" class="btn primary" data-autofocus onClick={() => closeDialog(id, 'replace')}>{t('conflict.replace')}</button>
      </>}>
      <p>{t('conflict.text', { n: names.length })}</p>
      <ul class="name-list">
        {names.slice(0, 5).map((name) => <li key={name}>{name}</li>)}
        {names.length > 5 && <li class="muted">{t('count.more', { n: names.length - 5 })}</li>}
      </ul>
    </Modal>
  );
}

function MoveDialog({ id, inert, from, blocked, count }) {
  const t = useT();
  const [path, setPath] = useState(from);
  const [folders, setFolders] = useState(null);
  useEffect(() => {
    let live = true;
    setFolders(null);
    client()?.list(path).then(
      (data) => live && setFolders(data.entries.filter((e) => e.type === 'dir').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))),
      (error) => { if (live) { setFolders([]); toastError(error); } },
    );
    return () => { live = false; };
  }, [path]);
  const parts = segmentsOf(path);
  return (
    <Modal title={t('move.title', { n: count })} size="md" inert={inert} onClose={() => closeDialog(id)}
      footer={<>
        <button type="button" class="btn" onClick={() => closeDialog(id)}>{t('action.cancel')}</button>
        <button type="button" class="btn primary" disabled={path === from} onClick={() => closeDialog(id, path)}>{t('move.here')}</button>
      </>}>
      <div class="move-path">
        <button type="button" class="icon-btn" disabled={path === '/'} aria-label={t('move.up')} title={t('move.up')} onClick={() => setPath(parentOf(path))}>
          <ArrowUp size={18} aria-hidden="true" /></button>
        <span class="move-current"><Folder size={18} aria-hidden="true" />{parts.length ? parts[parts.length - 1] : (activeProxy()?.name || t('nav.root'))}</span>
      </div>
      <ul class="move-list" aria-busy={folders === null}>
        {folders === null && <li class="move-note"><Spinner /></li>}
        {folders?.length === 0 && <li class="move-note muted">{t('move.noFolders')}</li>}
        {folders?.map((folder) => {
          const target = joinPath(path, folder.name);
          return (
            <li key={folder.name}>
              <button type="button" class="move-item" disabled={blocked.includes(target)} onClick={() => setPath(target)}>
                <KindIcon kind="folder" /><span>{folder.name}</span><ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}

function DetailsDialog({ id, inert, entry }) {
  const t = useT();
  const lang = useLang();
  const kind = kindOf(entry);
  const link = linkFor(entry);
  const signed = entry.type !== 'dir' && !!activeProxy()?.token;
  const copy = async () => toast((await copyText(link)) ? t(signed ? 'done.linkSigned' : 'done.link') : t('err.clipboard'), { type: 'success' });
  return (
    <Modal title={t('action.details')} size="md" inert={inert} onClose={() => closeDialog(id)}
      footer={<button type="button" class="btn primary" onClick={() => closeDialog(id)}>{t('action.done')}</button>}>
      <div class="details-head"><KindIcon kind={kind} size={32} /><strong class="break">{entry.name}</strong></div>
      <dl class="details">
        <dt>{t('details.type')}</dt><dd>{t('kind.' + kind)}{entry.mime && entry.type !== 'dir' ? ` (${entry.mime})` : ''}</dd>
        {entry.type !== 'dir' && <><dt>{t('sort.size')}</dt><dd>{formatBytes(entry.size, lang)} ({new Intl.NumberFormat(lang).format(entry.size)} B)</dd></>}
        <dt>{t('sort.mtime')}</dt><dd>{formatDate(entry.mtime, lang, true)}</dd>
        <dt>{t('details.location')}</dt><dd class="break">{pathOf(entry)}</dd>
      </dl>
      <p class="field-label">{t(signed ? 'details.linkSigned' : 'details.link')}</p>
      <CopyField value={link} label={t('details.link')} copyLabel={t('action.copy')} onCopy={copy} />
    </Modal>
  );
}

/** How to do what the app does from a terminal or a script. */
function CommandsDialog({ id, inert }) {
  const t = useT();
  const dir = useStore(app, (s) => s.route.dir);
  const [tool, setTool] = useState('curl');
  const c = client();
  if (!c) return null;
  const copy = async (text) => toast((await copyText(text)) ? t('setup.commandCopied') : t('err.clipboard'), { type: 'success' });
  return (
    <Modal title={t('commands.title')} size="lg" inert={inert} focus="self" onClose={() => closeDialog(id)}
      footer={<button type="button" class="btn primary" onClick={() => closeDialog(id)}>{t('action.close')}</button>}>
      <p class="setup-intro">{t('commands.intro')}</p>
      <div class="tabs" role="group" aria-label={t('commands.tool')}>
        {TOOLS.map((name) => (
          <button key={name} type="button" class={`tab ${name === tool ? 'on' : ''}`} aria-pressed={name === tool} onClick={() => setTool(name)}>{TOOL_NAMES[name]}</button>
        ))}
      </div>
      <ul class="commands">
        {commandsFor(tool, c, dir).map(([key, command]) => (
          <li key={key}>
            <span class="field-label">{t(key)}</span>
            <CopyField value={command} label={t(key)} copyLabel={t('setup.copyCommand')} onCopy={() => copy(command)} />
          </li>
        ))}
      </ul>
    </Modal>
  );
}

const TYPES = {
  commands: CommandsDialog,
  setup: SetupDialog, proxies: ProxiesDialog, token: TokenDialog, prompt: PromptDialog, confirm: ConfirmDialog, conflict: ConflictDialog,
  move: MoveDialog, details: DetailsDialog,
};

export function DialogHost() {
  const dialogs = useStore(app, (s) => s.dialogs);
  return dialogs.map((dialog, i) => {
    const Dialog = TYPES[dialog.type];
    return Dialog ? <Dialog key={dialog.id} id={dialog.id} inert={i < dialogs.length - 1} {...dialog.props} /> : null;
  });
}
