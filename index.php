<?php
/**
 * Fable Drive Proxy — a single-file storage API for Fable Drive.
 *
 *   App   https://github30.github.io/fable-drive/
 *   Code  https://github.com/GitHub30/fable-drive
 *
 * Upload this file to a new, empty directory of any PHP 7.4+ web server.
 * It works under any file name (index.php, app.php, ...) and stores the files
 * right next to itself. Open its URL in a browser to launch the app.
 *
 *   URL=https://example.com/drive/index.php
 *   curl "$URL/"                                        # list (JSON)
 *   curl -T photo.jpg "$URL/photos/"                    # upload (folders are created)
 *   curl -O "$URL/photos/photo.jpg"                     # download
 *   curl -X DELETE "$URL/photos/photo.jpg"              # delete
 *   curl -X POST "$URL/docs?action=mkdir"               # create a folder
 *   curl -X POST "$URL/a.txt?action=rename&to=b.txt"    # rename / move
 *   curl -X POST "$URL/docs?action=zip"                 # compress -> docs.zip
 *   curl -X POST "$URL/docs.zip?action=unzip"           # extract
 *
 * Servers without PATH_INFO: use "$URL?path=/photos/photo.jpg" instead.
 * With a token, add:  -H "Authorization: Bearer <token>"
 */

// ── Settings ────────────────────────────────────────────────────────────────
const TOKEN = '';                                          // '' = no authentication
const APP_URL = 'https://github30.github.io/fable-drive/';   // '' = never redirect browsers
// ────────────────────────────────────────────────────────────────────────────

const VERSION = '1.0.0';
const DATA_DIR = '.fable-drive';   // thumbnails and unfinished uploads live here
const THUMB_SIZE = 320;
const PREVIEW_SIZE = 1600;
const MAX_PIXELS = 50000000;       // larger images get no thumbnail: decoding them needs 4 bytes per pixel

// Names that are never listed, read, written, renamed or deleted (each dot-separated
// part of a name is checked, so "a.php.jpg" is refused as well).
const EXEC_PARTS = '/^(php\d*|phps|pht|phtm|phtml|phar|phpt|pgif|shtml?|stm|cgi|fcgi)$/';
const EXEC_ENDS = '/^(pl|asp|aspx|asa|asax|ascx|ashx|asmx|cer|cdx|cshtml|vbhtml|jsp|jspx|jspf|jsw|jsv|cfm|cfml|cfc'
    . '|exe|com|bat|cmd|msi|msp|scr|pif|cpl|dll|sys|hta|vbs|vbe|wsf|wsh|ps1|lnk)$/';
const CONFIG_NAMES = '/^(\.ht.*|\.?(user|php\d*)\.ini|web\.config)$/';

ini_set('display_errors', '0');
@set_time_limit(0);
define('ROOT', str_replace('\\', '/', (string) realpath(__DIR__)));

header('Access-Control-Allow-Origin: *');
header('Access-Control-Expose-Headers: *');
header('Access-Control-Allow-Methods: *');
header('Access-Control-Allow-Credentials: true');
header('Access-Control-Max-Age: 86400');
header('Access-Control-Allow-Headers: ' . allowed_headers());
header('Access-Control-Allow-Private-Network: true');
header('Cross-Origin-Resource-Policy: cross-origin');
header('X-Fable-Drive: ' . VERSION);
header('X-Robots-Tag: noindex, nofollow');

set_exception_handler(function ($e) {
    error_log('Fable Drive: ' . $e->getMessage() . ' @' . $e->getLine());
    fail(500, 'server_error', 'Internal server error');
});

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}
$read = $method === 'GET' || $method === 'HEAD';
$rawPath = request_path();
$segs = segments($rawPath);
$path = '/' . implode('/', $segs);
$action = param('action');
if ($action === '' && !$read) {
    $verbs = ['PUT' => 'upload', 'POST' => 'upload', 'DELETE' => 'delete', 'MKCOL' => 'mkdir'];
    $action = $verbs[$method] ?? fail(405, 'method_not_allowed', "Method $method is not supported");
}

// ── Authentication ──────────────────────────────────────────────────────────
$authed = TOKEN === '' || hash_equals(TOKEN, bearer_token());
$signed = false;
if (!$authed && $read && in_array($action, ['', 'download', 'thumb', 'preview'], true) && signature_ok($path, $action)) {
    $authed = $signed = true;
}
// A person opened the proxy URL in a browser: hand over to the app.
if ($read && $action === '' && APP_URL !== '' && !isset($_GET['signature']) && is_navigation()) {
    $isDir = $authed && is_dir(fs($segs));
    if (!$authed || $isDir) {
        $hash = implode('/', array_map('rawurlencode', $segs));
        $hash = '#/' . $hash . ($hash !== '' && ($isDir || substr($rawPath, -1) === '/') ? '/' : '');
        header('Location: ' . APP_URL . '?proxy=' . rawurlencode(self_url()) . $hash, true, 302);
        header('Cache-Control: no-store');
        exit;
    }
}
if (!$authed) {
    header('WWW-Authenticate: Bearer');
    fail(401, 'unauthorized', 'A valid token is required: send "Authorization: Bearer <token>"');
}

// ── Routing ─────────────────────────────────────────────────────────────────
switch ($action) {
    case 'info':
        cors_htaccess();
        out([
            'name' => 'Fable Drive Proxy',
            'version' => VERSION,
            'auth' => TOKEN !== '',
            'script' => script_name(),
            'path' => $path,
            'time' => time(),
            'max_chunk' => max_chunk(),
            'zip' => class_exists('ZipArchive'),
            'thumbs' => function_exists('imagecreatetruecolor'),
            'video_thumbs' => ffmpeg() !== '',
            'free' => space('disk_free_space'),
            'total' => space('disk_total_space'),
        ]);

    case '':
    case 'download':
        need_read($read);
        $full = existing($segs);
        if (is_dir($full)) {
            if ($action === 'download') {
                send_zip($segs);
            }
            if ($signed) {
                fail(403, 'forbidden', 'This link does not allow listing');
            }
            out(['path' => $path, 'entries' => listing($segs)]);
        }
        send_file($full, (string) end($segs), $action === 'download');

    case 'thumb':
    case 'preview':
        if ($read) {
            send_thumb($segs, $action === 'thumb' ? 't' : 'p');
        }
        store_thumb($segs);

    case 'search':
        need_read($read);
        if (!is_dir(existing($segs))) {
            fail(400, 'not_a_directory', 'Search needs a folder');
        }
        out(['path' => $path, 'entries' => search($segs, param('q'))]);

    case 'offset':
        need_read($read);
        $part = part_file($segs, (int) param('size'));
        $have = is_file($part) ? (int) filesize($part) : 0;
        if ($have >= (int) param('size') && $have > 0) {
            @unlink($part);
            $have = 0;
        }
        out(['offset' => $have]);

    case 'upload':
        need_write($read);
        upload($segs, $rawPath);

    case 'mkdir':
        need_write($read);
        if (!$segs) {
            fail(400, 'invalid_path', 'A folder name is required');
        }
        if (file_exists(fs($segs)) || is_link(fs($segs))) {
            fail(409, 'already_exists', 'An item with this name already exists');
        }
        make_dir($segs);
        out(entry_of($segs), 201);

    case 'delete':
        need_write($read);
        ignore_user_abort(true);
        $items = items();
        $failed = [];
        foreach (targets($segs, $items) as $t) {
            $full = fs($t);
            if (!is_inside($full)) {
                if ($items === null) {
                    fail(404, 'not_found', 'No such file or folder');
                }
                continue;
            }
            if (!remove($full)) {
                $failed[] = '/' . implode('/', $t);
            }
            drop_thumbs($t);
        }
        if ($failed) {
            fail(409, 'delete_failed', 'Some items could not be deleted', ['items' => $failed]);
        }
        out(['ok' => true]);

    case 'rename':
        need_write($read);
        if (!$segs || param('to') === '') {
            fail(400, 'invalid_path', 'Both a source and "to" are required');
        }
        $dst = destination(param('to'), array_slice($segs, 0, -1));
        move($segs, $dst);
        out(entry_of($dst));

    case 'move':
        need_write($read);
        ignore_user_abort(true);
        $dir = segments(param('to'));
        foreach (targets($segs, items()) as $t) {
            move($t, array_merge($dir, [end($t)]));
        }
        out(['ok' => true]);

    case 'zip':
        need_write($read);
        $items = items();
        $targets = targets($segs, $items);
        $parent = $items === null ? array_slice($segs, 0, -1) : $segs;
        $base = $items === null ? end($segs) : (count($items) === 1 ? end($items[0]) : (end($segs) ?: 'archive'));
        $dst = param('to') !== '' ? destination(param('to'), $parent) : array_merge($parent, [$base . '.zip']);
        $full = creatable($dst);
        if (param('to') === '') {
            $full = unique($full);
            $dst[count($dst) - 1] = substr($full, strrpos($full, '/') + 1);
        } elseif (file_exists($full)) {
            fail(409, 'already_exists', 'An item with this name already exists');
        }
        $tmp = zip_build($targets);
        if (!@rename($tmp, $full)) {
            @unlink($tmp);
            fail(500, 'write_failed', 'Could not save the archive');
        }
        @chmod($full, 0666 & ~umask());
        out(entry_of($dst), 201);

    case 'unzip':
        need_write($read);
        unzip($segs);

    default:
        fail(400, 'unknown_action', 'Unknown action');
}

// ═════════════════════════════════════════════════════════════════════════════
// Request helpers
// ═════════════════════════════════════════════════════════════════════════════

function param(string $name): string
{
    return isset($_GET[$name]) && is_string($_GET[$name]) ? $_GET[$name] : '';
}

function allowed_headers(): string
{
    $asked = preg_replace('/[^A-Za-z0-9\-, ]/', '', $_SERVER['HTTP_ACCESS_CONTROL_REQUEST_HEADERS'] ?? '');
    return $asked !== '' ? $asked
        : 'Authorization, X-Authorization, Content-Type, Content-Range, Range, If-Match, If-None-Match, Accept';
}

/** "?path=/a/b" wins; otherwise the part after the script name ("index.php/a/b"). */
function request_path(): string
{
    if (isset($_GET['path'])) {
        return is_string($_GET['path']) ? $_GET['path'] : fail(400, 'invalid_path', 'Invalid path');
    }
    $uri = explode('?', $_SERVER['REQUEST_URI'] ?? '', 2)[0];
    $script = $_SERVER['SCRIPT_NAME'] ?? '';
    if ($script !== '' && strpos($uri, $script . '/') === 0) {
        return rawurldecode(substr($uri, strlen($script)));
    }
    $info = $_SERVER['PATH_INFO'] ?? $_SERVER['ORIG_PATH_INFO'] ?? '/';
    return is_string($info) && $info !== '' ? $info : '/';
}

function script_name(): string
{
    $script = str_replace('\\', '/', $_SERVER['SCRIPT_NAME'] ?? '');
    $name = substr($script, (int) strrpos($script, '/'));
    return ltrim($name, '/') ?: 'index.php';
}

function self_url(): string
{
    $proto = strtolower(trim(explode(',', $_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')[0]));
    $https = $proto === 'https' || (!empty($_SERVER['HTTPS']) && strtolower($_SERVER['HTTPS']) !== 'off')
        || ($proto === '' && (string) ($_SERVER['SERVER_PORT'] ?? '') === '443');
    $host = $_SERVER['HTTP_HOST'] ?? '';
    if (!preg_match('/^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._\-]+)(:\d{1,5})?$/', $host)) {
        $host = 'localhost';
    }
    $script = str_replace('\\', '/', $_SERVER['SCRIPT_NAME'] ?? '/index.php');
    $script = implode('/', array_map('rawurlencode', explode('/', $script)));
    return ($https ? 'https' : 'http') . '://' . $host . '/' . ltrim($script, '/');
}

/** True for a top-level browser navigation (address bar, link, bookmark). */
function is_navigation(): bool
{
    $mode = $_SERVER['HTTP_SEC_FETCH_MODE'] ?? '';
    if ($mode !== '') {
        return $mode === 'navigate' && ($_SERVER['HTTP_SEC_FETCH_DEST'] ?? 'document') === 'document';
    }
    return stripos($_SERVER['HTTP_ACCEPT'] ?? '', 'text/html') !== false;
}

function bearer_token(): string
{
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($header === '' && function_exists('getallheaders')) {
        foreach ((array) getallheaders() as $key => $value) {
            if (strcasecmp((string) $key, 'Authorization') === 0) {
                $header = (string) $value;
            }
        }
    }
    if ($header === '') {   // some CGI setups drop "Authorization"; the app also sends this one
        $header = $_SERVER['HTTP_X_AUTHORIZATION'] ?? '';
    }
    return preg_match('/^Bearer\s+(\S+)$/i', trim((string) $header), $m) ? $m[1] : '';
}

/**
 * Links signed with the token give time-limited read access to one item, so that
 * <img>, <video> and shared links work without an Authorization header:
 *   signature = HMAC-SHA256(token, "<path>\n<action>\n<expires>[\n<item>...]")
 */
function signature_ok(string $path, string $action): bool
{
    $sig = $_GET['signature'] ?? '';
    $exp = $_GET['expires'] ?? '';
    $items = $_GET['items'] ?? [];
    if (TOKEN === '' || !is_string($sig) || !is_string($exp) || !ctype_digit($exp) || (int) $exp < time()) {
        return false;
    }
    foreach ($items = (array) $items as $item) {
        if (!is_string($item)) {
            return false;
        }
    }
    $message = implode("\n", array_merge([$path, $action, $exp], $items));
    return hash_equals(hash_hmac('sha256', $message, TOKEN), strtolower($sig));
}

function need_read(bool $read): void
{
    if (!$read) {
        fail(405, 'method_not_allowed', 'Use GET for this action');
    }
}

function need_write(bool $read): void
{
    if ($read) {
        fail(405, 'method_not_allowed', 'Use POST for this action');
    }
}

/** Optional list of child paths (query "items[]=a", form field or JSON body {"items": [...]}). */
function items(): ?array
{
    $raw = $_GET['items'] ?? $_POST['items'] ?? null;
    if ($raw === null && stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') === 0) {
        $json = json_decode((string) file_get_contents('php://input'), true);
        $raw = is_array($json) ? ($json['items'] ?? null) : null;
    }
    if ($raw === null) {
        return null;
    }
    $out = [];
    foreach ((array) $raw as $item) {
        $s = is_string($item) ? segments($item) : [];
        if (!$s) {
            fail(400, 'invalid_path', 'Invalid item');
        }
        $out[] = $s;
    }
    return $out ?: fail(400, 'invalid_path', 'No items given');
}

function targets(array $segs, ?array $items): array
{
    if ($items === null) {
        return $segs ? [$segs] : fail(400, 'invalid_path', 'The root folder cannot be changed');
    }
    return array_map(function ($item) use ($segs) {
        return array_merge($segs, $item);
    }, $items);
}

function destination(string $to, array $parent): array
{
    $dst = $to[0] === '/' ? segments($to) : array_merge($parent, segments($to));
    return $dst ?: fail(400, 'invalid_path', 'Invalid destination');
}

// ═════════════════════════════════════════════════════════════════════════════
// Responses
// ═════════════════════════════════════════════════════════════════════════════

function out($data, int $status = 200): void
{
    $json = (string) json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    if (strlen($json) > 2048 && function_exists('gzencode') && !ini_get('zlib.output_compression')
        && stripos($_SERVER['HTTP_ACCEPT_ENCODING'] ?? '', 'gzip') !== false) {
        $json = (string) gzencode($json, 6);
        header('Content-Encoding: gzip');
        header('Vary: Accept-Encoding');
    }
    header('Content-Length: ' . strlen($json));
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'HEAD') {
        echo $json;
    }
    exit;
}

function fail(int $status, string $code, string $message, array $extra = []): void
{
    out(['error' => ['code' => $code, 'message' => $message] + $extra], $status);
}

function send_file(string $full, string $name, bool $download, string $cache = 'private, no-cache'): void
{
    clearstatcache();
    if (!is_file($full) || !is_readable($full)) {
        fail(404, 'not_found', 'No such file');
    }
    $size = (int) filesize($full);
    $etag = etag($full);
    list($type, $inline) = content_type($name);
    while (ob_get_level()) {
        ob_end_clean();
    }
    @ini_set('zlib.output_compression', '0');
    if (function_exists('apache_setenv')) {
        @apache_setenv('no-gzip', '1');
    }
    $ascii = preg_replace('/[^\x20-\x7E]|["\\\\%]/', '_', $name);
    header('Content-Type: ' . $type);
    header('Content-Disposition: ' . ($download || !$inline ? 'attachment' : 'inline')
        . '; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($name));
    header('X-Content-Type-Options: nosniff');
    header('Accept-Ranges: bytes');
    header('ETag: ' . $etag);
    header('Last-Modified: ' . gmdate('D, d M Y H:i:s', (int) filemtime($full)) . ' GMT');
    header('Cache-Control: ' . $cache);
    // Scripts inside SVG and friends never run. PDFs are the exception: browsers do not show them in a sandbox.
    if ($type !== 'application/pdf') {
        header("Content-Security-Policy: sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'");
    }
    if (trim($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === $etag) {
        http_response_code(304);
        exit;
    }
    $start = 0;
    $end = $size - 1;
    $ifRange = trim($_SERVER['HTTP_IF_RANGE'] ?? '');
    if ($size > 0 && ($ifRange === '' || $ifRange === $etag)
        && preg_match('/^bytes=(\d*)-(\d*)$/', trim($_SERVER['HTTP_RANGE'] ?? ''), $m) && $m[1] . $m[2] !== '') {
        if ($m[1] === '') {
            $start = max(0, $size - (int) $m[2]);
        } else {
            $start = (int) $m[1];
            $end = $m[2] === '' ? $end : min($end, (int) $m[2]);
        }
        if ($start > $end) {
            http_response_code(416);
            header("Content-Range: bytes */$size");
            exit;
        }
        http_response_code(206);
        header("Content-Range: bytes $start-$end/$size");
    }
    $left = $end - $start + 1;
    header('Content-Length: ' . $left);
    if (($_SERVER['REQUEST_METHOD'] ?? '') === 'HEAD' || $left <= 0 || !($fp = @fopen($full, 'rb'))) {
        exit;
    }
    fseek($fp, $start);
    while ($left > 0 && !feof($fp) && !connection_aborted()) {
        $chunk = fread($fp, (int) min(262144, $left));
        if ($chunk === false || $chunk === '') {
            break;
        }
        echo $chunk;
        flush();
        $left -= strlen($chunk);
    }
    exit;
}

function etag(string $full): string
{
    clearstatcache(true, $full);
    return sprintf('"%x-%x"', (int) @filemtime($full), (int) @filesize($full));
}

/** [Content-Type header, may be shown inline]. Anything a browser could execute is sent as plain text. */
function content_type(string $name): array
{
    $mime = mime($name);
    if (preg_match('#^(image|audio|video)/#', $mime) || $mime === 'application/pdf') {
        return [$mime, true];
    }
    if (strpos($mime, 'text/') === 0 || in_array($mime, ['application/json', 'application/xml', 'application/javascript'], true)) {
        return [$mime === 'text/vtt' ? 'text/vtt; charset=utf-8' : 'text/plain; charset=utf-8', true];
    }
    return ['application/octet-stream', false];
}

function ext(string $name): string
{
    $dot = strrpos($name, '.');
    return $dot === false ? '' : strtolower(substr($name, $dot + 1));
}

function mime(string $name): string
{
    static $map = null;
    if ($map === null) {
        $map = [];
        $types = [
            'image/jpeg' => 'jpg jpeg jpe jfif', 'image/png' => 'png', 'image/gif' => 'gif', 'image/webp' => 'webp',
            'image/avif' => 'avif', 'image/bmp' => 'bmp', 'image/svg+xml' => 'svg', 'image/x-icon' => 'ico',
            'image/heic' => 'heic heif', 'image/tiff' => 'tif tiff', 'image/vnd.adobe.photoshop' => 'psd',
            'video/mp4' => 'mp4 m4v', 'video/webm' => 'webm', 'video/quicktime' => 'mov', 'video/x-matroska' => 'mkv',
            'video/x-msvideo' => 'avi', 'video/ogg' => 'ogv', 'video/mpeg' => 'mpg mpeg', 'video/mp2t' => 'm2ts mts',
            'video/3gpp' => '3gp', 'video/x-ms-wmv' => 'wmv', 'video/x-flv' => 'flv',
            'audio/mpeg' => 'mp3', 'audio/mp4' => 'm4a', 'audio/aac' => 'aac', 'audio/wav' => 'wav', 'audio/ogg' => 'ogg oga',
            'audio/opus' => 'opus', 'audio/flac' => 'flac', 'audio/webm' => 'weba', 'audio/midi' => 'mid midi',
            'audio/x-ms-wma' => 'wma', 'audio/aiff' => 'aif aiff',
            'application/pdf' => 'pdf', 'application/zip' => 'zip', 'application/gzip' => 'gz tgz',
            'application/x-tar' => 'tar', 'application/x-7z-compressed' => '7z', 'application/vnd.rar' => 'rar',
            'application/x-bzip2' => 'bz2', 'application/x-xz' => 'xz',
            'application/json' => 'json jsonc json5 geojson map webmanifest ipynb', 'application/xml' => 'xml xsl xsd rss atom plist',
            'application/javascript' => 'js mjs cjs',
            'text/html' => 'html htm xhtml', 'text/css' => 'css', 'text/csv' => 'csv', 'text/markdown' => 'md markdown mdx',
            'text/vtt' => 'vtt', 'text/calendar' => 'ics', 'text/vcard' => 'vcf',
            'text/plain' => 'txt text log tsv srt ass nfo yml yaml toml ini cfg conf env properties lock ts tsx jsx vue svelte astro'
                . ' py rb go rs java kt kts scala swift dart c h cc cpp cxx hpp cs m mm r jl lua tcl ex exs erl hs clj lisp ml'
                . ' sh bash zsh fish awk sed sql graphql gql proto tex bib rst adoc org diff patch gradle cmake mk make'
                . ' dockerfile gitignore gitattributes editorconfig npmrc eslintrc prettierrc babelrc tpl twig hbs ejs liquid'
                . ' scss sass less styl vim nix tf hcl gd glsl wgsl asm s f90 pas d zig nim v sv vhd',
            'application/msword' => 'doc', 'application/vnd.ms-excel' => 'xls', 'application/vnd.ms-powerpoint' => 'ppt',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document' => 'docx',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' => 'xlsx',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation' => 'pptx',
            'application/epub+zip' => 'epub', 'application/rtf' => 'rtf', 'font/woff2' => 'woff2', 'font/woff' => 'woff',
            'font/ttf' => 'ttf', 'font/otf' => 'otf', 'application/wasm' => 'wasm',
        ];
        foreach ($types as $type => $exts) {
            foreach (explode(' ', $exts) as $e) {
                $map[$e] = $type;
            }
        }
    }
    $ext = ext($name);
    if ($ext === '') {   // README, Makefile, LICENSE, .gitignore ...
        return preg_match('/^(readme|license|licence|copying|authors|changelog|makefile|dockerfile|gemfile|rakefile|procfile|notice|todo|version)$/i', $name)
            ? 'text/plain' : 'application/octet-stream';
    }
    return $map[$ext] ?? 'application/octet-stream';
}

// ═════════════════════════════════════════════════════════════════════════════
// Paths — everything below the script's directory, nothing else
// ═════════════════════════════════════════════════════════════════════════════

/** Split and validate a path. Refuses "..", control characters and protected names. */
function segments(string $path): array
{
    $out = [];
    foreach (explode('/', $path) as $name) {
        if ($name === '' || $name === '.') {
            continue;
        }
        $error = name_error($name);
        if ($error !== null) {
            fail($error === 'forbidden_name' ? 403 : 400, $error, $error === 'forbidden_name'
                ? 'This kind of file is not allowed here' : 'Invalid file or folder name');
        }
        $out[] = $name;
    }
    return $out;
}

function name_error(string $name): ?string
{
    if ($name === '' || $name === '.' || $name === '..' || strlen($name) > 255 || !preg_match('//u', $name)
        || preg_match('/[\x00-\x1F\x7F\/\\\\]/', $name) || preg_match('/^ |[ .]$/', $name)
        || (DIRECTORY_SEPARATOR === '\\' && preg_match('/[<>:"|?*]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i', $name))) {
        return 'invalid_name';
    }
    return is_protected($name) ? 'forbidden_name' : null;
}

/** Server-side scripts, server configuration, executables and this proxy's own data. */
function is_protected(string $name): bool
{
    // Compare the way a lenient file system would: no case, no invisible characters, no spaces.
    $n = strtolower((string) preg_replace('/[\p{Cf}\p{Z}\s]+/u', '', $name));
    $n = rtrim(explode(':', $n)[0], '.');   // "x.php::\$DATA" is "x.php" on NTFS
    if ($n === '' || $n === DATA_DIR || preg_match(CONFIG_NAMES, $n)) {
        return true;
    }
    $parts = explode('.', $n);
    $last = count($parts) > 1 ? (string) end($parts) : '';
    foreach (array_slice($parts, 1) as $part) {
        if (preg_match(EXEC_PARTS, $part)) {
            return true;
        }
    }
    return $last !== '' && preg_match(EXEC_ENDS, $last) === 1;
}

function fs(array $segs): string
{
    return $segs ? ROOT . '/' . implode('/', $segs) : ROOT;
}

/** An existing path counts only when it is its own real path: symbolic links are never followed. */
function is_inside(string $full): bool
{
    $real = realpath($full);
    return $real !== false && str_replace('\\', '/', $real) === $full;
}

function existing(array $segs): string
{
    $full = fs($segs);
    clearstatcache();
    if (!is_inside($full)) {
        fail(404, 'not_found', 'No such file or folder');
    }
    return $full;
}

/** Create a folder and its parents, refusing to walk through links or files. */
function make_dir(array $segs): string
{
    $cur = ROOT;
    foreach ($segs as $name) {
        $cur .= '/' . $name;
        if (is_link($cur)) {
            fail(403, 'forbidden', 'Symbolic links are not followed');
        }
        if (is_dir($cur)) {
            if (!is_inside($cur)) {
                fail(409, 'already_exists', 'A folder with a similar name already exists');
            }
            continue;
        }
        if (file_exists($cur)) {
            fail(409, 'not_a_directory', 'A file is in the way');
        }
        if (!@mkdir($cur) && !is_dir($cur)) {
            fail(500, 'write_failed', 'Could not create the folder (check permissions)');
        }
    }
    return $cur;
}

/** Full path for something about to be written; parent folders are created. */
function creatable(array $segs): string
{
    if (!$segs) {
        fail(400, 'invalid_path', 'A name is required');
    }
    $full = make_dir(array_slice($segs, 0, -1)) . '/' . end($segs);
    if (is_link($full) || (file_exists($full) && !is_inside($full))) {
        fail(409, 'already_exists', 'An item with a similar name already exists');
    }
    return $full;
}

/** "name.txt" -> "name (1).txt" when taken. */
function unique(string $full): string
{
    $slash = (int) strrpos($full, '/');
    $name = substr($full, $slash + 1);
    $dot = strrpos($name, '.');
    $stem = $dot ? substr($name, 0, $dot) : $name;
    $ext = $dot ? substr($name, $dot) : '';
    for ($i = 1; file_exists($full) || is_link($full); $i++) {
        $full = substr($full, 0, $slash + 1) . $stem . " ($i)" . $ext;
    }
    return $full;
}

/**
 * Files are linked to by their own address (https://example.com/drive/photo.jpg), which the web server answers
 * without PHP. On Apache and LiteSpeed this adds the CORS headers for those answers to .htaccess, once.
 * A block written by an earlier version is replaced.
 */
function cors_htaccess(): void
{
    $file = ROOT . '/.htaccess';
    $old = is_file($file) ? (string) @file_get_contents($file) : '';
    // Not for PHP scripts: this proxy sends its own headers, and where PHP runs as FastCGI/CGI the web server
    // would add a second copy, which browsers reject.
    $rules = "# BEGIN Fable Drive CORS\n<IfModule mod_headers.c>\n<FilesMatch \"^(?!.*\\.(?i:php)$)\">\n"
        . "Header set Access-Control-Allow-Origin *\n"
        . "Header set Access-Control-Allow-Headers *\n"
        . "Header set Access-Control-Allow-Methods *\n"
        . "Header set Access-Control-Expose-Headers *\n"
        . "Header set Access-Control-Max-Age 86400\n"
        . "Header set Access-Control-Allow-Credentials true\n"
        . "</FilesMatch>\n</IfModule>\n# END Fable Drive CORS\n";
    if (is_link($file) || !is_writable(is_file($file) ? $file : ROOT)) {
        return;
    }
    $block = '/^# BEGIN Fable Drive CORS\R.*?^# END Fable Drive CORS\R?/ms';
    if (preg_match($block, $old, $m)) {   // written by an earlier version: bring it up to date
        if ($m[0] !== $rules) {
            @file_put_contents($file, str_replace($m[0], $rules, $old), LOCK_EX);
        }
    } elseif (strpos($old, 'Access-Control-Allow-Origin') === false) {
        @file_put_contents($file, ($old !== '' && substr($old, -1) !== "\n" ? "\n" : '') . $rules, FILE_APPEND | LOCK_EX);
    }
}

/**
 * Where thumbnails and unfinished uploads are kept. With a token the folder's name is derived from it and
 * cannot be guessed: a web server that also serves this directory itself (nginx ignores the .htaccess
 * below) then does not hand out thumbnails of protected files.
 */
function data_root(): string
{
    return ROOT . '/' . DATA_DIR . '/' . (TOKEN === '' ? 'public' : substr(hash_hmac('sha256', 'fable-drive data', TOKEN), 0, 24));
}

function data_dir(string $sub = ''): string
{
    $top = ROOT . '/' . DATA_DIR;
    $dir = data_root();
    if (!is_dir($dir)) {
        if (!@mkdir($dir, 0777, true) && !is_dir($dir)) {
            fail(500, 'write_failed', 'The directory is not writable by PHP');
        }
        @file_put_contents($top . '/.htaccess', "Require all denied\nDeny from all\n");
        @file_put_contents($top . '/index.html', '');
        @file_put_contents($dir . '/index.html', '');
    }
    if ($sub !== '' && !is_dir($dir . '/' . $sub)) {
        @mkdir($dir . '/' . $sub, 0777, true);
    }
    return $sub === '' ? $dir : $dir . '/' . $sub;
}

function temp_file(): string
{
    return data_dir('uploads') . '/' . bin2hex(random_bytes(12)) . '.tmp';
}

function space(string $fn)
{
    $bytes = function_exists($fn) ? @$fn(ROOT) : false;
    return $bytes === false ? null : (float) $bytes;
}

// ═════════════════════════════════════════════════════════════════════════════
// Listing and search
// ═════════════════════════════════════════════════════════════════════════════

function entry(string $full, array $segs): ?array
{
    $name = (string) end($segs);
    if (is_link($full) || name_error($name) !== null) {
        return null;
    }
    $stat = @stat($full);
    if (!$stat) {
        return null;
    }
    if (is_dir($full)) {
        return ['name' => $name, 'type' => 'dir', 'mtime' => $stat['mtime']];
    }
    if (!is_file($full)) {
        return null;
    }
    $e = ['name' => $name, 'type' => 'file', 'size' => $stat['size'], 'mtime' => $stat['mtime'], 'mime' => mime($name)];
    if (media_kind($name) !== '') {
        $e['thumb'] = thumb_ready($segs, $stat['mtime']) || (!thumb_failed($segs, $stat['mtime']) && can_thumb($name));
    }
    return $e;
}

function entry_of(array $segs): array
{
    clearstatcache();
    $e = entry(fs($segs), $segs);
    return ($e ?: fail(500, 'write_failed', 'The item could not be read back')) + ['path' => '/' . implode('/', $segs)];
}

function children(string $full): array
{
    $names = @scandir($full);
    return $names === false ? [] : array_values(array_diff($names, ['.', '..']));
}

function listing(array $segs): array
{
    $out = [];
    foreach (children(fs($segs)) as $name) {
        $e = entry(fs($segs) . '/' . $name, array_merge($segs, [$name]));
        if ($e !== null) {
            $out[] = $e;
        }
    }
    return $out;
}

function search(array $segs, string $query): array
{
    $query = trim($query);
    if ($query === '') {
        return [];
    }
    $lower = function_exists('mb_strtolower') ? 'mb_strtolower' : 'strtolower';
    $needle = $lower($query);
    $out = [];
    $queue = [$segs];
    $seen = 0;
    $deadline = microtime(true) + 8;
    while ($queue && count($out) < 300 && $seen < 200000 && microtime(true) < $deadline) {
        $dir = array_shift($queue);
        foreach (children(fs($dir)) as $name) {
            $seen++;
            $child = array_merge($dir, [$name]);
            $e = entry(fs($child), $child);
            if ($e === null) {
                continue;
            }
            if ($e['type'] === 'dir') {
                $queue[] = $child;
            }
            if (strpos($lower($name), $needle) !== false && count($out) < 300) {
                $out[] = $e + ['dir' => '/' . implode('/', $dir)];
            }
        }
    }
    return $out;
}

// ═════════════════════════════════════════════════════════════════════════════
// Uploads — plain (PUT/POST body), resumable (Content-Range) and form (multipart)
// ═════════════════════════════════════════════════════════════════════════════

function ini_bytes(string $key): int
{
    $value = trim((string) ini_get($key));
    $n = (float) $value;
    switch (strtolower(substr($value, -1))) {
        case 'g': $n *= 1024;
        // no break
        case 'm': $n *= 1024;
        // no break
        case 'k': $n *= 1024;
    }
    return (int) $n;
}

/** Largest request body a client should send in one piece. */
function max_chunk(): int
{
    $post = ini_bytes('post_max_size');
    return (int) min($post > 0 ? $post : PHP_INT_MAX, 64 * 1048576);
}

function part_file(array $segs, int $total): string
{
    if (!$segs || $total < 1) {
        fail(400, 'invalid_range', 'A file path and its total size are required');
    }
    $id = substr(param('id'), 0, 200);
    return data_dir('uploads') . '/' . sha1(implode('/', $segs) . "\n" . $total . "\n" . $id) . '.part';
}

/** Copy the request body to $out. Returns the number of bytes written. */
function receive($out, ?int $limit = null): int
{
    $in = fopen('php://input', 'rb');
    $n = 0;
    while ($in && !feof($in)) {
        $buf = fread($in, 1048576);
        if ($buf === false || $buf === '') {
            break;
        }
        if ($limit !== null && $n + strlen($buf) > $limit) {
            fail(413, 'too_large', 'The request body is larger than announced');
        }
        for ($done = 0; $done < strlen($buf); $done += $w) {
            $w = fwrite($out, substr($buf, $done));
            if (!$w) {
                fail(507, 'insufficient_storage', 'Could not write: the disk may be full');
            }
        }
        $n += strlen($buf);
    }
    return $n;
}

function body_error(int $got, ?int $announced): void
{
    if ($got === 0 && $announced > max_chunk()) {
        fail(413, 'too_large', 'The body exceeds post_max_size: send smaller pieces with Content-Range', ['max_chunk' => max_chunk()]);
    }
    fail(400, 'incomplete_body', 'The upload was interrupted');
}

function upload(array $segs, string $rawPath): void
{
    if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'multipart/form-data') === 0) {
        form_upload($segs);
    }
    if (!$segs || substr($rawPath, -1) === '/') {
        fail(400, 'invalid_path', 'A file name is required');
    }
    $full = fs($segs);
    $conflict = conflict_mode();
    if (is_dir($full)) {
        fail(409, 'is_directory', 'A folder with this name already exists');
    }
    $ifMatch = trim($_SERVER['HTTP_IF_MATCH'] ?? '');
    if ($ifMatch !== '' && $ifMatch !== '*' && (!is_file($full) || etag($full) !== $ifMatch)) {
        fail(412, 'precondition_failed', 'The file was changed by someone else');
    }
    if ($conflict === 'fail' && (file_exists($full) || is_link($full))) {
        fail(409, 'already_exists', 'An item with this name already exists');
    }
    $announced = isset($_SERVER['CONTENT_LENGTH']) && $_SERVER['CONTENT_LENGTH'] !== '' ? (int) $_SERVER['CONTENT_LENGTH'] : null;
    if (mt_rand(1, 25) === 1) {
        sweep();
    }

    $range = trim($_SERVER['HTTP_CONTENT_RANGE'] ?? '');
    if ($range === '') {   // the whole file in one request
        $tmp = temp_file();
        $out = fopen($tmp, 'wb') ?: fail(500, 'write_failed', 'The directory is not writable by PHP');
        $got = receive($out);
        fclose($out);
        if ($announced !== null && $got !== $announced) {
            @unlink($tmp);
            body_error($got, $announced);
        }
        out(place($tmp, $segs, $conflict), 201);
    }

    // One piece of a resumable upload: "Content-Range: bytes <first>-<last>/<total>"
    if (!preg_match('/^bytes (\d+)-(\d+)\/(\d+)$/', $range, $m) || (int) $m[2] < (int) $m[1] || (int) $m[2] >= (int) $m[3]) {
        fail(400, 'invalid_range', 'Content-Range must look like "bytes 0-1023/4096"');
    }
    list(, $first, $last, $total) = array_map('intval', $m);
    $part = part_file($segs, $total);
    $fp = fopen($part, 'c+b') ?: fail(500, 'write_failed', 'The directory is not writable by PHP');
    flock($fp, LOCK_EX);
    $have = (int) fstat($fp)['size'];
    if ($first === 0 && $have > 0) {   // starting over
        ftruncate($fp, 0);
        $have = 0;
    }
    if ($first !== $have) {
        fclose($fp);
        fail(409, 'offset_mismatch', "Continue from byte $have", ['offset' => $have]);
    }
    fseek($fp, 0, SEEK_END);
    $got = receive($fp, $last - $first + 1);
    fflush($fp);
    $have += $got;
    if ($got !== $last - $first + 1) {
        fclose($fp);
        body_error($got, $announced);
    }
    if ($have < $total) {
        fclose($fp);
        out(['offset' => $have, 'total' => $total], 202);
    }
    fclose($fp);
    out(place($part, $segs, $conflict), 201);
}

function conflict_mode(): string
{
    $mode = param('conflict') ?: 'replace';
    return in_array($mode, ['replace', 'rename', 'fail'], true) ? $mode : fail(400, 'invalid_parameter', 'conflict must be replace, rename or fail');
}

/** Move a finished temporary file to its place and return the new entry. */
function place(string $tmp, array $segs, string $conflict, bool $uploaded = false): array
{
    ignore_user_abort(true);
    $full = fs($segs);
    $taken = file_exists($full) || is_link($full);
    $error = null;
    if ($taken && is_dir($full)) {
        $error = ['is_directory', 'A folder with this name already exists'];
    } elseif ($taken && $conflict === 'fail') {
        $error = ['already_exists', 'An item with this name already exists'];
    } elseif ($taken && $conflict === 'replace' && !is_inside($full)) {
        $error = ['already_exists', 'An item with a similar name already exists'];
    }
    if ($error) {
        @unlink($tmp);
        fail(409, $error[0], $error[1]);
    }
    make_dir(array_slice($segs, 0, -1));
    if ($conflict === 'rename') {
        $full = unique($full);
        $segs[count($segs) - 1] = substr($full, strrpos($full, '/') + 1);
    }
    if (!($uploaded ? @move_uploaded_file($tmp, $full) : @rename($tmp, $full))) {
        @unlink($tmp);
        fail(500, 'write_failed', 'Could not save the file (check permissions)');
    }
    @chmod($full, 0666 & ~umask());
    @touch($full);
    drop_thumbs($segs);
    make_thumbs($full, $segs);
    return entry_of($segs);
}

/** curl -F "file[]=@a.jpg" -F "file[]=@b.jpg" "$URL/folder/"  (PHP keeps only the last of several fields called "file") */
function form_upload(array $segs): void
{
    $files = [];
    $walk = function ($name, $tmp, $error, $fullPath) use (&$walk, &$files) {
        if (is_array($name)) {
            foreach ($name as $k => $v) {
                $walk($v, $tmp[$k] ?? '', $error[$k] ?? UPLOAD_ERR_NO_FILE, is_array($fullPath) ? ($fullPath[$k] ?? '') : '');
            }
        } elseif ($error !== UPLOAD_ERR_NO_FILE) {
            $files[] = [is_string($fullPath) && $fullPath !== '' ? $fullPath : (string) $name, (string) $tmp, (int) $error];
        }
    };
    foreach ($_FILES as $f) {
        $walk($f['name'] ?? '', $f['tmp_name'] ?? '', $f['error'] ?? UPLOAD_ERR_NO_FILE, $f['full_path'] ?? '');
    }
    if (!$files) {
        fail(413, 'too_large', 'No file arrived: it may exceed post_max_size. Use "curl -T" instead', ['max_chunk' => max_chunk()]);
    }
    $conflict = conflict_mode();
    $jobs = [];
    foreach ($files as $f) {   // validate everything before touching the disk
        if ($f[2] !== UPLOAD_ERR_OK) {
            $big = $f[2] === UPLOAD_ERR_INI_SIZE || $f[2] === UPLOAD_ERR_FORM_SIZE;
            fail($big ? 413 : 400, $big ? 'too_large' : 'incomplete_body',
                $big ? 'The file exceeds upload_max_filesize. Use "curl -T" instead' : 'The upload was interrupted');
        }
        $rel = segments(str_replace('\\', '/', $f[0]));
        if (!$rel || !is_uploaded_file($f[1])) {
            fail(400, 'invalid_name', 'Invalid file name');
        }
        $jobs[] = [$f[1], array_merge($segs, $rel)];
    }
    $entries = [];
    foreach ($jobs as $job) {
        $entries[] = place($job[0], $job[1], $conflict, true);
    }
    out(['entries' => $entries], 201);
}

/** Forget unfinished uploads and temporary files after two days. */
function sweep(): void
{
    $dir = data_root() . '/uploads';
    foreach (children($dir) as $name) {
        if (@filemtime("$dir/$name") < time() - 172800) {
            @unlink("$dir/$name");
        }
    }
    // Data that belongs to a token which is no longer in use.
    $top = ROOT . '/' . DATA_DIR;
    foreach (children($top) as $name) {
        if ("$top/$name" !== data_root() && is_dir("$top/$name") && !is_link("$top/$name")) {
            remove("$top/$name");
        }
    }
}

// ═════════════════════════════════════════════════════════════════════════════
// Delete, rename, move
// ═════════════════════════════════════════════════════════════════════════════

/** Delete a file or a whole folder. Protected files inside are left alone (so the folder stays). */
function remove(string $full): bool
{
    if (is_link($full) || !is_dir($full)) {
        return @unlink($full);
    }
    $ok = true;
    foreach (children($full) as $name) {
        $ok = (name_error($name) === null && remove($full . '/' . $name)) && $ok;
    }
    return $ok && @rmdir($full);
}

function move(array $from, array $to): void
{
    $src = existing($from);
    if (!$from) {
        fail(400, 'invalid_path', 'The root folder cannot be moved');
    }
    if ($from === $to) {
        return;
    }
    if (array_slice($to, 0, count($from)) === $from) {
        fail(400, 'invalid_destination', 'A folder cannot be moved into itself');
    }
    $parent = make_dir(array_slice($to, 0, -1));
    $dst = $parent . '/' . end($to);
    $sameFile = file_exists($dst) && realpath($dst) === realpath($src);   // only the letter case changes
    if ((file_exists($dst) || is_link($dst)) && !$sameFile) {
        fail(409, 'already_exists', 'An item with this name already exists');
    }
    if (!@rename($src, $dst)) {
        fail(500, 'write_failed', 'Could not move the item (check permissions)');
    }
    $thumbs = data_root() . '/thumbs/';
    drop_thumbs($to);
    @mkdir(dirname($thumbs . implode('/', $to)), 0777, true);
    foreach (is_dir($dst) ? [''] : ['.t.' . thumb_ext(), '.p.' . thumb_ext(), '.fail'] as $suffix) {
        if (file_exists($thumbs . implode('/', $from) . $suffix)) {
            @rename($thumbs . implode('/', $from) . $suffix, $thumbs . implode('/', $to) . $suffix);
        }
    }
}

// ═════════════════════════════════════════════════════════════════════════════
// Zip
// ═════════════════════════════════════════════════════════════════════════════

function need_zip(): void
{
    if (!class_exists('ZipArchive')) {
        fail(501, 'not_supported', 'The PHP zip extension is not installed on this server');
    }
}

/** Build an archive of the given items in a temporary file and return its path. */
function zip_build(array $targets): string
{
    need_zip();
    $sources = [];
    foreach ($targets as $t) {
        $sources[] = [existing($t), (string) end($t)];
    }
    $tmp = temp_file();
    $zip = new ZipArchive();
    if ($zip->open($tmp, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
        fail(500, 'write_failed', 'Could not create the archive');
    }
    $count = 0;
    foreach ($sources as $s) {
        zip_add($zip, $s[0], $s[1], $count);
    }
    if ($count === 0) {
        $zip->addFromString('.empty', '');
    }
    if (!$zip->close() || !is_file($tmp)) {
        @unlink($tmp);
        fail(507, 'insufficient_storage', 'Could not write the archive: the disk may be full');
    }
    return $tmp;
}

function zip_add(ZipArchive $zip, string $full, string $local, int &$count): void
{
    if (is_link($full)) {
        return;
    }
    if (is_dir($full)) {
        $zip->addEmptyDir($local);
        $count++;
        foreach (children($full) as $name) {
            if (name_error($name) === null) {
                zip_add($zip, $full . '/' . $name, $local . '/' . $name, $count);
            }
        }
    } elseif (is_file($full) && $zip->addFile($full, $local)) {
        $count++;
        if (preg_match('#^(image/(jpeg|png|gif|webp|avif)|video/|audio/|application/(zip|gzip|x-7z|vnd\.rar|x-xz|x-bzip2))#', mime($local))) {
            $zip->setCompressionName($local, ZipArchive::CM_STORE);   // already compressed
        }
    }
}

/** Download a folder (or some of its items) as one archive. */
function send_zip(array $segs): void
{
    $items = items();
    if ($items === null && !$segs) {
        $items = array_map(function ($e) {
            return [$e['name']];
        }, listing([]));
    }
    $name = $items !== null && count($items) === 1 ? end($items[0]) : (end($segs) ?: 'drive');
    $tmp = zip_build($items === null ? [$segs] : targets($segs, $items));
    register_shutdown_function(function () use ($tmp) {
        @unlink($tmp);
    });
    send_file($tmp, $name . '.zip', true, 'no-store');
}

function unzip(array $segs): void
{
    need_zip();
    ignore_user_abort(true);
    $src = existing($segs);
    $zip = new ZipArchive();
    if (!is_file($src) || $zip->open($src) !== true) {
        fail(415, 'invalid_archive', 'This file is not a readable zip archive');
    }
    if ($zip->numFiles > 100000) {
        fail(413, 'too_large', 'The archive has too many entries');
    }
    // Decode names and find out whether everything sits in one top-level folder.
    $names = [];
    $tops = [];
    $nested = $zip->numFiles > 0;
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $names[$i] = trim(str_replace('\\', '/', zip_name($zip, $i)), '/');
        $tops[explode('/', $names[$i])[0]] = true;
        $nested = $nested && (strpos($names[$i], '/') !== false || substr((string) $zip->getNameIndex($i), -1) === '/');
    }
    $single = count($tops) === 1 && $nested ? (string) key($tops) : '';
    $parent = array_slice($segs, 0, -1);
    if (param('to') !== '') {
        $dst = destination(param('to'), $parent);
        $single = '';
    } else {
        $stem = preg_replace('/\.zip$/i', '', (string) end($segs));
        $stem = $single !== '' && name_error($single) === null ? $single : ($stem !== end($segs) ? $stem : $stem . ' (extracted)');
        $full = unique(creatable(array_merge($parent, [$stem])));
        $dst = array_merge($parent, [substr($full, strrpos($full, '/') + 1)]);
    }
    // Into an existing folder ("to"): files that are already there are kept unless conflict=replace is given.
    $conflict = param('conflict') === '' ? 'rename' : conflict_mode();
    $budget = space('disk_free_space');
    $budget = $budget === null ? PHP_INT_MAX : $budget * 0.95;
    $done = 0;
    $skipped = [];
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $name = $names[$i];
        if ($single !== '') {   // "photos.zip" containing "photos/..." becomes "photos/...", not "photos/photos/..."
            $name = (string) substr($name, strlen($single) + 1);
        }
        $rel = [];
        foreach (explode('/', $name) as $part) {
            if ($part === '' || $part === '.') {
                continue;
            }
            if (name_error($part) !== null) {
                $rel = null;
                break;
            }
            $rel[] = $part;
        }
        $isDir = substr((string) $zip->getNameIndex($i), -1) === '/';
        if ($rel === [] && $isDir) {
            continue;
        }
        $opsys = $attr = 0;
        $zip->getExternalAttributesIndex($i, $opsys, $attr);
        $isLink = $opsys === ZipArchive::OPSYS_UNIX && (($attr >> 16) & 0xF000) === 0xA000;
        if (!$rel || $isLink) {
            $skipped[] = $names[$i];
            continue;
        }
        $target = array_merge($dst, $rel);
        if ($isDir) {
            make_dir($target);
            continue;
        }
        $in = method_exists($zip, 'getStreamIndex') ? $zip->getStreamIndex($i) : $zip->getStream((string) $zip->getNameIndex($i));
        $full = fs($target);
        if (!$in || is_dir($full) || is_link($full) || ($conflict === 'fail' && file_exists($full))) {
            $skipped[] = $names[$i];
            continue;
        }
        if ($conflict === 'rename' && file_exists($full)) {
            $full = unique($full);
            $target[count($target) - 1] = substr($full, strrpos($full, '/') + 1);
        }
        make_dir(array_slice($target, 0, -1));
        $tmp = temp_file();
        $out = fopen($tmp, 'wb') ?: fail(500, 'write_failed', 'The directory is not writable by PHP');
        while (!feof($in)) {
            $buf = fread($in, 1048576);
            if ($buf === false || $buf === '') {
                break;
            }
            $budget -= strlen($buf);
            if ($budget < 0 || fwrite($out, $buf) !== strlen($buf)) {
                fclose($out);
                @unlink($tmp);
                fail(507, 'insufficient_storage', 'Not enough disk space to extract this archive');
            }
        }
        fclose($in);
        fclose($out);
        if (!@rename($tmp, $full)) {
            @unlink($tmp);
            $skipped[] = $names[$i];
            continue;
        }
        @chmod($full, 0666 & ~umask());
        drop_thumbs($target);
        $done++;
    }
    $zip->close();
    make_dir($dst);
    out(entry_of($dst) + ['extracted' => $done, 'skipped' => array_slice($skipped, 0, 50), 'skipped_count' => count($skipped)], 201);
}

/** Entry name as UTF-8. Archives made on older Windows use a legacy code page: pass ?encoding=CP932 etc. */
function zip_name(ZipArchive $zip, int $i): string
{
    $raw = (string) $zip->getNameIndex($i, ZipArchive::FL_ENC_RAW);
    if (preg_match('//u', $raw)) {
        return $raw;
    }
    $encoding = strtoupper(param('encoding'));
    if (in_array($encoding, ['CP932', 'GB18030', 'BIG5', 'CP949', 'CP1258', 'CP1252'], true)) {
        $utf8 = function_exists('iconv') ? @iconv($encoding, 'UTF-8', $raw) : false;
        if ($utf8 === false && function_exists('mb_convert_encoding') && in_array($encoding, ['CP932', 'GB18030', 'BIG5', 'CP949'], true)) {
            $utf8 = @mb_convert_encoding($raw, 'UTF-8', $encoding === 'BIG5' ? 'BIG-5' : ($encoding === 'CP949' ? 'UHC' : $encoding));
        }
        if (is_string($utf8) && $utf8 !== '' && preg_match('//u', $utf8)) {
            return $utf8;
        }
    }
    return (string) $zip->getNameIndex($i);   // libzip's own guess (CP437)
}

// ═════════════════════════════════════════════════════════════════════════════
// Thumbnails (320 px) and previews (1600 px) for images and videos
// ═════════════════════════════════════════════════════════════════════════════

function media_kind(string $name): string
{
    $mime = mime($name);
    if ($mime === 'image/svg+xml') {
        return '';
    }
    return strpos($mime, 'image/') === 0 ? 'image' : (strpos($mime, 'video/') === 0 ? 'video' : '');
}

function thumb_ext(): string
{
    return function_exists('imagewebp') ? 'webp' : 'jpg';
}

function thumb_file(array $segs, string $kind): string
{
    return data_root() . '/thumbs/' . implode('/', $segs) . '.' . $kind . ($kind === 'fail' ? '' : '.' . thumb_ext());
}

function thumb_ready(array $segs, int $mtime, string $kind = 't'): bool
{
    $file = thumb_file($segs, $kind);
    return is_file($file) && filemtime($file) >= $mtime;
}

function thumb_failed(array $segs, int $mtime): bool
{
    return thumb_ready($segs, $mtime, 'fail');
}

function can_thumb(string $name): bool
{
    if (!function_exists('imagecreatetruecolor')) {
        return false;
    }
    if (media_kind($name) === 'video') {
        return video_format($name) !== '' && ffmpeg() !== '';
    }
    $loaders = ['jpg' => 'jpeg', 'jpeg' => 'jpeg', 'jpe' => 'jpeg', 'jfif' => 'jpeg', 'png' => 'png', 'gif' => 'gif',
        'webp' => 'webp', 'bmp' => 'bmp', 'avif' => 'avif'];
    $loader = $loaders[ext($name)] ?? '';
    return $loader !== '' && function_exists('imagecreatefrom' . $loader);
}

function drop_thumbs(array $segs): void
{
    if (!$segs) {
        return;
    }
    foreach (['t', 'p', 'fail'] as $kind) {
        @unlink(thumb_file($segs, $kind));
    }
    $dir = data_root() . '/thumbs/' . implode('/', $segs);
    if (is_dir($dir) && !is_link($dir)) {
        remove($dir);
    }
}

function make_thumbs(string $full, array $segs): bool
{
    if (!can_thumb((string) end($segs))) {
        return false;
    }
    $name = (string) end($segs);
    $source = $full;
    $frame = null;
    if (media_kind($name) === 'video') {
        $source = $frame = temp_file() . '.jpg';
        $args = ['-v', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file', '-f', video_format($name)];
        $tail = ['-i', $full, '-frames:v', '1', '-vf', "scale='min(" . PREVIEW_SIZE . ",iw)':-2", '-f', 'mjpeg', $frame];
        if (!run(array_merge([ffmpeg()], $args, ['-ss', '1'], $tail)) || !@filesize($frame)) {
            run(array_merge([ffmpeg()], $args, $tail));   // shorter than a second
        }
    }
    $ok = thumbs_from($source, $segs, $frame !== null ? 'always' : (ext($name) === 'gif' ? 'never' : 'large'));
    if ($frame !== null) {
        @unlink($frame);
    }
    if (!$ok) {
        @mkdir(dirname(thumb_file($segs, 'fail')), 0777, true);
        @touch(thumb_file($segs, 'fail'));
    }
    return $ok;
}

/** Write the thumbnail and the preview ('always', 'never' or only for 'large' pictures) of an image file. */
function thumbs_from(string $image, array $segs, string $preview): bool
{
    $img = gd_load($image);
    if (!$img) {
        return false;
    }
    $ok = gd_save($img, thumb_file($segs, 't'), THUMB_SIZE);
    if ($ok && $preview !== 'never' && ($preview === 'always' || max(imagesx($img), imagesy($img)) > PREVIEW_SIZE)) {
        gd_save($img, thumb_file($segs, 'p'), PREVIEW_SIZE);
    }
    imagedestroy($img);
    return $ok;
}

function gd_load(string $file)
{
    $info = @getimagesize($file);
    $loaders = [IMAGETYPE_JPEG => 'jpeg', IMAGETYPE_PNG => 'png', IMAGETYPE_GIF => 'gif', IMAGETYPE_WEBP => 'webp', IMAGETYPE_BMP => 'bmp'];
    if (defined('IMAGETYPE_AVIF')) {
        $loaders[IMAGETYPE_AVIF] = 'avif';
    }
    $loader = $info ? 'imagecreatefrom' . ($loaders[$info[2]] ?? 'nothing') : '';
    if (!$info || !function_exists($loader) || $info[0] < 1 || $info[1] < 1 || $info[0] * $info[1] > MAX_PIXELS) {
        return null;
    }
    $target = $info[0] * $info[1] * 6 + 32 * 1048576 + memory_get_usage();   // decoded pixels plus working copies
    $limit = ini_bytes('memory_limit');
    if ($limit > 0 && $limit < $target) {
        @ini_set('memory_limit', (string) $target);
        if (ini_bytes('memory_limit') < $target) {
            return null;
        }
    }
    $img = @$loader($file);
    if (!$img) {
        return null;
    }
    if (!imageistruecolor($img)) {
        imagepalettetotruecolor($img);
    }
    $orientation = $info[2] === IMAGETYPE_JPEG && function_exists('exif_read_data') ? (int) (@exif_read_data($file)['Orientation'] ?? 1) : 1;
    if (in_array($orientation, [2, 4, 5, 7], true)) {
        imageflip($img, $orientation === 4 ? IMG_FLIP_VERTICAL : IMG_FLIP_HORIZONTAL);
    }
    $angle = [3 => 180, 5 => 90, 6 => -90, 7 => -90, 8 => 90][$orientation] ?? 0;
    if ($angle !== 0) {
        $img = imagerotate($img, $angle, 0) ?: $img;
    }
    return $img;
}

function gd_save($img, string $dest, int $max): bool
{
    $w = imagesx($img);
    $h = imagesy($img);
    $scale = min(1, $max / max($w, $h));
    $nw = max(1, (int) round($w * $scale));
    $nh = max(1, (int) round($h * $scale));
    $dst = imagecreatetruecolor($nw, $nh);
    $webp = thumb_ext() === 'webp';
    imagealphablending($dst, false);
    imagesavealpha($dst, true);
    imagefilledrectangle($dst, 0, 0, $nw, $nh, imagecolorallocatealpha($dst, 255, 255, 255, $webp ? 127 : 0));
    imagealphablending($dst, !$webp);
    imagecopyresampled($dst, $img, 0, 0, 0, 0, $nw, $nh, $w, $h);
    @mkdir(dirname($dest), 0777, true);
    $tmp = $dest . '.' . bin2hex(random_bytes(4)) . '.tmp';
    $ok = $webp ? @imagewebp($dst, $tmp, 80) : @imagejpeg($dst, $tmp, 84);
    imagedestroy($dst);
    if (!$ok || !@rename($tmp, $dest)) {
        @unlink($tmp);
        return false;
    }
    return true;
}

function send_thumb(array $segs, string $kind): void
{
    $full = existing($segs);
    $name = (string) end($segs);
    if (!is_file($full)) {
        fail(404, 'not_found', 'No such file');
    }
    $mtime = (int) filemtime($full);
    if (media_kind($name) !== '' && !thumb_ready($segs, $mtime) && !thumb_failed($segs, $mtime)) {
        make_thumbs($full, $segs);
        clearstatcache();
    }
    $cache = param('v') !== '' ? 'private, max-age=31536000, immutable' : 'private, no-cache';
    foreach ($kind === 'p' ? ['p'] : ['t'] as $k) {
        if (thumb_ready($segs, $mtime, $k)) {
            send_file(thumb_file($segs, $k), $name . '.' . thumb_ext(), false, $cache);
        }
    }
    if ($kind === 'p' && preg_match('#^image/(jpeg|png|gif|webp|avif|bmp|svg\+xml|x-icon)$#', mime($name))) {
        send_file($full, $name, false);   // small enough to be its own preview
    }
    if ($kind === 'p' && thumb_ready($segs, $mtime)) {
        send_file(thumb_file($segs, 't'), $name . '.' . thumb_ext(), false, $cache);
    }
    fail(404, 'no_thumbnail', 'No thumbnail is available for this file');
}

/** The app sends a frame it captured in the browser when the server cannot make one itself. */
function store_thumb(array $segs): void
{
    $full = existing($segs);
    if (!is_file($full) || media_kind((string) end($segs)) === '') {
        fail(400, 'invalid_path', 'Thumbnails can be set for images and videos only');
    }
    if (!function_exists('imagecreatetruecolor')) {
        fail(501, 'not_supported', 'The PHP gd extension is not installed on this server');
    }
    $tmp = temp_file();
    $out = fopen($tmp, 'wb') ?: fail(500, 'write_failed', 'The directory is not writable by PHP');
    receive($out, 12 * 1048576);
    fclose($out);
    $ok = thumbs_from($tmp, $segs, 'always');
    @unlink($tmp);
    if (!$ok) {
        fail(415, 'invalid_image', 'The thumbnail must be a JPEG, PNG or WebP image');
    }
    @unlink(thumb_file($segs, 'fail'));
    out(entry_of($segs), 201);
}

/** ffmpeg demuxer for a video file name. Forcing it keeps playlists and other tricks out. */
function video_format(string $name): string
{
    $formats = ['mp4' => 'mov', 'm4v' => 'mov', 'mov' => 'mov', '3gp' => 'mov', 'webm' => 'matroska', 'mkv' => 'matroska',
        'avi' => 'avi', 'ogv' => 'ogg', 'mpg' => 'mpeg', 'mpeg' => 'mpeg', 'm2ts' => 'mpegts', 'mts' => 'mpegts',
        'wmv' => 'asf', 'flv' => 'flv'];
    return $formats[ext($name)] ?? '';
}

function ffmpeg(): string
{
    static $bin = null;
    if ($bin !== null) {
        return $bin;
    }
    $cache = data_root() . '/ffmpeg';
    if (is_file($cache) && filemtime($cache) > time() - 86400) {
        return $bin = trim((string) file_get_contents($cache));
    }
    $bin = run(['ffmpeg', '-version']) ? 'ffmpeg' : '';
    if (is_dir(data_root())) {
        @file_put_contents($cache, $bin);
    }
    return $bin;
}

/** Run a program without a shell; give up after $timeout seconds. */
function run(array $command, int $timeout = 30): bool
{
    $disabled = array_map('trim', explode(',', (string) ini_get('disable_functions')));
    if (!function_exists('proc_open') || in_array('proc_open', $disabled, true)) {
        return false;
    }
    $null = DIRECTORY_SEPARATOR === '\\' ? 'NUL' : '/dev/null';
    $proc = @proc_open($command, [['file', $null, 'r'], ['file', $null, 'w'], ['file', $null, 'w']], $pipes);
    if (!is_resource($proc)) {
        return false;
    }
    $deadline = microtime(true) + $timeout;
    do {
        $status = proc_get_status($proc);
        if (!$status['running']) {
            proc_close($proc);
            return $status['exitcode'] === 0;
        }
        usleep(20000);
    } while (microtime(true) < $deadline);
    proc_terminate($proc, 9);
    proc_close($proc);
    return false;
}
