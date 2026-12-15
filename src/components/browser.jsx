import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  clearSearch, clearSelection, client, deleteEntries, errorText, go, loadListing, moveEntries, openDialog, openFile, openMenu,
  renameEntry, selectOnly, toggleSelected, uploadItems,
} from '../lib/actions.js';
import { formatBytes, formatDate, kindOf, visibleEntries } from '../lib/files.js';
import { useLang, useT } from '../lib/i18n.js';
import { hashFor, joinPath, segmentsOf } from '../lib/paths.js';
import { activeProxy, app, settings } from '../lib/state.js';
import { useStore } from '../lib/store.js';
import { readDrop } from '../lib/uploads.js';
import {
  ArrowDown, ArrowUp, ChevronRight, CircleAlert, CloudOff, EllipsisVertical, FolderOpen, HardDrive, KindIcon, LayoutGrid, List, Plus,
  RefreshCw, Search, X,
} from './icons.jsx';
import { backgroundItems, entryItems, newItems, pickFiles, selectionItems } from './menus.js';
import { Spinner, menuAt } from './ui.jsx';

const DRAG_TYPE = 'application/x-fable-drive';
const PAGE = 120;

const isFileDrag = (event) => [...(event.dataTransfer?.types || [])].includes('Files');
const isItemDrag = (event) => [...(event.dataTransfer?.types || [])].includes(DRAG_TYPE);

function Breadcrumbs({ dir, onDropTo }) {
  const t = useT();
  const proxy = activeProxy();
  const parts = segmentsOf(dir);
  const ref = useRef(null);
  useEffect(() => {
    ref.current.scrollLeft = ref.current.scrollWidth;
  }, [dir]);
  const crumbs = [{ name: proxy?.name || t('nav.root'), path: '/' }, ...parts.map((name, i) => ({ name, path: '/' + parts.slice(0, i + 1).join('/') }))];
  return (
    <nav class="crumbs" aria-label={t('nav.breadcrumb')} ref={ref}>
      <ol>
        {crumbs.map((crumb, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={crumb.path}>
              {i > 0 && <ChevronRight size={16} class="crumb-sep" aria-hidden="true" />}
              <a class="crumb" href={hashFor(crumb.path)} aria-current={last ? 'page' : undefined}
                onDragOver={(event) => !last && isItemDrag(event) && event.preventDefault()}
                onDrop={(event) => !last && onDropTo(event, crumb.path)}>
                {i === 0 && <HardDrive size={16} aria-hidden="true" />}
                <span>{crumb.name}</span>
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Thumb({ entry, dir, kind, size }) {
  const [failed, setFailed] = useState(false);
  const c = client();
  const path = joinPath(dir, entry.name);
  let src = '';
  if (c && !failed) {
    if (entry.thumb) src = c.fileUrl(path, { action: 'thumb', params: { v: entry.mtime } });
    else if (kind === 'image' && /\.svg$/i.test(entry.name) && entry.size < 512 * 1024) src = c.fileUrl(path);
  }
  if (!src) return <KindIcon kind={kind} size={size} />;
  return <img class="thumb-img" src={src} alt="" loading="lazy" decoding="async" crossOrigin="anonymous" onError={() => setFailed(true)} />;
}

function Item({ entry, dir, view, lang, selected, anySelected, compact, searching, onMenu, onDropTo }) {
  const t = useT();
  const [over, setOver] = useState(false);
  const kind = kindOf(entry);
  const isDir = entry.type === 'dir';
  const path = joinPath(dir, entry.name);
  const href = isDir ? hashFor(path) : hashFor(dir, entry.name);

  const onClick = (event) => {
    if (isDir || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openFile(dir, entry.name);
  };
  const onDragStart = (event) => {
    const { selected: names } = app.get();
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(names.includes(entry.name) ? names : [entry.name]));
    event.dataTransfer.effectAllowed = 'move';
  };
  const dropProps = isDir && !searching ? {
    onDragOver: (event) => {
      if (!isFileDrag(event) && !isItemDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (event) => {
      setOver(false);
      onDropTo(event, path);
    },
  } : {};
  const meta = isDir ? formatDate(entry.mtime, lang) : `${formatBytes(entry.size, lang)} · ${formatDate(entry.mtime, lang)}`;
  const check = !searching && (
    <label class="item-check">
      <input type="checkbox" checked={selected} aria-label={t('action.selectItem', { name: entry.name })}
        onChange={(event) => toggleSelected(entry.name, event.currentTarget.checked)} />
    </label>
  );
  const more = (
    <button type="button" class="icon-btn sm item-more" aria-haspopup="menu" aria-label={t('action.moreFor', { name: entry.name })}
      onClick={(event) => { event.stopPropagation(); menuAt(event, entryItems(entry, t), entry.name); }}>
      <EllipsisVertical size={18} aria-hidden="true" />
    </button>
  );
  const classes = `item item-${view} ${compact ? 'item-compact' : ''} ${selected ? 'selected' : ''} ${anySelected ? 'selecting' : ''} ${over ? 'drop-over' : ''} ${searching ? 'in-search' : ''}`;
  const common = {
    class: classes, 'data-name': entry.name, draggable: !searching, onDragStart, onContextMenu: (event) => onMenu(event, entry), ...dropProps,
  };

  if (view === 'list') {
    return (
      <li {...common}>
        {check || <span />}
        <a class="item-link" href={href} onClick={onClick} draggable={false}>
          <span class="item-icon"><Thumb entry={entry} dir={dir} kind={kind} size={22} /></span>
          <span class="item-text">
            <span class="item-name">{entry.name}</span>
            <span class="item-sub">{searching ? dir : meta}</span>
          </span>
        </a>
        <span class="item-col item-date">{formatDate(entry.mtime, lang)}</span>
        <span class="item-col item-size">{isDir ? '—' : formatBytes(entry.size, lang)}</span>
        {more}
      </li>
    );
  }
  return (
    <li {...common}>
      {check}
      <a class="item-link" href={href} onClick={onClick} draggable={false}>
        {!compact && <span class="item-preview"><Thumb entry={entry} dir={dir} kind={kind} size={44} /></span>}
        <span class="item-caption">
          <KindIcon kind={kind} size={20} />
          <span class="item-text">
            <span class="item-name">{entry.name}</span>
            {(!compact || searching) && <span class="item-sub">{searching ? dir : meta}</span>}
          </span>
        </span>
      </a>
      {more}
    </li>
  );
}

function ListHead({ sort, desc }) {
  const t = useT();
  const column = (key, label, extra = '') => {
    const active = sort === key;
    const Arrow = desc ? ArrowDown : ArrowUp;
    return (
      <button type="button" class={`list-col ${extra} ${active ? 'active' : ''}`} onClick={() => settings.set({ sort: key, desc: active ? !desc : false })}>
        {label}{active && <Arrow size={14} aria-hidden="true" />}
      </button>
    );
  };
  return (
    <div class="list-head">
      <span class="list-col-check" />
      {column('name', t('sort.name'))}
      {column('mtime', t('sort.mtime'), 'item-date')}
      {column('size', t('sort.size'), 'item-size')}
      <span class="list-col-more" />
    </div>
  );
}

function Skeleton({ view }) {
  return (
    <ul class={`items items-${view} skeleton`} aria-hidden="true">
      {Array.from({ length: view === 'list' ? 8 : 10 }, (_, i) => <li key={i} class={`item item-${view}`}><span class="sk" /></li>)}
    </ul>
  );
}

export function Browser() {
  const t = useT();
  const lang = useLang();
  const { route, listing, filter, search, selected, online } = useStore(app);
  const { view, sort, desc } = useStore(settings);
  const [limit, setLimit] = useState(PAGE);
  const sentinel = useRef(null);
  const region = useRef(null);
  const dir = route.dir;
  const source = search ? search.entries : listing.entries;
  const entries = useMemo(() => visibleEntries(source, { filter: search ? '' : filter, sort, desc, lang }), [source, filter, sort, desc, lang, search]);
  const shown = entries.slice(0, limit);
  const status = search ? search.status : listing.status;
  const error = search ? search.error : listing.error;
  const chosen = useMemo(() => listing.entries.filter((e) => selected.includes(e.name)), [listing.entries, selected]);

  useEffect(() => setLimit(PAGE), [listing.key, search?.q, filter]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver((hits) => hits.some((hit) => hit.isIntersecting) && setLimit((n) => n + PAGE), { rootMargin: '600px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [entries.length > limit, view]);

  const onDropTo = async (event, target) => {
    event.preventDefault();
    event.stopPropagation();
    app.set({ dropping: false });
    const raw = event.dataTransfer.getData(DRAG_TYPE);
    if (raw) {
      let names = [];
      try {
        names = JSON.parse(raw);
      } catch {
        names = [];
      }
      const moving = listing.entries.filter((e) => names.includes(e.name));
      if (moving.length) moveEntries(moving, target);
    } else if (isFileDrag(event)) {
      const { files, dirs } = await readDrop(event.dataTransfer);
      uploadItems(files, target, dirs);
    }
  };

  const onItemMenu = (event, entry) => {
    event.preventDefault();
    event.stopPropagation();
    const multi = !search && selected.includes(entry.name) && selected.length > 1;
    if (!search && !multi) selectOnly([entry.name]);
    const rect = event.currentTarget.getBoundingClientRect();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    openMenu({
      x: keyboard ? rect.left + 24 : event.clientX, y: keyboard ? rect.top + 24 : event.clientY,
      items: multi ? selectionItems(chosen, t) : entryItems(entry, t), title: multi ? t('count.selected', { n: selected.length }) : entry.name,
    });
  };

  const onBackgroundMenu = (event) => {
    if (search || event.target.closest('.item, a, button, input')) return;
    event.preventDefault();
    openMenu({ x: event.clientX, y: event.clientY, items: backgroundItems(t, entries.map((e) => e.name)), title: t('action.new') });
  };

  const onKeyDown = (event) => {
    if (event.target.closest('input[type="search"], input[type="text"], textarea')) return;
    const itemNode = event.target.closest('[data-name]');
    const focused = itemNode && entries.find((e) => e.name === itemNode.dataset.name);
    const targets = chosen.length ? chosen : focused ? [focused] : [];
    if ((event.key === 'a' || event.key === 'A') && (event.ctrlKey || event.metaKey) && !search) {
      event.preventDefault();
      selectOnly(entries.map((e) => e.name));
    } else if (event.key === 'Escape' && selected.length) {
      clearSelection();
    } else if (event.key === 'Delete' && targets.length && !search) {
      event.preventDefault();
      deleteEntries(targets);
    } else if (event.key === 'F2' && targets.length === 1) {
      event.preventDefault();
      renameEntry(targets[0]);
    } else if (event.key === ' ' && focused && !search && event.target.matches('a')) {
      event.preventDefault();
      toggleSelected(focused.name);
    } else if (event.key.startsWith('Arrow') && itemNode && event.target.matches('a')) {
      const links = [...region.current.querySelectorAll('.item .item-link')];
      const index = links.indexOf(event.target);
      const top = links[index].getBoundingClientRect().top;
      const columns = Math.max(1, links.filter((l) => Math.abs(l.getBoundingClientRect().top - top) < 4).length);
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: view === 'list' ? -1 : -columns, ArrowDown: view === 'list' ? 1 : columns }[event.key];
      const next = links[index + step];
      if (next) {
        event.preventDefault();
        next.focus();
      }
    }
  };

  // Shortcuts also work before anything in the list has the focus.
  const keys = useRef(null);
  keys.current = onKeyDown;
  useEffect(() => {
    const onKey = (event) => {
      const state = app.get();
      if (event.target !== document.body || state.dialogs.length || state.route.file || state.menu) return;
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const box = document.querySelector('input[type="search"]');
        if (box) { event.preventDefault(); box.focus(); }
      } else keys.current(event);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const sortMenu = (event) => menuAt(event, [
    ...['name', 'mtime', 'size'].map((key) => ({ label: t('sort.' + key), checked: sort === key, onSelect: () => settings.set({ sort: key }) })),
    { sep: true },
    { label: t('sort.asc'), icon: ArrowUp, checked: !desc, onSelect: () => settings.set({ desc: false }) },
    { label: t('sort.desc'), icon: ArrowDown, checked: desc, onSelect: () => settings.set({ desc: true }) },
  ], t('sort.title'));

  const itemProps = (entry, extra = {}) => ({
    key: (entry.dir ?? '') + '/' + entry.name, entry, dir: entry.dir ?? dir, view, lang, searching: !!search,
    selected: !search && selected.includes(entry.name), anySelected: selected.length > 0, onMenu: onItemMenu, onDropTo, ...extra,
  });

  let body;
  if (status === 'loading') {
    body = <Skeleton view={view} />;
  } else if (status === 'error') {
    const code = error?.code;
    body = (
      <div class="state" role="alert">
        <CircleAlert size={44} class="state-icon bad" aria-hidden="true" />
        <h2>{t(code === 'not_found' ? 'state.notFound' : code === 'unauthorized' ? 'state.locked' : 'state.error')}</h2>
        <p>{errorText(error)}</p>
        {(code === 'network' || code === 'timeout' || code === 'bad_response') && <p class="state-hint">{t('state.networkHint')}</p>}
        <div class="state-actions">
          <button type="button" class="btn primary" onClick={search ? clearSearch : loadListing}><RefreshCw size={18} aria-hidden="true" />{t('action.retry')}</button>
          {code === 'not_found' && dir !== '/' && <button type="button" class="btn" onClick={() => go('/')}>{t('nav.goRoot')}</button>}
          <button type="button" class="btn" onClick={() => openDialog('proxies')}>{t('proxy.manage')}</button>
        </div>
      </div>
    );
  } else if (!entries.length) {
    const filtered = !!(search || filter.trim());
    body = (
      <div class="state">
        {filtered ? <Search size={44} class="state-icon" aria-hidden="true" /> : <FolderOpen size={44} class="state-icon" aria-hidden="true" />}
        <h2>{t(filtered ? 'state.noResults' : 'state.empty')}</h2>
        <p>{t(filtered ? 'state.noResultsHint' : 'state.emptyHint')}</p>
        {!filtered && (
          <div class="state-actions">
            <button type="button" class="btn primary" onClick={pickFiles}>{t('action.uploadFiles')}</button>
          </div>
        )}
      </div>
    );
  } else if (view === 'list') {
    body = (
      <>
        <ListHead sort={sort} desc={desc} />
        <ul class="items items-list">{shown.map((entry) => <Item {...itemProps(entry)} />)}</ul>
      </>
    );
  } else {
    const folders = shown.filter((e) => e.type === 'dir');
    const files = shown.filter((e) => e.type !== 'dir');
    body = (
      <>
        {folders.length > 0 && (
          <section aria-labelledby="folders-title">
            <h2 class="group-title" id="folders-title">{t('group.folders')}</h2>
            <ul class="items items-grid items-compact">{folders.map((entry) => <Item {...itemProps(entry, { compact: true })} />)}</ul>
          </section>
        )}
        {files.length > 0 && (
          <section aria-labelledby="files-title">
            <h2 class="group-title" id="files-title">{t('group.files')}</h2>
            <ul class="items items-grid">{files.map((entry) => <Item {...itemProps(entry)} />)}</ul>
          </section>
        )}
      </>
    );
  }

  return (
    <main class="main" id="main" onContextMenu={onBackgroundMenu} onKeyDown={onKeyDown}>
      <h1 class="sr-only">{activeProxy()?.name}</h1>
      <div class="toolbar">
        {selected.length > 0 && !search ? (
          <div class="selection-bar">
            <button type="button" class="icon-btn" aria-label={t('action.clearSelection')} onClick={clearSelection}><X size={20} aria-hidden="true" /></button>
            <span class="selection-count">{t('count.selected', { n: selected.length })}</span>
            <span class="grow" />
            {selectionItems(chosen, t).filter((item) => !item.sep).map((item) => (
              <button type="button" key={item.label} class={`icon-btn ${item.danger ? 'danger' : ''}`} aria-label={item.label} title={item.label} onClick={item.onSelect}>
                <item.icon size={20} aria-hidden="true" />
              </button>
            ))}
          </div>
        ) : (
          <>
            <Breadcrumbs dir={dir} onDropTo={onDropTo} />
            <div class="toolbar-actions">
              {listing.busy && status === 'ready' && <Spinner size={18} label={t('status.loading')} />}
              <button type="button" class="btn ghost sort-btn" aria-haspopup="menu" aria-label={`${t('sort.title')}: ${t('sort.' + sort)}`} onClick={sortMenu}>
                {desc ? <ArrowDown size={16} aria-hidden="true" /> : <ArrowUp size={16} aria-hidden="true" />}
                <span class="hide-narrow">{t('sort.' + sort)}</span>
              </button>
              <button type="button" class="icon-btn" aria-label={t(view === 'grid' ? 'view.list' : 'view.grid')} title={t(view === 'grid' ? 'view.list' : 'view.grid')}
                onClick={() => settings.set({ view: view === 'grid' ? 'list' : 'grid' })}>
                {view === 'grid' ? <List size={20} aria-hidden="true" /> : <LayoutGrid size={20} aria-hidden="true" />}
              </button>
              <button type="button" class="icon-btn" aria-label={t('action.refresh')} title={t('action.refresh')} onClick={loadListing}>
                <RefreshCw size={20} aria-hidden="true" />
              </button>
            </div>
          </>
        )}
      </div>
      {listing.cached && !search && (
        <p class="notice"><CloudOff size={16} aria-hidden="true" />{t(online ? 'status.cached' : 'status.cachedOffline')}</p>
      )}
      {search && (
        <p class="notice plain">
          <Search size={16} aria-hidden="true" />
          <span>{t('search.results', { q: search.q, n: search.entries.length })}</span>
          <button type="button" class="btn sm" onClick={clearSearch}>{t('search.clear')}</button>
        </p>
      )}
      <div class="content" ref={region} aria-busy={status === 'loading'}>
        {body}
        {entries.length > limit && <div ref={sentinel} class="sentinel"><Spinner /></div>}
      </div>
      <button type="button" class="fab" aria-haspopup="menu" aria-label={t('action.new')} onClick={(event) => menuAt(event, newItems(t), t('action.new'))}>
        <Plus size={26} aria-hidden="true" />
      </button>
    </main>
  );
}
