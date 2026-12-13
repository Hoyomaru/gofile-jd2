<div align="center">

# GoFile → JD2

GoFile のページにツールバーを足して、URL を JDownloader 2 へそのまま送るユーザースクリプト

[![version](https://img.shields.io/badge/version-0.13.1-6ea8ff?style=flat-square)](https://github.com/Hoyomaru/gofile-jd2/blob/main/gofile-jd2.user.js)
[![status](https://img.shields.io/badge/status-更新終了-lightgrey?style=flat-square)](https://github.com/Hoyomaru/gofile-jd2-manager)
[![license](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)
[![Tampermonkey](https://img.shields.io/badge/Tampermonkey-%E2%9C%93-00485B?style=flat-square)](https://www.tampermonkey.net/)
[![Violentmonkey](https://img.shields.io/badge/Violentmonkey-%E2%9C%93-6c5ce7?style=flat-square)](https://violentmonkey.github.io/)

![GoFile → JD2](docs/images/banner.png)

</div>

> [!IMPORTANT]
> **この機能は拡張機能 [Gofile JD2 Manager](https://github.com/Hoyomaru/gofile-jd2-manager) に移りました。このユーザースクリプトの更新は v0.13.1 で終わりです。**
>
> - Gofile JD2 Manager を入れたら、Tampermonkey / Violentmonkey から「GoFile → JD2」を削除してください。ツールバー・送り方・未送信・送信履歴・自己診断は同じように使えます。設定は入れ直しが要ります（送信履歴と未送信は引き継がれません）
> - v0.13.0 以降は、Gofile JD2 Manager が入っているページでは動かず、削除するよう知らせます
> - Gofile JD2 Manager は Chromium 系のブラウザ（Chrome・Edge・Brave など）用です。Firefox ではこのスクリプトをそのまま使えます

## 特徴

- 🚀 **ワンクリックで送る**：URL のコピーも、JD2 のクリップボード監視も要りません。Click'n'Load で JD2 へ直接渡します
- 📂 **送り方を選べる**：選んだ項目・フォルダ全体・このファイル・URL のまとめ貼り付け。保存先と開始方法もその場で選べます
- 🔑 **パスワード付きフォルダ**：GoFile で入れたパスワードを JD2 にも渡すので、入れ直さなくて済みます
- 🔁 **送れなかったら取っておく**：JD2 が起動していなくても未送信として残し、起動したら自動で送り直します
- 🕘 **送信履歴**：前に送ったものを送ろうとすると知らせます。ツールバーに「送信済み（3 日前）」と出ます
- 🩺 **自己診断**：GoFile の仕様変更で動かなくなったとき、どこが壊れたかを一覧で確かめられます

フォルダの中身の取得、サブフォルダの再現、重複の検出は JD2 の GoFile プラグインが行います。

## 必要なもの

- [JDownloader 2](https://jdownloader.org/)（Click'n'Load は初期設定で有効）
- [Tampermonkey](https://www.tampermonkey.net/) か [Violentmonkey](https://violentmonkey.github.io/) を入れたブラウザ

## インストール

1. JDownloader 2 を起動しておきます
2. **[gofile-jd2.user.js をインストール](https://raw.githubusercontent.com/Hoyomaru/gofile-jd2/main/gofile-jd2.user.js)** を開きます
3. GoFile のページでツールバーの ⚙ を開き、「接続テスト」で JD2 につながるか確かめます

JD2 を別の PC で動かしているときは、[別の PC の JD2 へ送るとき](docs/usage.md#別の-pc-の-jd2-へ送るとき) の設定も要ります。

## ドキュメント

| | |
|---|---|
| 📖 [詳しい使い方](docs/usage.md) | 送り方、パスワード、未送信、送信履歴、設定、警告表示、自己診断 |
| 🛠 [開発メモ](docs/development.md) | テスト、lint、GoFile への依存点、gofile-tab-cleaner との約束 |

> [!NOTE]
> GoFile・JDownloader の公式ツールではありません。GoFile の利用規約を守ってお使いください。

## ライセンス

[MIT](LICENSE)

次の 2 つのプロジェクト（いずれも MIT）を元にしています。元プロジェクトの著作権表示は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) にあります。

- [gofile-dl](https://github.com/martadams89/gofile-dl)：URL からコンテンツ ID を取り出す処理
- [GoFile Enhanced](https://github.com/ewigl/gofile-enhanced)：GoFile のページへの UI 追加の手法
