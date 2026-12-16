# Fable Drive

**自分のサーバー**で使える、Google Drive のようなファイルマネージャーです。
PHP ファイルを 1 つ置くだけで、ブラウザからアップロード・プレビュー・編集・共有ができます。

**アプリ:** https://github30.github.io/fable-drive/ja/ · [English](README.md)

| 構成 | 内容 | 動く場所 |
| --- | --- | --- |
| **アプリ** | インストール可能な静的 Web アプリ（PWA） | GitHub Pages（導入作業なし） |
| **プロキシ** | [`index.php`](index.php) 1 ファイル | あなたの Web サーバー（PHP 7.4 以上） |

アプリはブラウザから直接プロキシと通信します。ファイルもトークンも第三者のサーバーを経由しません。

## はじめかた

1. サーバーの新しい空のフォルダーにプロキシを置きます。
   ```sh
   wget https://github30.github.io/fable-drive/index.php
   ```
2. その URL（例: `https://example.com/drive/index.php`）をブラウザで開きます。
   アプリへリダイレクトされ、プロキシが自動的に設定されます。

認証を付ける場合は、アップロード前に `index.php` 冒頭のトークンを設定します。

```php
const TOKEN = '長いランダムな文字列';   // '' = 認証なし
```

ファイル名は `app.php` などに変えても動きます。データベース・設定ファイル・環境変数は不要です。

## 機能

- ファイル / フォルダーのアップロード（ボタン・ドラッグ＆ドロップ）。大きなファイルは分割して再開可能に送るため、
  `upload_max_filesize` や `post_max_size` の制限を受けません
- ダウンロード、名前変更、移動、削除、ファイル作成、フォルダー作成、ZIP 圧縮、ZIP 解凍、検索
- 画像・動画のサムネイル / プレビュー画像をアップロード時に生成（GD、動画は ffmpeg）
- 画像・PDF・音楽・動画をアプリ内で表示 / 再生。テキストは拡張子に応じたシンタックスハイライト付きエディターで編集
- ファイルやフォルダーの URL をコピー。ファイルのリンク・ダウンロード・再生は PHP を経由しないファイル自身のアドレス
  （`https://example.com/drive/photo.jpg`）を使うため、高速で Range リクエスト（シーク）にも対応
- プロキシはブラウザに保存され、複数登録して切り替え可能
- フルスクリーン PWA、ライト / ダークモード、オフライン対応（アプリ本体と、開いたことのあるフォルダー一覧）
- 日本語・英語・中国語・韓国語・ベトナム語（既定はブラウザの言語）
- スマートフォン・タブレット・PC に対応したレイアウト

## curl で使う

パスはスクリプト名の後ろに続けます。`PATH_INFO` が使えないサーバーでは `?path=/photos/cat.jpg` を使います。

```sh
URL=https://example.com/drive/index.php

curl "$URL/"                                        # 一覧（JSON）
curl -T photo.jpg "$URL/photos/"                    # アップロード（フォルダーは自動作成）
curl -O "$URL/photos/photo.jpg"                     # ダウンロード
curl -o photos.zip "$URL/photos?action=download"    # フォルダーを ZIP でダウンロード
curl -X DELETE "$URL/photos/photo.jpg"              # 削除
curl -X POST "$URL/docs?action=mkdir"               # フォルダー作成
curl -X POST "$URL/a.txt?action=rename&to=b.txt"    # 名前変更
curl -X POST "$URL/a.txt?action=move&to=/docs"      # 移動
curl -X POST "$URL/docs?action=zip"                 # 圧縮 -> docs.zip
curl -X POST "$URL/docs.zip?action=unzip"           # 解凍
curl "$URL/?action=search&q=report"                 # 名前で検索
curl -o t.webp "$URL/photos/photo.jpg?action=thumb" # サムネイル（action=preview もあり）
curl "$URL?action=info"                             # バージョン・上限・空き容量

curl -H "Authorization: Bearer $TOKEN" "$URL/"      # トークンあり
```

- エラーは JSON（`{"error":{"code":"not_found","message":"…"}}`）と対応する HTTP ステータスで返ります。
- 同名がある場合は `?conflict=replace`（既定）/ `rename`（両方残す）/ `fail` を選べます。
- `If-Match: "<etag>"` を付けると、変更されていた場合に `412` を返します。
- `Range` リクエストに対応しているので、音楽や動画をシークできます。
- `?action=unzip&to=/folder` で既存フォルダーへ解凍する場合、既にあるファイルは残します（`&conflict=replace` / `fail` で変更可）。
- 古い Windows で作った ZIP は `?action=unzip&encoding=CP932` で文字化けせずに解凍できます。

### 再開可能アップロード

`Content-Range` を付けて分割送信します。最後の 1 片までは `202 {"offset":…,"total":…}`、完了時に `201` を返します。
再開位置は `?action=offset&size=<全体サイズ>` で取得できます。

```sh
curl -X PUT -H "Content-Range: bytes 0-4194303/10485760"       --data-binary @part1 "$URL/big.iso"
curl -X PUT -H "Content-Range: bytes 4194304-8388607/10485760" --data-binary @part2 "$URL/big.iso"
curl "$URL/big.iso?action=offset&size=10485760"                # {"offset":8388608}
```

### 署名リンク

トークン設定時は、トークンの代わりに署名を付けた読み取り専用リンク（`GET` / `HEAD`）が使えます。

```
signature = HMAC-SHA256(token, "<path>\n<action>\n<expires>")       # 16進
https://example.com/drive/index.php/photos/cat.jpg?expires=1767225600&signature=…
```

## セキュリティ

プロキシが行うこと:

- ディレクトリトラバーサル（`..`、エンコードされた形、バックスラッシュ、NUL）を拒否し、シンボリックリンクで外へ出ません
- サーバーが実行・解釈しうる名前（`.php` `.phtml` `.phar` `.cgi` `.exe` `.htaccess` `.user.ini` `web.config` など、
  `x.php.jpg` のような形も含む）を、アップロード・名前変更・新規作成・解凍のいずれでも拒否します
- ファイルは `X-Content-Type-Options: nosniff` とサンドボックス用の `Content-Security-Policy` を付けて返すため、
  プロキシ経由（`index.php/…`）で開いた HTML や SVG はスクリプトを実行しません。ファイルの直接アドレスにはこれが
  効かないため、そちらで開いた HTML / SVG は Web サーバーのオリジンでスクリプトを実行します（下記参照）
- トークンは定数時間で比較し、URL には載せません

知っておくべきこと:

- **トークンなしのドライブは公開状態です。** CORS は仕様どおり全オリジンに開いています。プライベートネットワーク内でも同じで、
  あなたが開いた任意の Web ページから、LAN 内や `localhost` のトークンなしプロキシに到達できます。トークンを設定してください。
- **トークンが守るのはプロキシであり、ファイル自身のアドレスではありません。** アプリでコピーしたリンクは Web サーバー上の
  ファイルの直接アドレスで、リンクを知っている人は開けます。トークンは一覧・アップロード・変更・削除を保護します。
- **アップロードされた HTML / SVG は、直接アドレスで開くとそのサイトのページとして動きます。** `.php` などは拒否しますが
  HTML は通します。トークンなしのドライブや、他のサービスと同じドメインに置く場合は注意してください。
- Apache / LiteSpeed では、直接アドレス用の CORS ヘッダーをプロキシが `.htaccess` に自動で作成または追記します
  （1 回だけ、`<IfModule mod_headers.c>` 内、PHP スクリプトは対象外）。サーバー設定で CORS ヘッダーを自分で追加する場合も
  `.php` は除外してください（同じヘッダーが 2 重になるとブラウザが拒否します）。nginx では同じ `Access-Control-Allow-*` ヘッダーを手動で設定してください
  （未設定でも再生とリンクは動作し、ダウンロードは新しいタブで開きます）。
- プロキシの URL とトークンは、アプリのオリジンのブラウザストレージに保存されます。`github30.github.io` は同アカウントの
  他のプロジェクトページと共有されるため、気になる場合は独自オリジンでアプリを配信してください。
- HTTPS を使ってください。アプリは HTTPS で配信されるため、ブラウザは `http://` のサーバー（`localhost` を除く）への通信をブロックします。
- `…/fable-drive/?proxy=<url>` 形式のリンクは、そのプロキシをアプリに追加します。2 つ目以降は確認ダイアログが出ます。
  知っているプロキシだけを追加してください。

## 開発

```sh
npm ci
npm run build        # -> dist/
npm run serve        # http://localhost:8080/fable-drive/
npm test             # 単体テスト + プロキシのテスト（PHP と curl）
npm run test:e2e     # ブラウザテスト（Playwright + Chromium、PHP が必要。ffmpeg は任意）
npm run lighthouse   # Lighthouse（モバイル / デスクトップ）。100 未満なら失敗
```

`.github/workflows/deploy.yml` が `dist/` をビルドして GitHub Pages に公開します
（Settings → Pages → Source を **GitHub Actions** にしてください）。

別の場所でアプリを配信する場合は、`SITE_URL=https://drive.example.com/ npm run build` でビルドして `dist/` を配置します。
`dist/index.php` は配布用のプロキシです。PHP が動くホストに置くと、そのフォルダーに対するトークンなしのプロキシとして動作してしまうため、
ダウンロード専用として配信するか、削除してください。

## ライセンス

[MIT](LICENSE)
