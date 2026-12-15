#!/usr/bin/env bash
# End-to-end tests for the proxy (index.php) using the PHP built-in server and curl.
#   bash tests/proxy.sh
#   SERVER=apache bash tests/proxy.sh     the same on Apache + mod_php (run as a non-root user, e.g. www-data)
set -u
cd "$(dirname "$0")/.."
SRC="$PWD/index.php"
WORK="$(mktemp -d)"
PORT="${PORT:-8791}"
PASS=0
FAIL=0
trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$WORK"' EXIT

ok() { PASS=$((PASS + 1)); }
bad() { FAIL=$((FAIL + 1)); echo "  ✗ $1"; }
# check "<label>" "<actual>" "<expected substring>"
check() { case "$2" in *"$3"*) ok ;; *) bad "$1 — expected [$3], got [${2:0:300}]" ;; esac; }
refute() { case "$2" in *"$3"*) bad "$1 — did not expect [$3] in [${2:0:300}]" ;; *) ok ;; esac; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
serve() { # dir port [AllowOverride]
  if [ "${SERVER:-php}" = apache ]; then
    local mods=/usr/lib/apache2/modules
    cat >"$WORK/apache-$2.conf" <<CONF
ServerRoot "$WORK"
ServerName localhost
PidFile "$WORK/apache-$2.pid"
Mutex file:$WORK default
Listen 127.0.0.1:$2
LoadModule mpm_prefork_module $mods/mod_mpm_prefork.so
LoadModule authz_core_module $mods/mod_authz_core.so
LoadModule dir_module $mods/mod_dir.so
LoadModule mime_module $mods/mod_mime.so
LoadModule rewrite_module $mods/mod_rewrite.so
LoadModule headers_module $mods/mod_headers.so
LoadModule php_module $(ls $mods/libphp*.so | head -1)
TypesConfig /etc/mime.types
ErrorLog "$WORK/server-$2.log"
DocumentRoot "$1"
DirectoryIndex index.php
<FilesMatch "\.php$">
  SetHandler application/x-httpd-php
</FilesMatch>
php_admin_value post_max_size 8M
php_admin_value upload_max_filesize 2M
php_value memory_limit 128M
<Directory "$1">
  AllowOverride ${3:-None}
  Require all granted
</Directory>
CONF
    apache2 -f "$WORK/apache-$2.conf" -DFOREGROUND >>"$WORK/server-$2.log" 2>&1 &
  else
    (cd "$1" && exec php -d post_max_size=8M -d upload_max_filesize=2M -d memory_limit=128M -S "127.0.0.1:$2" >"$WORK/server-$2.log" 2>&1) &
  fi
  for _ in $(seq 50); do curl -s -o /dev/null "http://127.0.0.1:$2/" && return; sleep 0.1; done
}

# ── Public proxy (no token), installed as index.php ──────────────────────────
PUB="$WORK/public"; mkdir -p "$PUB"; cp "$SRC" "$PUB/index.php"
echo '<?php echo "secret";' >"$PUB/config.php"
echo 'deny' >"$PUB/.htaccess"
serve "$PUB" "$PORT"
U="http://127.0.0.1:$PORT/index.php"

echo "info / cors"
R=$(curl -s "$U?action=info")
check "info name" "$R" '"name":"Fable Drive Proxy"'
check "info auth" "$R" '"auth":false'
check "info script" "$R" '"script":"index.php"'
H=$(curl -s -D - -o /dev/null -X OPTIONS -H 'Origin: https://x.example' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: authorization, content-range' "$U/a")
check "options 204" "$H" ' 204 '
check "acao" "$H" 'Access-Control-Allow-Origin: *'
check "expose" "$H" 'Access-Control-Expose-Headers: *'
check "methods" "$H" 'Access-Control-Allow-Methods: *'
check "credentials" "$H" 'Access-Control-Allow-Credentials: true'
check "max-age" "$H" 'Access-Control-Max-Age: 86400'
check "allow headers" "$H" 'Access-Control-Allow-Headers: authorization, content-range'

echo "upload / download"
printf 'hello world' >"$WORK/hello.txt"
R=$(curl -s -T "$WORK/hello.txt" "$U/docs/")
check "curl -T dir/" "$R" '"path":"/docs/hello.txt"'
check "PUT file" "$(code -T "$WORK/hello.txt" "$U/docs/sub/a.txt")" 201
check "PUT ?path" "$(code -T "$WORK/hello.txt" "$U?path=/docs/b.txt")" 201
check "POST raw" "$(code --data-binary @"$WORK/hello.txt" "$U/docs/c.txt")" 201
check "download" "$(curl -s "$U/docs/hello.txt")" 'hello world'
check "download ?path" "$(curl -s "$U?path=docs/b.txt")" 'hello world'
check "range" "$(curl -s -H 'Range: bytes=6-' "$U/docs/hello.txt")" 'world'
check "range 206" "$(code -H 'Range: bytes=0-4' "$U/docs/hello.txt")" 206
check "range suffix" "$(curl -s -H 'Range: bytes=-5' "$U/docs/hello.txt")" 'world'
check "range 416" "$(code -H 'Range: bytes=99-' "$U/docs/hello.txt")" 416
H=$(curl -s -I "$U/docs/hello.txt")
check "head length" "$H" 'Content-Length: 11'
check "head type" "$H" 'Content-Type: text/plain'
check "nosniff" "$H" 'X-Content-Type-Options: nosniff'
ETAG=$(printf '%s' "$H" | tr -d '\r' | sed -n 's/^ETag: //p')
check "304" "$(code -H "If-None-Match: $ETAG" "$U/docs/hello.txt")" 304
check "if-match ok" "$(code -T "$WORK/hello.txt" -H "If-Match: $ETAG" "$U/docs/hello.txt")" 201
check "if-match stale" "$(code -T "$WORK/hello.txt" -H 'If-Match: "0-0"' "$U/docs/hello.txt")" 412
check "attachment" "$(curl -s -I "$U/docs/hello.txt?action=download")" 'Content-Disposition: attachment'
check "create empty" "$(code -X POST "$U/docs/new.txt?action=upload&conflict=fail")" 201
check "create conflict" "$(code -X POST "$U/docs/new.txt?action=upload&conflict=fail")" 409
check "keep both" "$(curl -s -T "$WORK/hello.txt" "$U/docs/new.txt?conflict=rename")" '"name":"new (1).txt"'
printf '<script>alert(1)</script>' >"$WORK/x.html"
curl -s -o /dev/null -T "$WORK/x.html" "$U/docs/x.html"
H=$(curl -s -I "$U/docs/x.html")
check "html as text" "$H" 'Content-Type: text/plain'
check "html csp" "$H" 'Content-Security-Policy: sandbox'
check "unicode name" "$(curl -s -T "$WORK/hello.txt" "$U/%E6%97%A5%E6%9C%AC%E8%AA%9E%20%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB.txt")" '"name":"日本語 ファイル.txt"'
check "unicode get" "$(curl -s "$U/%E6%97%A5%E6%9C%AC%E8%AA%9E%20%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB.txt")" 'hello world'

echo "listing"
R=$(curl -s "$U/")
check "list docs" "$R" '"name":"docs","type":"dir"'
refute "hides php" "$R" 'config.php'
refute "hides self" "$R" 'index.php'
refute "hides htaccess" "$R" '.htaccess'
refute "hides data dir" "$R" '.fable-drive'
R=$(curl -s "$U/docs")
check "list file" "$R" '"name":"hello.txt","type":"file","size":11'
check "search" "$(curl -s "$U/?action=search&q=A.TXT")" '"dir":"/docs/sub"'
check "404" "$(code "$U/nope.txt")" 404
check "browser redirect" "$(curl -s -D - -o /dev/null -H 'Accept: text/html' "$U/docs/")" "Location: https://github30.github.io/fable-drive/?proxy=http%3A%2F%2F127.0.0.1%3A$PORT%2Findex.php#/docs/"
check "browser root redirect" "$(curl -s -D - -o /dev/null -H 'Sec-Fetch-Mode: navigate' -H 'Sec-Fetch-Dest: document' "http://127.0.0.1:$PORT/")" "?proxy=http%3A%2F%2F127.0.0.1%3A$PORT%2Findex.php#/"
check "browser file inline" "$(curl -s -H 'Accept: text/html' "$U/docs/hello.txt")" 'hello world'
check "fetch not redirected" "$(code -H 'Sec-Fetch-Mode: cors' -H 'Accept: text/html' "$U/docs/")" 200

echo "protected names"
for n in x.php x.PHP x.pHp5 x.phtml x.phar x.php.jpg x.shtml x.cgi x.pl x.asp x.aspx x.jsp x.exe x.EXE x.bat x.cmd x.dll x.msi \
  .htaccess .HTACCESS .htpasswd .user.ini php.ini web.config Web.Config .fable-drive 'x.php%20' 'x.php.' 'x.php%E2%80%8B' 'x.p%E2%80%8Bhp' \
  'x.php%00.jpg' 'x%0A.txt' 'a%5Cb.txt' 'x.php::$DATA' 'sub.php/a.txt' '.fable-drive/uploads/a.txt' '.Fable-Drive/x'; do
  C=$(code -T "$WORK/hello.txt" "$U/$n")
  case "$C" in 400 | 403 | 404) ok ;; *) bad "upload $n should be refused, got $C" ;; esac
  C=$(code -T "$WORK/hello.txt" "$U?path=/$n")
  case "$C" in 400 | 403 | 404) ok ;; *) bad "upload ?path=$n should be refused, got $C" ;; esac
done
check "php not readable" "$(code "$U/config.php")" 403
check "php not readable ?path" "$(code "$U?path=config.php")" 403
check "self not readable" "$(code "$U?path=index.php")" 403
check "htaccess not readable" "$(code "$U/.htaccess")" 403
check "php not deletable" "$(code -X DELETE "$U/config.php")" 403
check "rename to php" "$(code -X POST "$U/docs/b.txt?action=rename&to=b.php")" 403
check "rename to htaccess" "$(code -X POST "$U/docs/b.txt?action=rename&to=/.htaccess")" 403
check "domain-like name ok" "$(code -T "$WORK/hello.txt" "$U/backup-example.com.txt")" 201
check "dotfile ok" "$(code -T "$WORK/hello.txt" "$U/.gitignore")" 201
[ -f "$PUB/config.php" ] && [ "$(head -1 "$PUB/.htaccess")" = deny ] && ok || bad "protected files were modified"
[ -z "$(find "$PUB" -iname '*.php*' ! -name index.php ! -name config.php)" ] && ok || bad "a php file was created: $(find "$PUB" -iname '*.php*')"

echo "traversal"
echo S3CR3T-MARKER >"$WORK/outside.txt"
for p in '../outside.txt' '..%2Foutside.txt' 'docs/../../outside.txt' '%2e%2e/outside.txt' '..%5Coutside.txt' '....//outside.txt' '/../outside.txt' 'docs/..%00/outside.txt'; do
  for url in "$U/$p" "$U?path=$p" "$U?path=/$p"; do
    R=$(curl -s --path-as-is "$url")
    refute "read $url" "$R" 'S3CR3T-MARKER'
    curl -s -o /dev/null --path-as-is -T "$WORK/hello.txt" "$url"
    curl -s -o /dev/null --path-as-is -X DELETE "$url"
  done
  curl -s -o /dev/null --path-as-is -X POST "$U/docs/b.txt?action=rename&to=$p"
  curl -s -o /dev/null --path-as-is -X POST "$U/docs/b.txt?action=rename&to=/$p"
  curl -s -o /dev/null --path-as-is -X POST "$U/docs?action=move&to=/$p"
  curl -s -o /dev/null --path-as-is -X POST "$U/docs?action=zip&to=/$p.zip"
done
[ "$(cat "$WORK/outside.txt")" = S3CR3T-MARKER ] && ok || bad "file outside the root was changed"
[ "$(ls "$WORK" | grep -c -v -e public -e private -e outside.txt -e hello.txt -e x.html -e server -e '^apache-' -e '^big' -e '^part' -e '^t\.' -e evil -e '^z')" = 0 ] && ok || bad "something was written outside the root: $(ls "$WORK")"
ln -s "$WORK/outside.txt" "$PUB/link.txt"
ln -s "$WORK" "$PUB/linkdir"
refute "symlink hidden" "$(curl -s "$U/")" 'link'
check "symlink file 404" "$(code "$U/link.txt")" 404
check "symlink dir 404" "$(code "$U/linkdir/outside.txt")" 404
C=$(code -T "$WORK/hello.txt" "$U/link.txt"); case "$C" in 403 | 409) ok ;; *) bad "write through symlink: $C" ;; esac
C=$(code -T "$WORK/hello.txt" "$U/linkdir/new.txt"); case "$C" in 403 | 409) ok ;; *) bad "write into symlinked dir: $C" ;; esac
[ "$(cat "$WORK/outside.txt")" = S3CR3T-MARKER ] && [ ! -e "$WORK/new.txt" ] && ok || bad "symlink was followed"
rm "$PUB/link.txt" "$PUB/linkdir"

echo "folders / rename / move / delete"
check "mkdir" "$(curl -s -X POST "$U/pics/2026?action=mkdir")" '"type":"dir"'
check "mkdir exists" "$(code -X POST "$U/pics?action=mkdir")" 409
check "mkcol" "$(code -X MKCOL "$U/pics/raw")" 201
check "rename" "$(curl -s -X POST "$U/docs/b.txt?action=rename&to=renamed.txt")" '"path":"/docs/renamed.txt"'
check "rename exists" "$(code -X POST "$U/docs/c.txt?action=rename&to=renamed.txt")" 409
check "move abs" "$(curl -s -X POST "$U/docs/c.txt?action=rename&to=/pics/2026/c.txt")" '"path":"/pics/2026/c.txt"'
check "move into self" "$(code -X POST "$U/pics?action=rename&to=/pics/2026/pics")" 400
check "batch move" "$(curl -s -X POST -H 'Content-Type: application/json' -d '{"items":["renamed.txt","new.txt"]}' "$U/docs?action=move&to=/pics")" '"ok":true'
[ -f "$PUB/pics/renamed.txt" ] && [ -f "$PUB/pics/new.txt" ] && ok || bad "batch move did not move"
check "delete file" "$(code -X DELETE "$U/pics/new.txt")" 200
check "delete post" "$(code -X POST "$U/pics/renamed.txt?action=delete")" 200
check "delete missing" "$(code -X DELETE "$U/pics/new.txt")" 404
check "delete get refused" "$(code "$U/pics?action=delete")" 405
check "delete root refused" "$(code -X DELETE "$U/")" 400
check "batch delete" "$(curl -s -X POST -d 'items[]=2026' -d 'items[]=raw' "$U/pics?action=delete")" '"ok":true'
[ ! -e "$PUB/pics/2026" ] && [ -d "$PUB/pics" ] && ok || bad "batch delete"
mkdir -p "$PUB/keep" && echo x >"$PUB/keep/x.php" && echo y >"$PUB/keep/y.txt"
check "dir with php stays" "$(code -X DELETE "$U/keep")" 409
[ -f "$PUB/keep/x.php" ] && [ ! -e "$PUB/keep/y.txt" ] && ok || bad "protected file in deleted folder"

echo "zip"
check "zip" "$(curl -s -X POST "$U/docs?action=zip")" '"path":"/docs.zip"'
check "zip unique" "$(curl -s -X POST "$U/docs?action=zip")" '"path":"/docs (1).zip"'
check "zip items" "$(curl -s -X POST -H 'Content-Type: application/json' -d '{"items":["hello.txt","sub"]}' "$U/docs?action=zip&to=picked.zip")" '"path":"/docs/picked.zip"'
L=$(unzip -l "$PUB/docs/picked.zip")
check "zip content" "$L" 'sub/a.txt'
refute "zip skips php" "$(curl -s -X POST "$U/keep?action=zip" >/dev/null; unzip -l "$PUB/keep.zip")" 'x.php'
check "unzip" "$(curl -s -X POST "$U/docs.zip?action=unzip&to=/out")" '"extracted":'
[ -f "$PUB/out/docs/sub/a.txt" ] && ok || bad "unzip to=/out"
check "unzip single root" "$(curl -s -X POST "$U/docs%20(1).zip?action=unzip")" '"path":"/docs (1)"'
[ -f "$PUB/docs (1)/sub/a.txt" ] && ok || bad "unzip single-root flattening"
curl -s -o "$WORK/z.zip" "$U/docs?action=download"
check "folder download" "$(unzip -l "$WORK/z.zip")" 'docs/hello.txt'
curl -s -o "$WORK/z2.zip" "$U/docs?action=download&items[]=sub&items[]=hello.txt"
check "items download" "$(unzip -l "$WORK/z2.zip")" 'sub/a.txt'
# hostile archive: traversal, php, htaccess, symlink
python3 - "$WORK/evil.zip" <<'PY'
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1], 'w')
z.writestr('../../evil-up.txt', 'x'); z.writestr('/abs.txt', 'x'); z.writestr('ok/fine.txt', 'fine')
z.writestr('ok/shell.php', '<?php'); z.writestr('ok/.htaccess', 'x'); z.writestr('ok/a.php.jpg', 'x'); z.writestr('..\\win.txt', 'x')
link = zipfile.ZipInfo('ok/link'); link.create_system = 3; link.external_attr = 0o120777 << 16; z.writestr(link, '/etc/passwd')
z.writestr('日本語/ファイル.txt', 'jp')
z.close()
PY
curl -s -o /dev/null -T "$WORK/evil.zip" "$U/evil.zip"
R=$(curl -s -X POST "$U/evil.zip?action=unzip")
check "evil unzip skipped" "$R" '"skipped_count":'
[ -f "$PUB/evil/ok/fine.txt" ] && [ -f "$PUB/evil/日本語/ファイル.txt" ] && ok || bad "evil.zip good entries missing: $R"
[ -z "$(find "$WORK" -name 'evil-up.txt' -o -name 'win.txt' -o -name shell.php -o -name 'a.php.jpg' -o -name link | head -1)" ] && [ ! -e "$PUB/evil/ok/.htaccess" ] && ok || bad "evil.zip wrote a dangerous entry: $(find "$WORK" -newer "$WORK/evil.zip" | head -20)"
check "unzip not zip" "$(code -X POST "$U/docs/hello.txt?action=unzip")" 415
mkdir -p "$WORK/zmerge" "$PUB/merge" && printf 'from the archive' >"$WORK/zmerge/victim.txt" && printf 'new' >"$WORK/zmerge/other.txt"
(cd "$WORK/zmerge" && zip -q "$PUB/merge.zip" victim.txt other.txt)
printf 'original' >"$PUB/merge/victim.txt"
check "unzip into a folder" "$(curl -s -X POST "$U/merge.zip?action=unzip&to=/merge")" '"extracted":2'
[ "$(cat "$PUB/merge/victim.txt")" = original ] && [ "$(cat "$PUB/merge/victim (1).txt")" = 'from the archive' ] && ok || bad "unzip replaced an existing file"
check "unzip conflict=fail skips" "$(curl -s -X POST "$U/merge.zip?action=unzip&to=/merge&conflict=fail")" '"extracted":0,"skipped":["victim.txt","other.txt"]'
[ "$(cat "$PUB/merge/victim.txt")" = original ] && ok || bad "unzip conflict=fail replaced a file"
check "unzip conflict=replace" "$(curl -s -X POST "$U/merge.zip?action=unzip&to=/merge&conflict=replace")" '"extracted":2'
[ "$(cat "$PUB/merge/victim.txt")" = 'from the archive' ] && ok || bad "unzip conflict=replace kept the old file"

echo "resumable upload"
head -c 20000000 /dev/urandom >"$WORK/big.bin"
SUM=$(sha256sum <"$WORK/big.bin")
check "PUT beyond post_max_size" "$(code -T "$WORK/big.bin" "$U/big-put.bin")" 201
[ "$(sha256sum <"$PUB/big-put.bin")" = "$SUM" ] && ok || bad "big PUT corrupted"
# Depending on the PHP version a raw POST above post_max_size is either readable or refused: never truncated.
C=$(code --data-binary @"$WORK/big.bin" -H 'Content-Type: application/octet-stream' "$U/big-post.bin")
case "$C" in 413) ok ;; 201) [ "$(sha256sum <"$PUB/big-post.bin")" = "$SUM" ] && ok || bad "big POST corrupted" ;; *) bad "big POST: $C" ;; esac
(cd "$WORK" && split -b 6000000 big.bin part.)
check "offset 0" "$(curl -s "$U/big.bin?action=offset&size=20000000&id=t1")" '"offset":0'
check "chunk 1" "$(curl -s -X POST --data-binary @"$WORK/part.aa" -H 'Content-Type: application/octet-stream' -H 'Content-Range: bytes 0-5999999/20000000' "$U/big.bin?action=upload&id=t1")" '"offset":6000000'
check "wrong offset" "$(curl -s -X POST --data-binary @"$WORK/part.ac" -H 'Content-Type: application/octet-stream' -H 'Content-Range: bytes 12000000-17999999/20000000' "$U/big.bin?action=upload&id=t1")" '"offset":6000000'
check "offset query" "$(curl -s "$U/big.bin?action=offset&size=20000000&id=t1")" '"offset":6000000'
check "other id" "$(curl -s "$U/big.bin?action=offset&size=20000000&id=t2")" '"offset":0'
refute "not listed yet" "$(curl -s "$U/")" '"big.bin"'
curl -s -o /dev/null -X PUT --data-binary @"$WORK/part.ab" -H 'Content-Range: bytes 6000000-11999999/20000000' "$U/big.bin?id=t1"
curl -s -o /dev/null -X PUT --data-binary @"$WORK/part.ac" -H 'Content-Range: bytes 12000000-17999999/20000000' "$U/big.bin?id=t1"
check "last chunk" "$(curl -s -X PUT --data-binary @"$WORK/part.ad" -H 'Content-Range: bytes 18000000-19999999/20000000' "$U/big.bin?id=t1")" '"size":20000000'
[ "$(sha256sum <"$PUB/big.bin")" = "$SUM" ] && ok || bad "resumable upload corrupted"
check "bad range" "$(code -X PUT --data-binary 'abc' -H 'Content-Range: bytes 5-2/10' "$U/r.bin")" 400
check "chunk to php" "$(code -X PUT --data-binary 'abc' -H 'Content-Range: bytes 0-2/10' "$U/r.php")" 403

echo "form upload"
R=$(curl -s -F "file=@$WORK/hello.txt" -F "file2=@$WORK/x.html;filename=page.html" "$U/form/")
check "multipart" "$R" '"path":"/form/hello.txt"'
check "multipart 2" "$R" '"path":"/form/page.html"'
check "multipart php" "$(code -F "file=@$WORK/hello.txt;filename=evil.php" "$U/form/")" 403
C=$(code -F "file=@$WORK/hello.txt;filename=../../evil.txt" "$U/form/"); case "$C" in 400 | 201) ok ;; *) bad "multipart traversal: $C" ;; esac
[ ! -e "$WORK/evil.txt" ] && [ ! -e "$PUB/evil.txt" ] && ok || bad "multipart traversal escaped the folder"

echo "thumbnails"
if command -v convert >/dev/null; then
  convert -size 2400x1600 gradient:blue-red "$WORK/t.jpg"
  convert -size 300x200 xc:green "$WORK/t.png"
  R=$(curl -s -T "$WORK/t.jpg" "$U/pics/t.jpg")
  check "image thumb flag" "$R" '"thumb":true'
  [ -f "$PUB/.fable-drive/public/thumbs/pics/t.jpg.t.webp" ] && [ -f "$PUB/.fable-drive/public/thumbs/pics/t.jpg.p.webp" ] && ok || bad "thumb/preview files not created on upload"
  check "thumb type" "$(curl -s -I "$U/pics/t.jpg?action=thumb")" 'Content-Type: image/webp'
  check "thumb size" "$(curl -s "$U/pics/t.jpg?action=thumb" | identify -format '%w' - 2>/dev/null)" 320
  check "preview size" "$(curl -s "$U/pics/t.jpg?action=preview" | identify -format '%w' - 2>/dev/null)" 1600
  curl -s -o /dev/null -T "$WORK/t.png" "$U/pics/small.png"
  check "small preview is original" "$(curl -s -I "$U/pics/small.png?action=preview")" 'Content-Type: image/png'
  curl -s -o /dev/null -X POST "$U/pics/t.jpg?action=rename&to=moved.jpg"
  [ -f "$PUB/.fable-drive/public/thumbs/pics/moved.jpg.t.webp" ] && [ ! -e "$PUB/.fable-drive/public/thumbs/pics/t.jpg.t.webp" ] && ok || bad "thumbs did not follow rename"
  curl -s -o /dev/null -X DELETE "$U/pics/moved.jpg"
  [ ! -e "$PUB/.fable-drive/public/thumbs/pics/moved.jpg.t.webp" ] && ok || bad "thumbs not removed on delete"
  cp "$WORK/t.png" "$PUB/pics/lazy.png"
  check "lazy thumb" "$(curl -s -I "$U/pics/lazy.png?action=thumb")" 'Content-Type: image/webp'
  php -d memory_limit=-1 -r '$i = imagecreatetruecolor(8000, 6000); imagefill($i, 0, 0, 0x336699); imagejpeg($i, $argv[1], 60);' "$WORK/t48.jpg"
  check "48 MP photo gets a thumbnail (memory_limit 128M)" "$(curl -s -T "$WORK/t48.jpg" "$U/pics/t48.jpg")" '"thumb":true'
  php -d memory_limit=-1 -r '$i = imagecreate(9000, 9000); imagecolorallocate($i, 1, 2, 3); imagepng($i, $argv[1]);' "$WORK/t81.png"
  check "81 MP image is not decoded" "$(curl -s -T "$WORK/t81.png" "$U/pics/t81.png")" '"thumb":false'
  curl -s -o /dev/null -X DELETE "$U/pics/t48.jpg"; curl -s -o /dev/null -X DELETE "$U/pics/t81.png"
  printf 'not an image' >"$WORK/fake.jpg"
  check "fake image" "$(curl -s -T "$WORK/fake.jpg" "$U/pics/fake.jpg")" '"type":"file"'
  check "fake image thumb 404" "$(code "$U/pics/fake.jpg?action=thumb")" 404
  check "fake image flag off" "$(curl -s "$U/pics")" '"name":"fake.jpg","type":"file","size":12,"mtime":'
  if command -v ffmpeg >/dev/null; then
    ffmpeg -v error -f lavfi -i testsrc=duration=2:size=640x360:rate=10 -pix_fmt yuv420p "$WORK/t.mp4"
    check "video thumb flag" "$(curl -s -T "$WORK/t.mp4" "$U/pics/t.mp4")" '"thumb":true'
    check "video thumb" "$(curl -s -I "$U/pics/t.mp4?action=thumb")" 'Content-Type: image/webp'
    check "video poster" "$(curl -s "$U/pics/t.mp4?action=preview" | identify -format '%w' - 2>/dev/null)" 640
    check "video range" "$(code -H 'Range: bytes=0-99' "$U/pics/t.mp4")" 206
    printf '#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:1.0,\nfile:///etc/passwd\n#EXT-X-ENDLIST\n' >"$WORK/evil.mp4"
    check "playlist as video" "$(curl -s -T "$WORK/evil.mp4" "$U/pics/evil.mp4")" '"thumb":false'
  fi
  check "client thumb" "$(curl -s -X POST --data-binary @"$WORK/t.png" -H 'Content-Type: image/png' "$U/pics/evil.mp4?action=thumb")" '"thumb":true'
  check "client thumb junk" "$(code -X POST --data-binary 'junk' "$U/pics/evil.mp4?action=thumb")" 415
fi

# ── Private proxy (token), installed under another name ──────────────────────
echo "token / signed links / other script name"
PRIV="$WORK/private/my drive"; mkdir -p "$PRIV"
sed "s/^const TOKEN = '';/const TOKEN = 's3cret-Token';/" "$SRC" >"$PRIV/app.php"
serve "$WORK/private" "$((PORT + 1))"
P="http://127.0.0.1:$((PORT + 1))/my%20drive/app.php"
A='Authorization: Bearer s3cret-Token'
check "401" "$(code "$P/")" 401
check "401 info" "$(code "$P?action=info")" 401
check "401 wrong" "$(code -H 'Authorization: Bearer nope' "$P/")" 401
check "401 upload" "$(code -T "$WORK/hello.txt" "$P/a.txt")" 401
check "401 header" "$(curl -s -D - -o /dev/null "$P/")" 'WWW-Authenticate: Bearer'
check "bearer ok" "$(curl -s -H "$A" "$P?action=info")" '"auth":true'
check "script name" "$(curl -s -H "$A" "$P?action=info")" '"script":"app.php"'
check "x-authorization" "$(code -H "X-$A" "$P/")" 200
check "upload" "$(curl -s -H "$A" -T "$WORK/hello.txt" "$P/dir/a.txt")" '"path":"/dir/a.txt"'
[ -f "$PRIV/dir/a.txt" ] && ok || bad "app.php stored the file elsewhere"
if command -v convert >/dev/null; then
  curl -s -o /dev/null -H "$A" -T "$WORK/t.png" "$P/dir/secret.png"
  [ "$(ls "$PRIV/.fable-drive" | grep -c -E '^[0-9a-f]{24}$')" = 1 ] && [ ! -e "$PRIV/.fable-drive/thumbs" ] && [ ! -e "$PRIV/.fable-drive/public" ] && ok || bad "data folder of a protected drive has a guessable name: $(ls -a "$PRIV/.fable-drive")"
  check "thumbnail of a protected file" "$(curl -s -I -H "$A" "$P/dir/secret.png?action=thumb")" 'Content-Type: image/webp'
  check "guessing the thumbnail address" "$(code "http://127.0.0.1:$((PORT + 1))/my%20drive/.fable-drive/thumbs/dir/secret.png.t.webp")" 404
  curl -s -o /dev/null -H "$A" -X DELETE "$P/dir/secret.png"
fi
refute "hides app.php" "$(curl -s -H "$A" "$P/")" 'app.php'
check "path-info parsed" "$(curl -s -H "$A" "$P/a%20b/?action=info")" '"path":"/a b"'
check "browser → app (unauthorized)" "$(curl -s -D - -o /dev/null -H 'Accept: text/html' "$P/dir/a.txt")" "?proxy=http%3A%2F%2F127.0.0.1%3A$((PORT + 1))%2Fmy%2520drive%2Fapp.php#/dir/a.txt"
sign() { php -r '$e = time() + (int) $argv[3]; echo "expires=$e&signature=" . hash_hmac("sha256", implode("\n", array_merge([$argv[1], $argv[2], $e], array_slice($argv, 4))), "s3cret-Token");' -- "$@"; }
check "signed get" "$(curl -s "$P/dir/a.txt?$(sign /dir/a.txt '' 60)")" 'hello world'
check "signed ?path" "$(curl -s "$P?path=/dir/a.txt&$(sign /dir/a.txt '' 60)")" 'hello world'
check "signed download" "$(code "$P/dir/a.txt?action=download&$(sign /dir/a.txt download 60)")" 200
check "signed expired" "$(code "$P/dir/a.txt?$(sign /dir/a.txt '' -5)")" 401
check "signed other path" "$(code "$P/dir/b.txt?$(sign /dir/a.txt '' 60)")" 401
check "signed other action" "$(code "$P/dir/a.txt?action=download&$(sign /dir/a.txt '' 60)")" 401
check "signed no write" "$(code -X DELETE "$P/dir/a.txt?$(sign /dir/a.txt '' 60)")" 401
check "signed no write 2" "$(code -X POST "$P/dir/a.txt?action=delete&$(sign /dir/a.txt delete 60)")" 401
check "signed no listing" "$(code "$P/dir?$(sign /dir '' 60)")" 403
check "signed no info" "$(code "$P/dir?action=info&$(sign /dir info 60)")" 401
check "signed zip" "$(code "$P/dir?action=download&$(sign /dir download 60)")" 200
check "signed items" "$(code "$P/dir?action=download&items[]=a.txt&$(sign /dir download 60 a.txt)")" 200
check "signed items tampered" "$(code "$P/?action=download&items[]=dir&$(sign / download 60 a.txt)")" 401
check "signed php" "$(code "$P/app.php?$(sign /app.php '' 60)")" 403

# ── CORS rules for the files' own addresses ──
echo "cors .htaccess"
CORS="$WORK/cors"; mkdir -p "$CORS"; sed "s/^const TOKEN = '';/const TOKEN = 's3cret-Token';/" "$SRC" >"$CORS/index.php"
serve "$CORS" "$((PORT + 3))" All
C="http://127.0.0.1:$((PORT + 3))"
check "info" "$(curl -s -H "$A" "$C/index.php?action=info")" '"auth":true'
check ".htaccess is created" "$(cat "$CORS/.htaccess")" 'Header set Access-Control-Allow-Origin *'
check "the rules leave PHP scripts alone" "$(cat "$CORS/.htaccess")" '<FilesMatch "^(?!.*\.(?i:php)$)">'
curl -s -o /dev/null -H "$A" "$C/index.php?action=info"
[ "$(grep -c 'Allow-Origin' "$CORS/.htaccess")" = 1 ] && ok || bad ".htaccess rules were added twice"
# The block of an earlier version doubled the headers where PHP runs as FastCGI: it is replaced, the rest is kept.
printf '# mine\nOptions -Indexes\n# BEGIN Fable Drive CORS\n<IfModule mod_headers.c>\nHeader setifempty Access-Control-Allow-Origin *\n</IfModule>\n# END Fable Drive CORS\n# after\n' >"$CORS/.htaccess"
curl -s -o /dev/null -H "$A" "$C/index.php?action=info"
check "an old block is replaced" "$(cat "$CORS/.htaccess")" 'Header set Access-Control-Allow-Origin *'
[ "$(grep -c -e 'setifempty' "$CORS/.htaccess")" = 0 ] && [ "$(grep -c -e '^# mine$' -e '^Options -Indexes$' -e '^# after$' "$CORS/.htaccess")" = 3 ] && [ "$(grep -c 'Allow-Origin' "$CORS/.htaccess")" = 1 ] && ok || bad "old block not replaced cleanly: $(cat "$CORS/.htaccess")"
check "appended to an existing file" "$(curl -s -o /dev/null "$U?action=info"; cat "$PUB/.htaccess")" 'END Fable Drive CORS'
curl -s -o /dev/null -H "$A" -T "$WORK/hello.txt" "$C/index.php/a.txt"
if [ "${SERVER:-php}" = apache ]; then
  H=$(curl -s -D - -o /dev/null -H 'Origin: https://app.example' "$C/a.txt")
  check "direct file has CORS" "$H" 'Access-Control-Allow-Origin: *'
  check "direct file range" "$(code -H 'Range: bytes=0-3' "$C/a.txt")" 206
  P2=$(curl -s -D - -o /dev/null -X OPTIONS -H 'Origin: https://app.example' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: authorization, content-range' "$C/index.php/a.txt")
  check "the proxy keeps its own preflight answer" "$P2" 'Access-Control-Allow-Headers: authorization, content-range'
  [ "$(printf '%s' "$P2" | grep -ci 'Access-Control-Allow-Origin')" = 1 ] && ok || bad "duplicate CORS headers: $P2"
fi

# ── Apache only: the folder itself is served too, unless the .htaccess from the README switches that off ──
if [ "${SERVER:-php}" = apache ]; then
  echo "apache: direct access"
  check "direct access works without the token (documented)" "$(curl -s "http://127.0.0.1:$((PORT + 1))/my%20drive/dir/a.txt")" 'hello world'
  GUARD="$WORK/guard"; mkdir -p "$GUARD"
  sed "s/^const TOKEN = '';/const TOKEN = 's3cret-Token';/" "$SRC" >"$GUARD/index.php"
  printf '%s\n' 'RewriteEngine On' 'RewriteRule ^(?!index\.php(/|$)). - [F]' >"$GUARD/.htaccess"
  serve "$GUARD" "$((PORT + 2))" All
  G="http://127.0.0.1:$((PORT + 2))/index.php"
  check "guarded upload" "$(curl -s -H "$A" -T "$WORK/hello.txt" "$G/dir/a.txt")" '"path":"/dir/a.txt"'
  check "guarded read through the proxy" "$(curl -s -H "$A" "$G/dir/a.txt")" 'hello world'
  check "guarded: no token, no file" "$(code "$G/dir/a.txt")" 401
  check "guarded: direct access is refused" "$(code "http://127.0.0.1:$((PORT + 2))/dir/a.txt")" 403
  check "guarded: direct access to a folder is refused" "$(code "http://127.0.0.1:$((PORT + 2))/dir/")" 403
  check "guarded: look-alike names are refused" "$(code "http://127.0.0.1:$((PORT + 2))/index.phpx")" 403
  check "guarded: ?path= works" "$(curl -s -H "$A" "http://127.0.0.1:$((PORT + 2))/?path=/dir/a.txt")" 'hello world'
  check "guarded: folder address still reaches the proxy" "$(code -H "$A" "http://127.0.0.1:$((PORT + 2))/?action=info")" 200
  refute "guarded: .htaccess is not listed" "$(curl -s -H "$A" "$G/")" 'htaccess'
  check "guarded: .htaccess cannot be replaced" "$(code -H "$A" -T "$WORK/hello.txt" "$G/.htaccess")" 403
  check "guarded: .htaccess cannot be deleted" "$(code -H "$A" -X DELETE "$G/.htaccess")" 403
  [ -f "$GUARD/.htaccess" ] && ok || bad ".htaccess disappeared"
fi

echo
echo "passed: $PASS  failed: $FAIL"
[ "$FAIL" = 0 ]
