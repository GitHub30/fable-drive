# Fable Drive

A Google Drive-style file manager for **your own server**.
Upload one PHP file, then upload, preview, edit and share files from any browser.

**App:** https://github30.github.io/fable-drive/ · [日本語の説明](README.ja.md)

Fable Drive has two parts:

| Part | What it is | Where it runs |
| --- | --- | --- |
| **App** | A static, installable web app (PWA) | GitHub Pages — nothing to install |
| **Proxy** | A single file, [`index.php`](index.php) | Your web server (PHP 7.4+), next to your files |

The app talks to the proxy straight from your browser. Files and tokens never pass through a third-party server.

## Quick start

1. Get the proxy onto your server, in a new, empty folder:
   ```sh
   wget https://github30.github.io/fable-drive/index.php
   ```
2. Open its URL in a browser, for example `https://example.com/drive/index.php`.
   It redirects to the app and connects itself. Done.

To protect the drive, set a token near the top of `index.php` before uploading it:

```php
const TOKEN = 'a-long-random-string';   // '' = no authentication
```

The file may be renamed (`app.php`, `files.php`, …). There is no database, no configuration file and no environment variable.

## Features

- Upload files and whole folders by button or drag and drop; large files are sent in resumable pieces, so
  `upload_max_filesize` and `post_max_size` do not limit them
- Download, rename, move, delete, new file, new folder, compress to `.zip`, extract `.zip`, search
- Thumbnails and previews for images and videos, made on upload (GD; ffmpeg for videos)
- Images, PDFs, music and video open inside the app; text files open in an editor with syntax highlighting by extension
- Copy the URL of any file or folder. File links, downloads and playback use the file's own address
  (`https://example.com/drive/photo.jpg`), served by the web server without PHP — fast, and seekable (Range requests)
- Several proxies, saved in the browser, switchable at any time
- Installable full-screen PWA, light and dark themes, works offline (the app itself and the folders you have opened)
- Japanese, English, Chinese, Korean and Vietnamese, chosen from the browser's language
- Phone, tablet and desktop layouts

## Using the proxy with curl

The path of a file or folder follows the script name. On servers without `PATH_INFO`, use `?path=/photos/cat.jpg` instead.

```sh
URL=https://example.com/drive/index.php

curl "$URL/"                                        # list a folder (JSON)
curl -T photo.jpg "$URL/photos/"                    # upload into a folder (created if missing)
curl -T photo.jpg "$URL/photos/renamed.jpg"         # upload under another name
curl -O "$URL/photos/photo.jpg"                     # download
curl -o photos.zip "$URL/photos?action=download"    # download a folder as .zip
curl -X DELETE "$URL/photos/photo.jpg"              # delete
curl -X POST "$URL/docs?action=mkdir"               # create a folder
curl -X POST "$URL/a.txt?action=rename&to=b.txt"    # rename
curl -X POST "$URL/a.txt?action=move&to=/docs"      # move into a folder
curl -X POST "$URL/docs?action=zip"                 # compress -> docs.zip
curl -X POST "$URL/docs.zip?action=unzip"           # extract
curl "$URL/?action=search&q=report"                 # search by name
curl -o t.webp "$URL/photos/photo.jpg?action=thumb" # thumbnail (also: action=preview)
curl "$URL?action=info"                             # version, limits, free space

curl -H "Authorization: Bearer $TOKEN" "$URL/"      # with a token
```

| Detail | Behaviour |
| --- | --- |
| Errors | JSON `{"error":{"code":"not_found","message":"…"}}` with a matching HTTP status |
| Name conflicts | `?conflict=replace` (default), `rename` (keep both) or `fail` |
| Safe overwrite | Send `If-Match: "<etag>"`; a changed file answers `412` |
| Ranges | `Range` requests are supported, so audio and video can seek |
| Several items | `delete`, `move` and `zip` accept `items[]=name` for entries of the addressed folder |
| Extracting | `?action=unzip` makes a new folder; `&to=/folder` extracts into one and keeps files that are already there (`&conflict=replace` or `fail` to change that) |
| Zip encodings | `?action=unzip&encoding=CP932` for archives made by older Windows versions |

### Resumable upload

Send the file in pieces with `Content-Range`. The proxy answers `202 {"offset":…,"total":…}` until the last piece and
then `201` with the file's entry. `?action=offset&size=<total>` tells where to resume.

```sh
curl -X PUT -H "Content-Range: bytes 0-4194303/10485760"       --data-binary @part1 "$URL/big.iso"
curl -X PUT -H "Content-Range: bytes 4194304-8388607/10485760" --data-binary @part2 "$URL/big.iso"
curl "$URL/big.iso?action=offset&size=10485760"                # {"offset":8388608}
```

### Signed links

With a token set, a link can carry a signature instead of the token (read-only, `GET`/`HEAD`):

```
signature = HMAC-SHA256(token, "<path>\n<action>\n<expires>")       # hex
https://example.com/drive/index.php/photos/cat.jpg?expires=1767225600&signature=…
```

The app uses them for thumbnails and folder downloads of a protected drive.

## Security

What the proxy does:

- Rejects path traversal (`..`, encoded forms, backslashes, NUL) and never follows symbolic links out of its folder
- Refuses names that a web server could execute or obey — `.php`, `.phtml`, `.phar`, `.cgi`, `.exe`, `.htaccess`,
  `.user.ini`, `web.config`, … — for upload, rename, new file and extraction alike, including tricks such as `x.php.jpg`
- Serves files with `X-Content-Type-Options: nosniff` and a sandboxing `Content-Security-Policy`, so an uploaded HTML
  or SVG file opened through the proxy (`index.php/…`) cannot run scripts. This does not cover a file's own address:
  opened there, HTML and SVG run their scripts on the web server's origin (see below)
- Compares tokens in constant time and never puts them in URLs

What you should know:

- **Without a token the drive is public**: CORS is open to every origin by design. That also holds on a private
  network — any web page you open can reach a token-less proxy on your LAN or on `localhost`. Set a token.
- **The token protects the proxy, not the files' own addresses.** Links copied in the app are direct addresses of
  the files on your web server, and anyone who has such a link can open it — that is what makes them fast and
  seekable. The token guards listing, uploading, changing and deleting.
- **An uploaded HTML or SVG file opened at its own address runs as a page of that site.** Names like `.php` are
  refused, HTML is not. Mind this on a drive without a token, or on a domain shared with other services.
- On Apache and LiteSpeed the proxy adds CORS headers for those direct addresses to `.htaccess` (created or
  appended once, inside `<IfModule mod_headers.c>`, for everything except PHP scripts, which send their own). If you
  add CORS headers in the server configuration yourself, leave `.php` out as well: the same header sent twice is
  rejected by browsers. On nginx add the same `Access-Control-Allow-*` headers yourself;
  without them playback and links still work, and downloads open in a new tab.
- Proxy addresses and tokens are kept in the browser's storage for the app's origin. `github30.github.io` is shared by
  all project pages of that account; if that matters to you, host the app on an origin of your own (see Deployment).
- Use HTTPS. The app is served over HTTPS, and browsers block requests from it to plain `http://` servers
  (except `localhost`).
- A link of the form `…/fable-drive/?proxy=<url>` adds that proxy to the app. The app asks before adding a second one;
  only accept proxies you know.

## Development

```sh
npm ci
npm run build        # -> dist/
npm run serve        # http://localhost:8080/fable-drive/
npm test             # unit tests + proxy tests (PHP and curl)
npm run test:e2e     # browser tests (needs Playwright with Chromium, PHP; ffmpeg optional)
npm run lighthouse   # Lighthouse, mobile and desktop; fails below 100
```

| Path | Contents |
| --- | --- |
| `index.php` | The proxy |
| `src/` | The app: Preact components, `lib/` (API client, uploads, state), `locales/` (five languages) |
| `scripts/build.mjs` | Bundles with esbuild, pre-renders one page per language, writes the service worker, manifest, sitemap, `robots.txt`, `llms.txt` |
| `tests/` | `proxy.sh` (curl), `unit.test.mjs`, `e2e.mjs` (Playwright) |

### Deployment

`.github/workflows/deploy.yml` builds and publishes `dist/` to GitHub Pages
(Settings → Pages → Source: **GitHub Actions**).

To host the app elsewhere, build with your address and upload `dist/`:

```sh
SITE_URL=https://drive.example.com/ npm run build
```

`dist/index.php` is the downloadable proxy. On a host that runs PHP it would be a live, token-less proxy for the app's
own folder, so on such a host serve it as a plain download or remove it.

## License

[MIT](LICENSE)
