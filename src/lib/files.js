import { splitExt } from './paths.js';

const list = (s) => new Set(s.split(' '));
const IMAGE = list('jpg jpeg jpe jfif png gif webp avif bmp svg ico');
const IMAGE_OTHER = list('heic heif tif tiff psd raw cr2 nef arw dng');
const VIDEO = list('mp4 m4v webm mov mkv avi ogv mpg mpeg m2ts mts 3gp wmv flv');
const AUDIO = list('mp3 m4a aac wav ogg oga opus flac weba mid midi wma aif aiff');
const ARCHIVE = list('zip gz tgz tar 7z rar bz2 xz');
const DOC = list('doc docx odt rtf pages epub');
const SHEET = list('xls xlsx ods numbers');
const SLIDES = list('ppt pptx odp key');
const FONT = list('woff woff2 ttf otf');
const TEXT = list(
  'txt text log md markdown mdx csv tsv json jsonc json5 geojson map webmanifest ipynb xml xsl xsd rss atom plist' +
    ' html htm xhtml css scss sass less styl js mjs cjs ts tsx jsx vue svelte astro yml yaml toml ini cfg conf env properties lock' +
    ' py rb go rs java kt kts scala swift dart c h cc cpp cxx hpp cs m mm r jl lua tcl ex exs erl hs clj lisp ml' +
    ' sh bash zsh fish awk sed sql graphql gql proto tex bib rst adoc org diff patch gradle cmake mk make' +
    ' dockerfile gitignore gitattributes editorconfig npmrc eslintrc prettierrc babelrc tpl twig hbs ejs liquid' +
    ' vim nix tf hcl gd glsl wgsl asm s f90 pas d zig nim v sv vhd srt vtt ass nfo ics vcf',
);
const TEXT_NAMES = /^(readme|license|licence|copying|authors|changelog|makefile|dockerfile|gemfile|rakefile|procfile|notice|todo|version)$/i;

export const extOf = (name) => splitExt(name)[1].slice(1).toLowerCase() || (name.startsWith('.') ? name.slice(1).toLowerCase() : '');

/** One of: folder image video audio pdf text archive doc sheet slides font other */
export function kindOf(entry) {
  if (entry.type === 'dir') return 'folder';
  const ext = extOf(entry.name);
  if (IMAGE.has(ext)) return 'image';
  if (VIDEO.has(ext)) return 'video';
  if (AUDIO.has(ext)) return 'audio';
  if (ext === 'pdf') return 'pdf';
  if (TEXT.has(ext) || TEXT_NAMES.test(entry.name) || (entry.mime || '').startsWith('text/')) return 'text';
  if (ARCHIVE.has(ext)) return 'archive';
  if (DOC.has(ext)) return 'doc';
  if (SHEET.has(ext)) return 'sheet';
  if (SLIDES.has(ext)) return 'slides';
  if (FONT.has(ext)) return 'font';
  if (IMAGE_OTHER.has(ext)) return 'picture';
  return 'other';
}

/** Kinds the built-in viewer can show. */
export const canPreview = (entry) => ['image', 'video', 'audio', 'pdf', 'text'].includes(kindOf(entry));

export const MAX_EDIT_SIZE = 5 * 1024 * 1024;

export function formatBytes(bytes, lang) {
  if (bytes == null) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  let n = Number(bytes);
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  const digits = i === 0 || n >= 100 ? 0 : n >= 10 ? 1 : 2;
  return new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(n) + ' ' + units[i];
}

export function formatDate(seconds, lang, long = false) {
  if (!seconds) return '';
  const date = new Date(seconds * 1000);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  const options = long
    ? { dateStyle: 'long', timeStyle: 'short' }
    : sameYear
      ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
      : { year: 'numeric', month: 'short', day: 'numeric' };
  try {
    return new Intl.DateTimeFormat(lang, options).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function sortEntries(entries, key, desc, lang) {
  const collator = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' });
  const byName = (a, b) => collator.compare(a.name, b.name);
  const compare = key === 'size' ? (a, b) => (a.size || 0) - (b.size || 0) || byName(a, b)
    : key === 'mtime' ? (a, b) => (a.mtime || 0) - (b.mtime || 0) || byName(a, b)
      : byName;
  const sign = desc ? -1 : 1;
  return [...entries].sort((a, b) => (a.type === b.type ? sign * compare(a, b) : a.type === 'dir' ? -1 : 1));
}

/** Decode file bytes as text. Returns { text, encoding } or null for binary data. */
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.subarray(0, 8192).includes(0)) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    const eol = text.includes('\r\n') ? '\r\n' : text.includes('\r') && !text.includes('\n') ? '\r' : '\n';
    return { text, encoding: 'UTF-8', bom, eol };
  } catch {
    for (const encoding of ['shift_jis', 'gbk', 'euc-kr', 'windows-1258']) {
      try {
        return { text: new TextDecoder(encoding, { fatal: true }).decode(bytes), encoding };
      } catch {
        /* try the next one */
      }
    }
    return null;
  }
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Entries as shown on screen: filtered by the quick filter, folders first, sorted. */
export function visibleEntries(entries, { filter = '', sort, desc, lang }) {
  // Names from macOS arrive decomposed (か + ゛): compare in one normal form.
  const q = filter.trim().toLowerCase().normalize('NFC');
  return sortEntries(q ? entries.filter((e) => e.name.toLowerCase().normalize('NFC').includes(q)) : entries, sort, desc, lang);
}
