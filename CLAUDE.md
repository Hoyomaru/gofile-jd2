# CLAUDE.md — gofile-jd2

> 機能は gofile-jd2-manager（拡張機能、v0.11.0 以降。v0.11.0 までの名前は gofile-tab-cleaner）に移った。v0.13.1 が最後の版で、新しい機能はここに足さない。直すのは gofile-jd2-manager の `src/page/`・`src/background/send.ts` の方。

GoFile のページから Click'n'Load で JDownloader 2 へ送る Tampermonkey のユーザースクリプト（`gofile-jd2.user.js` 1 本）。
使い方は docs/usage.md、テスト・lint・GoFile への依存点・gofile-tab-cleaner との約束は docs/development.md にある。触る前にそこを読む。

## 確かめるコマンド

変えたら push の前にこれを通す（CI と同じもの。Node 24 以上、約 4 秒）。

```
node --check gofile-jd2.user.js
npx --yes eslint@10.16.0 .
npx --yes prettier@3.10.1 --check .     # 直すときは --write
node --experimental-vm-modules --test 'test/**/*.test.mjs'
```

## 進め方

- main へ直接 push しない（ルールセットで止まる）。ブランチを切って PR を作る。
- 必須のチェック `check` が通ると auto-merge でマージされる（`gh pr merge --auto --squash`）。
- squash でマージされ、PR のタイトルと本文がそのままコミットになる。タイトルは「何をするか（補足）」、版を上げる PR は「v0.13.0: 何をするか」、本文は「## 内容」と「## 確かめたこと（手元）」。
- Dependabot の PR は、メジャー以外は CI が通れば自動でマージされる（`.github/workflows/dependabot-auto-merge.yml`）。
- 文章（README・コメント・PR・画面の文言）は日本語で、むずかしい言葉を避けて書く。
- main に入ると Tampermonkey が `@version` を見て自動で更新する。使う人に届けたい変更は `@version` を上げる（CI が見出しの形を確かめる）。

## 気をつけること

- package.json は作らない。lint と書式は版を固定した npx で動かす。
- GoFile の内部（FileManager・DOM・`/js/ui/*.js`）を読む処理は、ファイル冒頭の `gofile` オブジェクトにまとめる。新しい依存点を足したら、docs/development.md の「GoFile への依存点」の表と `tools/check-gofile.mjs`（週次の点検）も直す。
- `test/harness.mjs` は GoFile と JD2 を作り物に差し替える。テストから外へ通信しない。見た目や GoFile 自身との組み合わせは実際のページで確かめる必要がある（PR の「確かめたこと」に書く）。
- gofile-tab-cleaner への知らせ（`window.postMessage({ source: 'gofile-jd2', type: 'sent', urls }, location.origin)`）の形を変えるときは、tab-cleaner 側と両方の README も一緒に直す。JD2 が受け付けたときだけ出す。
- 実際のページでの確かめは、Python の Playwright＋Edge（`channel='msedge'`）で GM_* を差し替えた関数にスクリプトを流し込めばできる（JD2 への通信は差し替えで止める）。ページの読み込み後に流すと、Tampermonkey の注入が GoFile より遅れた場合（FileManager を捕まえ損ねる）も確かめられる。
- 書式だけを変えたコミットは `.git-blame-ignore-revs` に書く。
- 残っている課題：`@connect *` を絞る（ふだん `localhost`・`127.0.0.1` しか使わないなら外せる）。
