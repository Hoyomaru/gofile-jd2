# 開発メモ

[← README に戻る](../README.md)

> 更新は v0.13.1 で終わりました。下は当時の記録です。


## テスト

Node.js 24 以降で、リポジトリの直下から次を実行します（依存パッケージはありません）。CI でも同じものを動かします。

```
node --experimental-vm-modules --test 'test/**/*.test.mjs'
```

`test/harness.mjs` がユーザースクリプトを `node:vm` の中で動かし、`GM_*`・ブラウザの API・GoFile の画面部品（`/js/ui/*.js`）・FileManager・ツールバーを置くのに要る最小限の DOM を差し替えます。JD2 への通信（`GM_xmlhttpRequest`）は記録するだけで、外へは出しません。FileManager と DOM は偽物なので、見た目や GoFile 自身の動きとの組み合わせは、実際の GoFile のページで確かめます。

## lint と書式

package.json は作らず、版を固定して npx で動かします（設定は `eslint.config.mjs` と `.prettierrc.json`）。CI でも同じものを動かします。Prettier の対象は JS（`*.js`・`*.mjs`）だけで、README などの文章や YAML は手で整えます。

```
npx --yes eslint@10.16.0 .
npx --yes prettier@3.10.1 --check .
```

書式を直すときは `--check` を `--write` に替えます。書式だけを変えたコミットは `.git-blame-ignore-revs` に書き、`git blame` で読み飛ばします（GitHub は自動で読みます。手元では `git config blame.ignoreRevsFile .git-blame-ignore-revs` を一度実行しておきます）。

## GoFile の依存点の点検

下の表の依存点が今の GoFile にもあるかを、gofile.io の公開 JS・CSS を読んで確かめます（GET だけで、書き込みはしません）。✖ があれば終了コード 1 です。

```
node tools/check-gofile.mjs
```

週次の点検は gofile-tab-cleaner に移したので、このリポジトリでは v0.13.0 で止めました（以下は止める前の説明です）。GitHub Actions の「GoFile の依存点」（`.github/workflows/gofile-check.yml`）が毎週月曜に同じものを動かし、✖ があれば失敗して GitHub から通知が来ます。Actions の画面から手動でも動かせます。60 日間リポジトリに動きがないと GitHub が定期実行を止めるので、そのときは Actions の画面から再開します。判定は `test/check-gofile.test.mjs` で確かめています。

## GoFile への依存点

GoFile の内部の仕組みを使っているので、GoFile の更新で壊れることがあります。壊れたときは次の順に調べます。FileManager と GoFile の DOM を読む処理は、`gofile-jd2.user.js` 冒頭の `gofile` オブジェクトにまとめてあるので、まずそこを直します。

| 依存しているもの | 使っている箇所 | 壊れたときの症状 |
|---|---|---|
| FileManager のコンストラクタが `this.loadSeq = 0` を代入すること（`Object.prototype.loadSeq` のセッターで捕まえる）。クラスフィールド構文（`loadSeq = 0;`）に変わるとセッターを通らない。Tampermonkey（MV3）の注入が GoFile より遅れて代入に間に合わなかったときは、`popstate` を 1 回送って GoFile のルーターに今のページを描き直させ、作り直された FileManager を捕まえる（GoFile のルーターが `popstate` で同じ URL のページを作り直すことにも頼っている） | 冒頭の捕捉部分、`gofile.recapture()` | 警告「ツールバーを表示できません（FileManager を捕捉できない）」。自己診断は「描き直させても捕捉できない」 |
| FileManager の `state`（`status === 'ready'`、`selection` が Set、`folder.children` / `contents`、`items`、`fileView`、`folder.code`）、`params.contentId`、`root`、`destroyed`。一覧の項目の `id` / `type` / `code` | `gofile` オブジェクト | `status` 自体が無いと警告が出る。値や名前が変わっただけだと、ツールバーが出ない・選択が数えられないなど、警告なしで動かなくなる |
| DOM の `#fm-root`（ファイル管理部分）と `#fm-toolbar`（ツールバーの挿入先） | `gofile.barState()` など | 警告「ツールバーを表示できません（#fm-toolbar が見つからない）」。`#fm-root` が変わると警告も出ない |
| 単一ファイルのページの URL が `/d/<コード>`（＋`#file=<ID>`）の形であること | `gofile.currentFileUrl()` | 「このファイル」でエラーのトースト |
| パスワード入力欄が `form[data-fm="password"]` の `password` 欄であること。GoFile がパスワードを覚える ID が `params.contentId` と `state.gate.contentId` であること。パスワード付きのフォルダの `folder.password` が `true` であること | 冒頭のパスワードの記録、`gofile.passwordFormIds()` / `folderIds()` / `isProtected()` | 警告なしで、パスワードが JD2 に渡らなくなる（JD2 がパスワードを聞いてくる） |
| UI モジュール `/js/ui/menu.js`（`openMenu`）、`/js/ui/popup.js`（`popup.open`）、`/js/ui/toast.js`（`toast`） | `start()` | 警告「起動できませんでした」。メニューからの簡易版だけが動く |
| 上のモジュールの引数の形：`popup.open({ title, size, content, actions: [{ label, variant, onClick }] })`（`onClick` が `false` を返すと閉じない）、`toast(msg, { type })`、`openMenu({ anchor, placement, items })`（`type: 'label'` / `'separator'`）、メニューのアイコン名 `file` / `square-check-big` / `folder-tree` / `link` / `folder-cog` / `rotate-cw` / `history`。`popup.open` を重ねて開けること（前に送ったものの確認を、URL 指定などのポップアップの上に出す）と、`onClick` に開いたポップアップの handle（`close()` を持つ）が渡ること | `runUrls` / `openSettings` / `openChooser` / `sendChecked` / `buildBar` | 警告なしで、ポップアップやメニューの表示が崩れたり、ボタンが効かなくなったりする |
| メニューのアイコンが、GoFile が同梱している lucide（`/assets/vendor/lucide.min.js`。GoFile が使うアイコンだけの抜粋）にあること | `buildBar` | 警告なしで、メニューのアイコンが空白になる |
| GoFile の CSS のクラス（`input` / `panel` / `icon-btn` / `btn-secondary` と Tailwind のクラス）。Tailwind は GoFile 自身が使っているクラスしか CSS に入れないので、GoFile が使っていないクラスは効かない | ツールバー・ポップアップの HTML | 見た目だけが崩れる |

調べ方の目安：

- まず Tampermonkey のメニューの「自己診断」を開き、✖ の行から上の表の該当する行を探す。手元で `node tools/check-gofile.mjs` を動かしてもよい（CSS のクラスとアイコンはこちらでしか確かめられない）。
- DevTools の Sources で `/js/ui/menu.js` などを開き、export の名前と引数を確かめる。
- GoFile のスクリプトで `loadSeq` を検索し、FileManager のコンストラクタと `state` の中身を確かめる。
- Console で `[GoFile→JD2]` の出力を見る。

## gofile-tab-cleaner との約束

> v0.11.0 以降の gofile-tab-cleaner は送る機能を自分で持つので、この知らせは使いません（v0.10 までの gofile-tab-cleaner のための約束です）。

JD2 へ送れたら、そのページに次の知らせを出します（`jdAdd` の最後）。[gofile-tab-cleaner](https://github.com/Hoyomaru/gofile-tab-cleaner) v0.7.0 以降の content script が受け取り、そのコンテンツを「ダウンロード済み」として覚えて、次に開いたタブを閉じます。JD2 のローカル API につながるときは、受け取った時点ではまだ済みにせず、JD2 で落とし終えたのを見届けてから済みにします（知らせの形は同じです）。

```js
window.postMessage({ source: 'gofile-jd2', type: 'sent', urls: [/* 送った URL */] }, location.origin)
```

| 項目 | 決まり |
|---|---|
| 出すとき | JD2 が受け付けたときだけ（失敗・未送信に回したときは出さない） |
| `urls` | JD2 に渡した URL そのもの。フォルダは `https://gofile.io/d/<コード>`、ファイルは `…/d/<フォルダ>#file=<ID>` |
| 受け取る側の扱い | `#file=` 付きは覚えない（フォルダの一部だけ送ったときに、残りを取りに戻れなくならないように）。送ったタブ自身は閉じない。JD2 につながるときは、JD2 のダウンロード一覧のリンクの URL（`https://gofile.io/d/<コード>` のまま入る）で送ったものと結び付け、全部落とし終えてから済みにする |
| 受け取る側の確かめ | 同じページ（`e.source === window`、同じ origin）から出たもので、`source`・`type`・`urls`（配列）がこの形のものだけ |

形を変えるときは、gofile-tab-cleaner の `src/entrypoints/content.ts`（受け取り）と `src/background/done.ts` の `markDone`（URL から ID を取り出す）も一緒に直し、両方の README の版の条件を書き換えます。
