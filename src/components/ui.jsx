import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { closeMenu, dismissToast, openMenu } from '../lib/actions.js';
import { useT } from '../lib/i18n.js';
import { app } from '../lib/state.js';
import { useStore } from '../lib/store.js';
import { Check, CircleAlert, CircleCheck, Info, X } from './icons.jsx';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, iframe, video[controls], audio[controls], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

const focusables = (root) => [...root.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);

let modalIds = 0;

/**
 * A modal window: traps focus, closes with Escape or a click on the backdrop and gives the focus back.
 * `inert` marks a modal that sits below another one; `focus="self"` focuses the window instead of its first control.
 */
export function Modal({ title, onClose, children, footer, size = 'md', inert = false, class: extra = '', bare = false, focus = 'auto' }) {
  const t = useT();
  const ref = useRef(null);
  const [id] = useState(() => 'modal-' + ++modalIds);

  // Before the first paint: text typed straight away must not race with the initial selection.
  useLayoutEffect(() => {
    const previous = document.activeElement;
    const node = ref.current;
    const target = focus === 'self' ? node : node.querySelector('[data-autofocus]') || focusables(node.querySelector('.modal-body') || node)[0] || node;
    target.focus({ preventScroll: true });
    if (target.dataset.autofocus === 'select') target.select?.();
    if (target.dataset.autofocus === 'stem') {   // select "name" of "name.ext"
      const dot = target.value.lastIndexOf('.');
      target.setSelectionRange(0, dot > 0 ? dot : target.value.length);
    }
    return () => previous?.focus?.({ preventScroll: true });
  }, []);

  // The focused control may have been removed (a row swapped for a form): Escape must still reach the window.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (inert) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || ref.current?.contains(event.target)) return;
      if (event.target !== document.body && event.target !== document.documentElement) return;
      event.preventDefault();
      ref.current?.focus({ preventScroll: true });
      close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [inert]);

  const onKeyDown = (event) => {
    if (event.isComposing || event.keyCode === 229) return;   // the key belongs to the input method
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation();
      onClose();
    } else if (event.key === 'Tab') {
      const items = focusables(ref.current);
      if (!items.length) return event.preventDefault();
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <div class={`modal-layer ${bare ? 'modal-layer-bare' : ''}`} inert={inert} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={ref} class={`modal modal-${size} ${extra}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={onKeyDown}>
        {bare ? <h2 id={id} class="sr-only">{title}</h2> : (
          <header class="modal-head">
            <h2 id={id}>{title}</h2>
            <button type="button" class="icon-btn" aria-label={t('action.close')} onClick={onClose}><X size={20} aria-hidden="true" /></button>
          </header>
        )}
        {bare ? children : <div class="modal-body">{children}</div>}
        {footer && <footer class="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

/** Open a menu below (or above) the element that was clicked. */
export function menuAt(event, items, title) {
  const rect = event.currentTarget.getBoundingClientRect();
  openMenu({ x: rect.left, y: rect.bottom + 6, right: rect.right, top: rect.top - 6, items, title, opener: event.currentTarget });
}

/** The single popup menu of the app. A bottom sheet on phones. */
export function MenuHost() {
  const menu = useStore(app, (s) => s.menu);
  const ref = useRef(null);
  const [place, setPlace] = useState(null);

  useLayoutEffect(() => {
    if (!menu) return setPlace(null);
    const node = ref.current;
    const { width, height } = node.getBoundingClientRect();
    const vw = innerWidth;
    const vh = innerHeight;
    let left = menu.x;
    if (left + width > vw - 8) left = Math.max(8, (menu.right ?? menu.x) - width);
    let top = menu.y;
    if (top + height > vh - 8) top = Math.max(8, (menu.top ?? menu.y) - height);
    setPlace({ left, top });
    const opener = menu.opener || document.activeElement;
    return () => opener?.isConnected && opener.focus?.({ preventScroll: true });
  }, [menu]);

  // The menu is invisible until it has a place, and an invisible element cannot take the focus.
  useLayoutEffect(() => {
    const node = ref.current;
    if (place && node && !node.contains(document.activeElement)) {
      (node.querySelector('[aria-checked="true"]') || node.querySelector('[role^="menuitem"]:not([disabled])'))?.focus({ preventScroll: true });
    }
  }, [place]);

  useEffect(() => {
    if (!menu) return undefined;
    const close = () => closeMenu();
    addEventListener('resize', close);
    addEventListener('blur', close);
    return () => {
      removeEventListener('resize', close);
      removeEventListener('blur', close);
    };
  }, [menu]);

  if (!menu) return null;
  const onKeyDown = (event) => {
    const items = [...ref.current.querySelectorAll('[role^="menuitem"]:not([disabled])')];
    const index = items.indexOf(document.activeElement);
    const move = (to) => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    if (event.key === 'ArrowDown') move(index + 1);
    else if (event.key === 'ArrowUp') move(index - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(items.length - 1);
    else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    }
  };
  const choose = (item) => {
    closeMenu();
    item.onSelect?.();
  };
  const radio = menu.items.some((item) => item.checked !== undefined);
  return (
    <div class="menu-layer" onMouseDown={(event) => event.target === event.currentTarget && closeMenu()} onContextMenu={(event) => { event.preventDefault(); closeMenu(); }}>
      <div ref={ref} class="menu" role="menu" aria-label={menu.title} style={place ? { left: place.left + 'px', top: place.top + 'px' } : { visibility: 'hidden' }} onKeyDown={onKeyDown}>
        {menu.title && <div class="menu-title" aria-hidden="true">{menu.title}</div>}
        {menu.items.filter(Boolean).map((item, i) => (item.sep ? <div key={i} class="menu-sep" role="separator" /> : (
          <button key={i} type="button" class={`menu-item ${item.danger ? 'danger' : ''}`} role={radio ? 'menuitemradio' : 'menuitem'}
            aria-checked={radio ? String(!!item.checked) : undefined} disabled={item.disabled} lang={item.lang} onClick={() => choose(item)}>
            <span class="menu-icon">{item.flag ? <img src={item.flag} alt="" width="20" height="15" /> : item.icon ? <item.icon size={18} aria-hidden="true" /> : null}</span>
            <span class="menu-label">{item.label}</span>
            {item.checked && <Check size={16} class="menu-check" aria-hidden="true" />}
          </button>
        )))}
      </div>
    </div>
  );
}

export function Toasts() {
  const t = useT();
  const toasts = useStore(app, (s) => s.toasts);
  return (
    <div class="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => {
        const Icon = toast.type === 'error' ? CircleAlert : toast.type === 'success' ? CircleCheck : Info;
        return (
          <div key={toast.id} class={`toast toast-${toast.type}`}>
            <Icon size={18} aria-hidden="true" />
            <span class="toast-text">{toast.message}</span>
            {toast.action && (
              <button type="button" class="toast-action" onClick={() => { dismissToast(toast.id); toast.action.onSelect(); }}>{toast.action.label}</button>
            )}
            <button type="button" class="icon-btn sm" aria-label={t('action.close')} onClick={() => dismissToast(toast.id)}><X size={16} aria-hidden="true" /></button>
          </div>
        );
      })}
    </div>
  );
}

export function Spinner({ size = 20, label }) {
  return <span class="spinner" style={{ width: size + 'px', height: size + 'px' }} role={label ? 'status' : undefined} aria-label={label} />;
}

/** Text with a "copy" button, used for commands and links. */
export function CopyField({ value, label, onCopy, mono = true, copyLabel }) {
  return (
    <div class="copy-field">
      <input class={mono ? 'mono' : ''} type="text" readOnly value={value} aria-label={label} onFocus={(event) => event.currentTarget.select()} />
      <button type="button" class="btn" onClick={onCopy}>{copyLabel}</button>
    </div>
  );
}
