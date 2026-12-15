import {
  copyLink, deleteEntries, downloadEntries, go, loadListing, moveEntries, newFile, newFolder, openFile, pathOf, renameEntry,
  selectOnly, showDetails, toggleSelected, unzipEntry, zipEntries, mayLeave,
} from '../lib/actions.js';
import { app } from '../lib/state.js';
import {
  Archive, Download, FilePlus, FileUp, FolderInput, FolderOpen, FolderPlus, FolderUp, Info, Link, Maximize2, PackageOpen, Pencil,
  RefreshCw, Trash2, Check,
} from './icons.jsx';

export const pickFiles = () => document.getElementById('pick-files')?.click();
export const pickFolder = () => document.getElementById('pick-folder')?.click();

export const newItems = (t) => [
  { icon: FileUp, label: t('action.uploadFiles'), onSelect: pickFiles },
  { icon: FolderUp, label: t('action.uploadFolder'), onSelect: pickFolder },
  { sep: true },
  { icon: FolderPlus, label: t('action.newFolder'), onSelect: newFolder },
  { icon: FilePlus, label: t('action.newFile'), onSelect: newFile },
];

export const backgroundItems = (t, names) => [
  ...newItems(t),
  { sep: true },
  { icon: Check, label: t('action.selectAll'), disabled: !names.length, onSelect: () => selectOnly(names) },
  { icon: RefreshCw, label: t('action.refresh'), onSelect: loadListing },
];

/**
 * Actions for one item. `after` lets the viewer react to renames and deletions.
 * (Not `after.x?.(await work())`: an optional call skips its arguments too, so the work would never start.)
 */
export function entryItems(entry, t, { inViewer = false, after = {} } = {}) {
  const isDir = entry.type === 'dir';
  // In the viewer the file may be open with unsaved text: ask before it is renamed, moved or deleted under it.
  const guarded = (work) => async () => { if (!inViewer || (await mayLeave())) work(); };
  const dir = entry.dir ?? app.get().route.dir;
  const isZip = !isDir && /\.zip$/i.test(entry.name);
  return [
    !inViewer && { icon: isDir ? FolderOpen : Maximize2, label: t('action.open'), onSelect: () => (isDir ? go(pathOf(entry)) : openFile(dir, entry.name)) },
    { icon: Download, label: t('action.download'), onSelect: () => downloadEntries([entry]) },
    { icon: Link, label: t('action.copyLink'), onSelect: () => copyLink(entry) },
    !inViewer && entry.dir === undefined && { icon: Check, label: t('action.select'), onSelect: () => toggleSelected(entry.name, true) },
    { sep: true },
    { icon: Pencil, label: t('action.rename'), onSelect: guarded(() => renameEntry(entry).then((name) => after.rename?.(name))) },
    { icon: FolderInput, label: t('action.move'), onSelect: guarded(() => moveEntries([entry]).then((moved) => after.remove?.(moved))) },
    isZip
      ? { icon: PackageOpen, label: t('action.unzip'), onSelect: () => unzipEntry(entry) }
      : { icon: Archive, label: t('action.zip'), onSelect: () => zipEntries([entry]) },
    { icon: Info, label: t('action.details'), onSelect: () => showDetails(entry) },
    { sep: true },
    { icon: Trash2, label: t('action.delete'), danger: true, onSelect: guarded(() => deleteEntries([entry]).then((deleted) => after.remove?.(deleted))) },
  ];
}

export const selectionItems = (entries, t) => [
  { icon: Download, label: t('action.download'), onSelect: () => downloadEntries(entries) },
  { icon: FolderInput, label: t('action.move'), onSelect: () => moveEntries(entries) },
  { icon: Archive, label: t('action.zip'), onSelect: () => zipEntries(entries) },
  { sep: true },
  { icon: Trash2, label: t('action.delete'), danger: true, onSelect: () => deleteEntries(entries) },
];
