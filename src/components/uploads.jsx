import { useState } from 'preact/hooks';
import { formatBytes, kindOf } from '../lib/files.js';
import { useLang, useT } from '../lib/i18n.js';
import { useStore } from '../lib/store.js';
import { cancelUpload, clearFinished, pauseUpload, resumeUpload, uploads } from '../lib/uploads.js';
import { ChevronDown, CircleAlert, CircleCheck, KindIcon, Pause, Play, RotateCw, X } from './icons.jsx';

/** Floating list of uploads with progress, pause / resume and retry. */
export function UploadPanel() {
  const t = useT();
  const lang = useLang();
  const { tasks, open } = useStore(uploads);
  const [collapsed, setCollapsed] = useState(false);
  if (!open || !tasks.length) return null;
  const active = tasks.filter((task) => task.status === 'uploading' || task.status === 'queued');
  const failed = tasks.filter((task) => task.status === 'error');
  const done = tasks.filter((task) => task.status === 'done');
  const total = tasks.reduce((sum, task) => sum + task.size, 0);
  const loaded = tasks.reduce((sum, task) => sum + (task.status === 'done' ? task.size : task.loaded), 0);
  const percent = total ? Math.round((loaded / total) * 100) : 100;
  const title = active.length ? t('upload.active', { n: active.length, percent })
    : failed.length ? t('upload.failed', { n: failed.length })
      : tasks.some((task) => task.status === 'paused') ? t('upload.paused') : t('upload.done', { n: done.length });
  const close = () => {
    tasks.forEach((task) => task.status !== 'done' && cancelUpload(task.id));
    clearFinished();
    uploads.set({ open: false });
  };
  return (
    <section class={`upload-panel ${collapsed ? 'collapsed' : ''}`} aria-label={t('upload.title')}>
      <header class="upload-head">
        <h2><span role="status">{title}</span></h2>
        <button type="button" class="icon-btn sm" aria-expanded={!collapsed} aria-label={t(collapsed ? 'upload.expand' : 'upload.collapse')} onClick={() => setCollapsed(!collapsed)}>
          <ChevronDown size={18} class={collapsed ? 'flip' : ''} aria-hidden="true" /></button>
        <button type="button" class="icon-btn sm" aria-label={t(active.length ? 'upload.cancelAll' : 'action.close')} title={t(active.length ? 'upload.cancelAll' : 'action.close')} onClick={close}>
          <X size={18} aria-hidden="true" /></button>
      </header>
      {active.length > 0 && <div class="upload-total" role="progressbar" aria-label={t('upload.title')} aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}><span style={{ width: percent + '%' }} /></div>}
      {!collapsed && (
        <ul class="upload-list">
          {tasks.map((task) => {
            const part = task.size ? Math.round((task.loaded / task.size) * 100) : 0;
            const status = task.status === 'error' ? task.error
              : task.status === 'done' ? formatBytes(task.size, lang)
                : task.status === 'paused' ? `${t('upload.pausedAt')} ${part}%`
                  : task.status === 'queued' ? t('upload.waiting')
                    : `${formatBytes(task.loaded, lang)} / ${formatBytes(task.size, lang)}`;
            return (
              <li key={task.id} class={`upload-item ${task.status}`}>
                <KindIcon kind={kindOf({ type: 'file', name: task.name })} />
                <div class="upload-text">
                  <span class="upload-name" title={task.path}>{task.name}</span>
                  <span class="upload-status">{status}</span>
                  {task.status === 'uploading' && <span class="upload-bar"><span style={{ width: part + '%' }} /></span>}
                </div>
                {task.status === 'done' && <CircleCheck size={20} class="ok" role="img" aria-label={t('upload.complete')} />}
                {task.status === 'error' && <CircleAlert size={20} class="bad" aria-hidden="true" />}
                {task.status === 'uploading' && (
                  <button type="button" class="icon-btn sm" aria-label={t('upload.pause', { name: task.name })} title={t('upload.pauseShort')} onClick={() => pauseUpload(task.id)}><Pause size={16} aria-hidden="true" /></button>
                )}
                {task.status === 'paused' && (
                  <button type="button" class="icon-btn sm" aria-label={t('upload.resume', { name: task.name })} title={t('upload.resumeShort')} onClick={() => resumeUpload(task.id)}><Play size={16} aria-hidden="true" /></button>
                )}
                {task.status === 'error' && (
                  <button type="button" class="icon-btn sm" aria-label={t('upload.retry', { name: task.name })} title={t('action.retry')} onClick={() => resumeUpload(task.id)}><RotateCw size={16} aria-hidden="true" /></button>
                )}
                {task.status !== 'done' && (
                  <button type="button" class="icon-btn sm" aria-label={t('upload.cancel', { name: task.name })} title={t('action.cancel')} onClick={() => cancelUpload(task.id)}><X size={16} aria-hidden="true" /></button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
