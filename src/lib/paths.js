// Paths are always absolute, "/"-separated and without a trailing slash ("/" is the root).
export const segmentsOf = (path) => String(path).split('/').filter(Boolean);
export const normPath = (path) => '/' + segmentsOf(path).join('/');
export const joinPath = (dir, name) => normPath(dir + '/' + name);
export const parentOf = (path) => '/' + segmentsOf(path).slice(0, -1).join('/');
export const baseName = (path) => segmentsOf(path).pop() || '';
export const encodePath = (path) => segmentsOf(path).map(encodeURIComponent).join('/');

/**
 * "#/photos/cat.jpg" -> { dir: "/photos", file: "cat.jpg" };  "#/photos/" -> { dir: "/photos", file: null }.
 * Anything that is not a plain path (bad escapes, "..", control characters) leads to the top folder.
 */
export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  const parts = [];
  for (const piece of raw.split('/')) {
    if (!piece) continue;
    let name;
    try {
      name = decodeURIComponent(piece);
    } catch {
      return { dir: '/', file: null };
    }
    if (name === '.' || name === '..' || /[/\\\u0000-\u001f\u007f]/.test(name)) return { dir: '/', file: null };
    parts.push(name);
  }
  if (raw === '' || raw.endsWith('/')) return { dir: '/' + parts.join('/'), file: null };
  return { dir: '/' + parts.slice(0, -1).join('/'), file: parts[parts.length - 1] ?? null };
}

export const hashFor = (dir, file) => '#/' + encodePath(dir) + (dir === '/' ? '' : '/') + (file ? encodeURIComponent(file) : '');

/** Split "name.tar.gz" into ["name.tar", ".gz"]; dotfiles have no extension. */
export function splitExt(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}
