import {
  Archive, ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CloudOff,
  Copy, Download, Ellipsis, EllipsisVertical, ExternalLink, File, FileArchive, FileAudio, FileCode, FileImage, FilePlus, FileSpreadsheet,
  FileText, FileType, FileUp, FileVideo, Folder, FolderInput, FolderOpen, FolderPlus, FolderUp, Globe, HardDrive, Info, KeyRound,
  LayoutGrid, Link, List, Lock, Menu, Monitor, Moon, Pause, Pencil, Play, Plus, Presentation, RefreshCw, RotateCw, Save, Search, Server,
  Settings, ShieldCheck, Smartphone, Sun, Terminal, Trash2, Upload, WifiOff, X, Zap, PackageOpen, Languages, WrapText, Maximize2,
} from 'lucide-preact';
import { useId } from 'preact/hooks';

export {
  Archive, ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CloudOff,
  Copy, Download, Ellipsis, EllipsisVertical, ExternalLink, File, FileArchive, FileAudio, FileCode, FileImage, FilePlus, FileSpreadsheet,
  FileText, FileType, FileUp, FileVideo, Folder, FolderInput, FolderOpen, FolderPlus, FolderUp, Globe, HardDrive, Info, KeyRound,
  LayoutGrid, Link, List, Lock, Menu, Monitor, Moon, Pause, Pencil, Play, Plus, Presentation, RefreshCw, RotateCw, Save, Search, Server,
  Settings, ShieldCheck, Smartphone, Sun, Terminal, Trash2, Upload, WifiOff, X, Zap, PackageOpen, Languages, WrapText, Maximize2,
};

const KIND_ICONS = {
  folder: Folder, image: FileImage, picture: FileImage, video: FileVideo, audio: FileAudio, pdf: FileText, text: FileCode,
  archive: FileArchive, doc: FileText, sheet: FileSpreadsheet, slides: Presentation, font: FileType, other: File,
};

/** Icon for a kind of file, tinted by kind (see .kind-* in the stylesheet). */
export function KindIcon({ kind, size = 20 }) {
  const Icon = KIND_ICONS[kind] || File;
  return <Icon size={size} class={`kind kind-${kind}`} strokeWidth={1.75} aria-hidden="true" />;
}

export function Logo({ size = 28 }) {
  const id = 'logo-' + useId();
  return (
    <svg class="logo" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="6" y1="6" x2="42" y2="42" gradientUnits="userSpaceOnUse">
          <stop stop-color="#6366f1" />
          <stop offset="1" stop-color="#c026d3" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="11" fill={`url(#${id})`} />
      <path d="M11 17.5a3.5 3.5 0 0 1 3.5-3.5h6.1a3.5 3.5 0 0 1 2.6 1.2l1.5 1.6h8.8a3.5 3.5 0 0 1 3.5 3.5v10.2a3.5 3.5 0 0 1-3.5 3.5h-19a3.5 3.5 0 0 1-3.5-3.5z" fill="#fff" />
    </svg>
  );
}
