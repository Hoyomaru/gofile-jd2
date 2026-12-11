// ==UserScript==
// @name         GoFile → JD2
// @namespace    gofile-jd2
// @version      0.13.1
// @description  GoFile のページにツールバーを追加し、GoFile の URL を Click'n'Load で JDownloader 2 へ渡す。中身の取得とフォルダ構造の再現は JD2 の GoFile プラグインに任せる。
// @author       Hoyomaru
// @license      MIT
// @homepageURL  https://github.com/Hoyomaru/gofile-jd2
// @supportURL   https://github.com/Hoyomaru/gofile-jd2/issues
// @downloadURL  https://raw.githubusercontent.com/Hoyomaru/gofile-jd2/main/gofile-jd2.user.js
// @updateURL    https://raw.githubusercontent.com/Hoyomaru/gofile-jd2/main/gofile-jd2.user.js
// @match        https://gofile.io/*
// @icon         https://gofile.io/assets/img/favicon32.png
// @run-at       document-start
// @connect      localhost
// @connect      127.0.0.1
// @connect      *
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_addValueChangeListener
// @grant        window.close
// @grant        unsafeWindow
// ==/UserScript==

(function () {
  'use strict';

  const LOG = '[GoFile→JD2]';
  const BAR_ID = 'gm-jd-bar';
  const BANNER_ID = 'gm-jd-banner';
  const FORM_ID = 'gm-jd-settings';
  const URL_FORM_ID = 'gm-jd-urlform';
  const CHOOSE_FORM_ID = 'gm-jd-choose';
  const PENDING_ID = 'gm-jd-pending';
  const SENT_ID = 'gm-jd-sent';

  // このスクリプトは拡張機能 Gofile JD2 Manager（v0.12.0 以降。v0.11.0 は Gofile Tab Cleaner という名前）に移った。
  //   拡張機能が入っているか（拡張機能のブリッジが document_start で <html data-gofile-jd2-manager="1"> を付ける。
  //   v0.11.0 は data-gofile-tab-cleaner-jd2）
  const extensionPresent = () => {
    const d = document.documentElement?.dataset;
    return d?.gofileJd2Manager === '1' || d?.gofileTabCleanerJd2 === '1';
  };
  //   入っていないときは、移ったことを一度だけ知らせる
  const MOVED_KEY = 'movedNotice';
  const MOVED_MESSAGE =
    'GoFile → JD2 は拡張機能「Gofile JD2 Manager」に移りました。このスクリプトの更新はこれで最後です。' +
    'https://github.com/Hoyomaru/gofile-jd2-manager から入れて、このスクリプトは削除してください';

  // ---------------------------------------------------------------------------
  // FileManager の捕捉（gofile-enhanced と同じ手法）
  // FileManager のコンストラクタが `this.loadSeq = 0` を代入した瞬間に拾う。
  // ページのスクリプトより先に仕掛ける必要があるので document-start で同期的に行う。
  // 表示中のフォルダと選択状態を知るためだけに使う。
  //   Tampermonkey（MV3）は document-start でも GoFile より遅れて動くことがあり、そのときは
  //   コンストラクタの代入に間に合わない。そのときは gofile.recapture() で GoFile に作り直させて拾う。
  // ---------------------------------------------------------------------------
  let fm = null;
  let recaptureTried = false;
  const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const pageObject = pageWindow.Object;
  pageObject.defineProperty(pageObject.prototype, 'loadSeq', {
    set(val) {
      pageObject.defineProperty(this, 'loadSeq', { value: val, writable: true, configurable: true, enumerable: true });
      if (this && this.state && this.root && 'selection' in this.state) fm = this;
    },
    get() {
      return undefined;
    },
    configurable: true,
  });

  // ---------------------------------------------------------------------------
  // GoFile のページ状態の読み取り
  //   FileManager（fm）の内部プロパティと GoFile の DOM を読むのはここだけにする。
  //   GoFile の仕様変更で壊れたときは、まずここを直す。
  // ---------------------------------------------------------------------------
  const gofileUrl = (code) => `https://gofile.io/d/${code}`;

  // GoFile のコード（フォルダの短いコード・UUID の ID・#file= のファイル ID）の形。
  //   英数字とハイフンだけ。URL を読むところはどこもこれを使い、「区切り以外なら何でも」では取らない
  //   （文中の URL の後ろの 」 ） . 、 などがコードに混ざり、JD2 に壊れた URL が渡るため）。
  const CODE = '[A-Za-z0-9-]+';
  const CODE_RE = new RegExp(`^${CODE}$`);
  // GoFile の URL。続きのパス・クエリは / か ? で始まるときだけ読み飛ばす（カンマなどで並べた次の URL を食わない）
  const GOFILE_URL_RE = new RegExp(`gofile\\.io/d/(${CODE})(?:[/?][^#\\s,、，」』）)>\\]"']*)?(#file=${CODE})?`, 'gi');
  const CONTENT_PATH_RE = new RegExp(`^/d/(${CODE})(?:/|$)`);

  const gofile = {
    // ツールバーを置けるかどうかと、置けないときの理由。
    //   problem は GoFile の仕様変更が疑われる理由だけ。読み込み中・パスワード入力待ちなど
    //   正常に起こりうる「まだ置けない」状態では null にして、警告を出さない。
    barState() {
      if (!fm) return { ready: false, problem: 'FileManager を捕捉できない' };
      const st = fm.state;
      if (!st || !('status' in st)) return { ready: false, problem: 'FileManager に state.status がない' };
      if (fm.destroyed || st.status !== 'ready' || !fm.root?.isConnected) return { ready: false, problem: null };
      const fileView = !!st.fileView;
      const selector = fileView ? '#fm-root' : '#fm-toolbar';
      const target = document.querySelector(selector);
      if (!target) return { ready: false, problem: `${selector} が見つからない` };
      return { ready: true, problem: null, fileView, target };
    },

    hasFileManagerRoot: () => !!document.querySelector('#fm-root'),

    // FileManager を捕まえ損ねていたら（ファイル管理部分はあるのに fm が無い）、GoFile のルーターに
    //   popstate を送って今のページを描き直させる。描き直しで FileManager が作り直され、そのコンストラクタの
    //   loadSeq の代入を冒頭のセッターで拾える。一覧は GoFile のキャッシュから出るので、読み込み直しはしない。
    //   うまくいかなくても繰り返さないよう、1 回だけ。送ったら true
    recapture() {
      if (fm || recaptureTried || !gofile.hasFileManagerRoot()) return false;
      recaptureTried = true;
      console.log(LOG, 'FileManager を捕まえ損ねたので、GoFile に今のページを描き直させます');
      pageWindow.dispatchEvent(new pageWindow.PopStateEvent('popstate', { state: pageWindow.history.state }));
      return true;
    },

    isLoaded: () => !!fm?.state?.folder,

    isFileView: () => !!fm?.state?.fileView,

    selectionCount: () => fm?.state?.selection?.size ?? 0,

    // 表示中のフォルダ（サブフォルダのこともある）のコード。分からなければ null
    folderCode: () => fm?.state?.folder?.code ?? fm?.params?.contentId ?? null,

    // 表示中のフォルダの直下の項目
    children() {
      const folder = fm?.state?.folder;
      const c = folder?.children ?? folder?.contents ?? {};
      const list = Array.isArray(c) ? c : Object.values(c);
      return list.length ? list : (fm?.state?.items ?? []);
    },

    selectedEntries() {
      const ids = new Set(fm?.state?.selection || []);
      return gofile.children().filter((c) => ids.has(c.id));
    },

    // 一覧の項目を JD2 に渡す URL にする。分からなければ null
    //   フォルダ: https://gofile.io/d/<コード>
    //   ファイル: https://gofile.io/d/<表示中のフォルダ>#file=<ID>（JD2 の GoFile プラグインの形式）
    entryUrl(entry, folderCode) {
      if (entry.type === 'folder') return entry.code ? gofileUrl(entry.code) : null;
      return folderCode && entry.id ? `${gofileUrl(folderCode)}#file=${entry.id}` : null;
    },

    // パスワード入力フォーム（form[data-fm="password"]）を送ったときに、GoFile がパスワードを覚える ID
    passwordFormIds: () => [fm?.params?.contentId, fm?.state?.gate?.contentId],

    // 表示中のフォルダ（またはファイル）のパスワードを探す ID
    folderIds() {
      const f = fm?.state?.folder;
      return [f?.code, f?.id, fm?.params?.contentId, fm?.state?.folderId];
    },

    // 表示中のフォルダにパスワードがかかっているか（一覧の項目と同じ password フラグ）
    isProtected: () => fm?.state?.folder?.password === true,

    // 単一ファイル表示のページの URL。ページの URL が /d/<コード> の形でなければ null
    //   ハッシュに #file=<ID> があれば残し、それ以外のクエリ・ハッシュは落とす。
    currentFileUrl() {
      const code = location.pathname.match(CONTENT_PATH_RE)?.[1];
      if (!code) return null;
      return gofileUrl(code) + (location.hash.match(new RegExp(`^#file=${CODE}`))?.[0] ?? '');
    },
  };

  // ---------------------------------------------------------------------------
  // 仕様変更などの警告バナー（GoFile 側の UI モジュールが使えなくても出せるよう素の DOM で作る）
  // ---------------------------------------------------------------------------
  function showBanner(message, detail) {
    const render = () => {
      document.getElementById(BANNER_ID)?.remove();
      const box = document.createElement('div');
      box.id = BANNER_ID;
      box.setAttribute('role', 'alert');
      box.style.cssText =
        'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:420px;padding:12px 14px;' +
        'border-radius:12px;background:#2a1215;border:1px solid #f87171;color:#fecaca;' +
        'font:13px/1.6 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4)';
      const title = document.createElement('div');
      title.style.cssText = 'font-weight:600;margin-bottom:4px;padding-right:20px';
      title.textContent = `GoFile → JD2: ${message}`;
      const body = document.createElement('div');
      body.style.cssText = 'color:#fca5a5;word-break:break-all';
      body.textContent = detail || '';
      const close = document.createElement('button');
      close.textContent = '×';
      close.title = '閉じる';
      close.setAttribute('aria-label', '閉じる');
      close.style.cssText = 'position:absolute;top:6px;right:10px;background:none;border:0;color:#fecaca;font-size:18px;cursor:pointer';
      close.onclick = () => box.remove();
      box.append(title, body, close);
      document.body.appendChild(box);
    };
    console.error(LOG, message, detail || '');
    document.body ? render() : document.addEventListener('DOMContentLoaded', render, { once: true });
  }

  // ---------------------------------------------------------------------------
  // GoFile の UI モジュール（start() で読み込む）
  //   読み込めなかったときは null のまま。そのときも「URL を指定して送る」と「設定」は
  //   Tampermonkey のメニューから prompt / alert の簡易版で使えるようにしておく。
  // ---------------------------------------------------------------------------
  const ui = { openMenu: null, popup: null, toast: null };

  // type: 'success' | 'warning' | 'error'。省略すると経過の知らせ（簡易版では表示しない）。
  //   quiet: 利用者が操作していないときの知らせ（自動の送り直しなど）。簡易版でも alert を出さない。
  function notify(message, type, { quiet = false } = {}) {
    if (ui.toast) return ui.toast(message, type ? { type } : {});
    (type === 'error' || type === 'warning' ? console.warn : console.log)(LOG, message);
    if (type && !quiet) alert(`GoFile → JD2: ${message}`);
  }

  // ---------------------------------------------------------------------------
  // 設定
  // ---------------------------------------------------------------------------
  const DEFAULT_JD_URL = 'http://127.0.0.1:9666';

  // 設定の保存キーと既定値。設定を足すときはここと、設定画面（openSettings）と saveSettings に足す。
  //   dirs は配列で持つ。v0.8 までは 1 つだけを文字列で legacy（cfg.dir）に持っていた。
  const CFG = {
    jdUrl: { key: 'cfg.jdUrl', def: DEFAULT_JD_URL },
    autoStart: { key: 'cfg.autoStart', def: true },
    closeTab: { key: 'cfg.closeTab', def: false },
    dirs: { key: 'cfg.dirs', legacy: 'cfg.dir', def: [] },
    autoResend: { key: 'cfg.autoResend', def: true },
    warnDup: { key: 'cfg.warnDup', def: true },
  };
  const getCfg = (name) => GM_getValue(CFG[name].key) ?? CFG[name].def;
  const setCfg = (name, value) => GM_setValue(CFG[name].key, value);

  const jdUrlSetting = () => getCfg('jdUrl');
  const autoStartSetting = () => getCfg('autoStart');
  const closeTabSetting = () => getCfg('closeTab');
  const autoResendSetting = () => getCfg('autoResend');
  const warnDupSetting = () => getCfg('warnDup');

  // 保存先フォルダの一覧（1 行に 1 つ。| で区切っても可）。先頭が既定。空なら JD2 の既定の保存先。
  const parseDirs = (text) => [
    ...new Set(
      String(text ?? '')
        .split(/\r?\n|\|/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  function dirsSetting() {
    const v = GM_getValue(CFG.dirs.key);
    return Array.isArray(v) ? parseDirs(v.join('\n')) : parseDirs(GM_getValue(CFG.dirs.legacy));
  }

  // 送り方を選ばずに送るときの保存先と開始方法
  const defaultSendOptions = () => ({ dir: dirsSetting()[0] ?? '', autoStart: autoStartSetting() });

  // Click'n'Load アドレスを整える。空なら既定値、スキームが無ければ http:// を補う。
  //   http / https の URL として読めなければ null。
  function normalizeJdUrl(value) {
    let v = String(value ?? '').trim();
    if (!v) return DEFAULT_JD_URL;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `http://${v}`;
    try {
      const u = new URL(v);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      return u.href.replace(/\/+$/, '');
    } catch {
      return null;
    }
  }
  const INVALID_JD_URL = "Click'n'Load アドレスの形が正しくありません（例: http://127.0.0.1:9666）";

  let onSettingsChange = () => {}; // 未送信の自動の送り直しができたら差し替える

  // jdUrl は normalizeJdUrl を通した値を渡す
  function saveSettings({ jdUrl, autoStart, dirs, closeTab, autoResend, warnDup }) {
    setCfg('jdUrl', jdUrl || DEFAULT_JD_URL);
    setCfg('autoStart', !!autoStart);
    setCfg('dirs', parseDirs(dirs));
    setCfg('closeTab', !!closeTab);
    setCfg('autoResend', !!autoResend);
    setCfg('warnDup', !!warnDup);
    onSettingsChange();
  }

  // ---------------------------------------------------------------------------
  // GoFile のページで入れたフォルダのパスワード
  //   GoFile 自身はハッシュ（sha256）しか残さないが、JD2 の GoFile プラグインは平文を受け取るので、
  //   パスワード入力フォームの送信を横から読んで平文を取っておく（Tampermonkey の保存領域に入る）。
  //   GoFile と同じく 24 時間で忘れる。キーは GoFile がパスワードを覚えるときと同じ ID。
  // ---------------------------------------------------------------------------
  const PW_KEY = 'pw';
  const PW_TTL = 24 * 60 * 60 * 1000;
  const PW_MAX = 200;
  let lastPassword = null; // このタブで最後に入れたもの（ID が合わないサブフォルダ用）

  function loadPasswords() {
    const now = Date.now();
    const all = GM_getValue(PW_KEY);
    if (!all || typeof all !== 'object') return {};
    return Object.fromEntries(Object.entries(all).filter(([, e]) => typeof e?.p === 'string' && now - e.t < PW_TTL));
  }

  function rememberPassword(ids, password) {
    if (!password) return;
    lastPassword = password;
    const all = loadPasswords();
    const t = Date.now();
    for (const id of new Set(ids)) if (typeof id === 'string' && id) all[id] = { p: password, t };
    const kept = Object.entries(all)
      .sort((a, b) => b[1].t - a[1].t)
      .slice(0, PW_MAX);
    GM_setValue(PW_KEY, Object.fromEntries(kept));
  }

  // 表示中のフォルダのパスワード。分からなければ ''
  function pagePassword() {
    const all = loadPasswords();
    for (const id of gofile.folderIds()) if (id && all[id]) return all[id].p;
    return gofile.isProtected() && lastPassword ? lastPassword : '';
  }

  // GoFile のパスワード入力フォームの送信。GoFile の処理より先に読むため capture で受ける。
  document.addEventListener(
    'submit',
    (ev) => {
      const form = ev.target?.closest?.('form[data-fm="password"]');
      const value = form?.elements?.password?.value;
      if (value) rememberPassword(gofile.passwordFormIds(), value);
    },
    true,
  );

  // ---------------------------------------------------------------------------
  // 小物
  // ---------------------------------------------------------------------------

  // gofile-dl の parse_content_id を元にしたもの。テキストから GoFile の URL を取り出す。
  //   個別ファイルの URL（…/d/<フォルダ>#file=<ID>）は #file= を残して、そのファイルだけを送る。
  //   URL を含まない行は、ID だけの行（英数字とハイフンで 5 文字以上）なら ID とみなす。
  //   どちらでもない空でない行は skipped に数える。
  //   コードの形は CODE（英数字とハイフン）に限る。URL の後ろに続く記号はコードに含めない。
  function parseGofileUrls(text) {
    const urls = [];
    let skipped = 0;
    for (const line of String(text).split(/\r?\n/)) {
      const id = line.trim();
      if (!id) continue;
      const found = [...line.matchAll(GOFILE_URL_RE)].map((m) => gofileUrl(m[1]) + (m[2] ?? ''));
      if (found.length) urls.push(...found);
      else if (id.length >= 5 && CODE_RE.test(id)) urls.push(gofileUrl(id));
      else skipped++;
    }
    return { urls: [...new Set(urls)], skipped };
  }

  const escapeHtml = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // ---------------------------------------------------------------------------
  // JDownloader 2（Click'n'Load）との通信
  //   GoFile の URL だけを渡し、中身の取得・フォルダ構造・パスワードは JD2 の GoFile プラグインに任せる。
  //   個別のファイルは https://gofile.io/d/<フォルダ>#file=<ファイルID> の形で渡す（JD2 の GoFile プラグインの形式）。
  // ---------------------------------------------------------------------------
  function gmRequest(method, url, data, timeout = 15000) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url,
        headers: data ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {},
        data,
        timeout,
        onload: (r) => resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, text: r.responseText || '' }),
        // offline: JD2 に届かなかった（未送信として取っておく対象）
        onerror: () =>
          reject(
            Object.assign(new Error('接続できません（JDownloader 2 は起動していますか？ アドレスは正しいですか？）'), { offline: true }),
          ),
        ontimeout: () => reject(new Error('JDownloader 2 から応答がありません（JD2 に「許可」の確認が出ていないか見てください）')),
        // 中断されたときも必ず決着させる（決着しないと「送信中」のまま次の送信を受け付けなくなる）。
        //   JD2 に届いている可能性があるので、タイムアウトと同じく未送信には取っておかない。
        onabort: () => reject(new Error('通信が中断されました（JDownloader 2 に追加されているか確かめてください）')),
      });
    });
  }

  const jdBase = (url) =>
    String(url ?? jdUrlSetting())
      .trim()
      .replace(/\/+$/, '');

  async function jdCheck(url) {
    const res = await gmRequest('GET', `${jdBase(url)}/jdcheck.js`);
    if (!res.ok || !/jdownloader\s*=\s*true/.test(res.text))
      throw new Error(res.ok ? 'JDownloader 2 の応答ではありません' : `HTTP ${res.status}`);
    return res.text.match(/version\s*=\s*'([^']*)'/)?.[1] ?? '';
  }

  // 保存先フォルダの中の、パッケージ名（GoFile のフォルダ名）のフォルダ。
  //   区切り文字は保存先に書かれているものに合わせる（Windows なら \、Linux・macOS なら /）。
  //   JD2 は dir の区切りを直さないので、Linux・macOS の JD2 に \ を渡すと「Downloads\名前」という
  //   1 つのフォルダになってしまう。区切りが書かれていなければ / にする（Java は Windows でも / を受け付ける）。
  function packageDir(dir) {
    if (/<jd:/i.test(dir)) return dir;
    const sep = dir.match(/[\\/]/)?.[0] ?? '/';
    return `${dir.replace(/[\\/]+$/, '')}${sep}<jd:packagename>`;
  }

  // /flash/add は autostart を受け付けないので、autostart を扱える /flashgot へ送る。
  //   autostart=1 でリンクグラバーの確認を飛ばしてダウンロードを開始する（"1" 以外は無効扱い）。
  //   パスワードは URL と同じ行数で並べる（dpass: ダウンロード用、apass: 解凍用）。
  //   成功時の応答本文は JD2 のバージョンで異なる（空の 204 もある）ので、2xx なら成功とみなす。
  //   source: JD2 の許可ダイアログはここ（Referer が無いとき）からサイト名を取り、一度「許可」すれば記憶する。
  //           GM_xmlhttpRequest は Referer を送らないので、これが無いと毎回ダイアログが出る。
  //   autoStart: 送ったらリンクグラバーを経由せずダウンロードを開始する
  //   dir: 保存先フォルダ。空なら JD2 の既定の保存先。
  //        JD2 は dir をパッケージの保存先としてそのまま上書きする（パッケージャーの後に適用され、
  //        「フォルダ構成を受継ぐ」などのサブフォルダ分けが消える）。そこで末尾に <jd:packagename> を付け、
  //        GoFile のフォルダ名（＝パッケージ名）のフォルダに入るようにする。この変数は保存先を決めるときに
  //        JD2 が展開する。<jd:subfolderbyplugin> はその時点では展開されないので使えない。
  //        利用者が自分で <jd:…> を書いたときはそのまま渡す。
  //   タイムアウト: 初回は JD2 が許可ダイアログへの応答を待ってから返すことがあるので、長めにとる。
  async function jdAdd(urls, { password, dir, autoStart }) {
    const body = new URLSearchParams({ urls: urls.join('\n'), referer: location.href, source: location.href });
    if (autoStart) body.set('autostart', '1');
    if (dir) body.set('dir', packageDir(dir));
    if (password) {
      const lines = urls.map(() => password).join('\n');
      body.set('dpass', lines);
      body.set('apass', lines);
    }
    const res = await gmRequest('POST', `${jdBase()}/flashgot`, body.toString(), 60000);
    if (!res.ok || /^\s*failed/i.test(res.text)) throw new Error(res.text.trim() || `HTTP ${res.status}`);
    recordHistory(urls, dir);
    // 送れたことをこのページに知らせる（gofile-tab-cleaner v0.7.0 以降が受け取り、次に開いたときに閉じる）。
    //   message イベントはページとユーザースクリプトの両方に届くので、サンドボックスの window でよい。
    window.postMessage({ source: 'gofile-jd2', type: 'sent', urls }, location.origin);
  }

  // ---------------------------------------------------------------------------
  // 送信履歴
  //   JD2 が受け付けた URL を [{ url, at, dir }]（新しい順）で残す。HISTORY_TTL より古いものと HISTORY_MAX を超えた分は消す。
  //   前に送ったものを送るときの確認と、ツールバーの「送信済み」の表示に使う。
  //   判定は GoFile の URL の文字列だけで行う（ファイルは …/d/<フォルダ>#file=<ID> なので、フォルダとの関係も分かる）。
  //   サブフォルダと親フォルダの関係は URL から分からないので見ない。
  // ---------------------------------------------------------------------------
  const HISTORY_KEY = 'history';
  const HISTORY_TTL = 90 * 24 * 60 * 60 * 1000;
  const HISTORY_MAX = 2000;
  const SENT_URL_RE = new RegExp(`^https://gofile\\.io/d/(${CODE})(?:#file=${CODE})?$`);
  let historyRev = 0; // 履歴が変わるたびに増やす（送信済みの表示を作り直す目安）
  let onHistoryChange = () => {}; // ツールバーができたら差し替える

  function loadHistory() {
    const raw = GM_getValue(HISTORY_KEY);
    if (!Array.isArray(raw)) return [];
    const now = Date.now();
    return raw.filter((e) => typeof e?.url === 'string' && typeof e.at === 'number' && now - e.at < HISTORY_TTL);
  }

  function saveHistory(h) {
    GM_setValue(HISTORY_KEY, h.slice(0, HISTORY_MAX));
    historyRev++;
    onHistoryChange();
  }

  // 同じ URL がすでにあれば、時刻を新しくして先頭に移す
  function recordHistory(urls, dir) {
    const at = Date.now();
    const added = new Set(urls);
    saveHistory([...urls.map((url) => ({ url, at, dir: dir || '' })), ...loadHistory().filter((e) => !added.has(e.url))]);
  }

  // urls のうち前に送ったもの。[{ url, at, why, count? }]
  //   why: 'same' 同じ URL / 'folder' ファイルを含むフォルダ全体 / 'files' フォルダの中のファイル（count 件、at は最後に送った時刻）
  function priorSends(urls, history = loadHistory()) {
    const byUrl = new Map();
    for (const e of history) if (!byUrl.has(e.url)) byUrl.set(e.url, e);
    const hits = [];
    for (const url of urls) {
      const same = byUrl.get(url);
      if (same) {
        hits.push({ url, at: same.at, why: 'same' });
        continue;
      }
      const m = url.match(SENT_URL_RE);
      if (!m) continue;
      const folder = gofileUrl(m[1]);
      if (url !== folder) {
        const whole = byUrl.get(folder);
        if (whole) hits.push({ url, at: whole.at, why: 'folder' });
        continue;
      }
      const files = history.filter((e) => e.url.startsWith(`${folder}#file=`));
      if (files.length) hits.push({ url, at: Math.max(...files.map((e) => e.at)), why: 'files', count: files.length });
    }
    return hits;
  }

  function ago(at) {
    const min = Math.floor((Date.now() - at) / 60000);
    if (min < 1) return '1 分以内';
    if (min < 60) return `${min} 分前`;
    const hours = Math.floor(min / 60);
    return hours < 24 ? `${hours} 時間前` : `${Math.floor(hours / 24)} 日前`;
  }

  const priorSendText = (x) =>
    x.why === 'same'
      ? `送っています（${ago(x.at)}）`
      : x.why === 'folder'
        ? `フォルダ全体を送っています（${ago(x.at)}）`
        : `このフォルダのファイル ${x.count} 件を送っています（最後は ${ago(x.at)}）`;

  // 送信履歴の一覧。GoFile の画面部品が無いときは alert で新しいものだけを見せる。
  const HISTORY_SHOW = 200;
  function openHistory() {
    const h = loadHistory();
    if (!h.length) return notify('送信履歴はありません', 'success');
    if (!ui.popup) {
      const lines = h.slice(0, 20).map((e) => `${new Date(e.at).toLocaleString('ja-JP')}  ${e.url}`);
      return alert(`GoFile → JD2: 送信履歴（新しい順に ${lines.length} 件 / 全 ${h.length} 件）\n\n${lines.join('\n')}`);
    }
    const rows = h
      .slice(0, HISTORY_SHOW)
      .map(
        (e) => `<li>
                  <div class="text-xs text-slate-400">${escapeHtml(`${new Date(e.at).toLocaleString('ja-JP')} ・ 保存先: ${e.dir || 'JD2 の既定'}`)}</div>
                  <div class="truncate font-mono text-xs text-slate-300">${escapeHtml(e.url)}</div></li>`,
      )
      .join('');
    const more = h.length > HISTORY_SHOW ? `<li class="text-xs text-slate-500">ほか ${h.length - HISTORY_SHOW} 件</li>` : '';
    ui.popup.open({
      title: `送信履歴（${h.length} 件）`,
      size: '2xl',
      content: `<p class="mb-3 text-sm text-slate-400">JDownloader 2 へ送った URL です（新しい順に ${HISTORY_SHOW} 件まで）。90 日たったものは消えます。</p>
                <ul class="space-y-2">${rows}${more}</ul>`,
      actions: [
        {
          label: '履歴を消す',
          variant: 'danger',
          onClick: () => {
            if (!confirm(`送信履歴 ${loadHistory().length} 件をすべて消しますか？`)) return false;
            saveHistory([]);
            notify('送信履歴を消しました', 'success');
          },
        },
        { label: '閉じる', variant: 'ghost' },
      ],
    });
  }

  // 別のタブで送ったときも、送信済みの表示を合わせる
  if (typeof GM_addValueChangeListener === 'function') {
    GM_addValueChangeListener(HISTORY_KEY, (_name, _old, _new, remote) => {
      if (!remote) return;
      historyRev++;
      onHistoryChange();
    });
  }

  // ---------------------------------------------------------------------------
  // 送信
  // ---------------------------------------------------------------------------
  let sending = false;
  const BUSY = '前の送信がまだ終わっていません。少し待ってください';

  // 送信中なら知らせて true。送り始める入口はどれも最初にこれで確かめる。
  function busy() {
    if (!sending) return false;
    notify(BUSY, 'warning');
    return true;
  }

  // 送れたあとにこのタブを閉じる。トーストを少し見せてから閉じる。
  //   スクリプトが開いたのではないタブはブラウザが閉じさせないことがあるので、閉じられなければ知らせる。
  function closeTabSoon() {
    setTimeout(() => {
      window.close();
      setTimeout(() => {
        if (!window.closed) notify('このタブを閉じられませんでした（ブラウザに止められました）', 'warning');
      }, 500);
    }, 1200);
  }

  // opts: { password, dir, autoStart, closeTab }。省略したものは設定の値（closeTab は閉じない）。
  //   受け付けたら true、送信中で受け付けなかったら false を、その場で（同期で）返す。
  //   ポップアップの onClick はこの値を返し、受け付けなかったときは閉じずに入力を残す。
  function send(urls, opts = {}) {
    if (busy()) return false;
    sending = true;
    void deliver(urls, { password: '', closeTab: false, ...defaultSendOptions(), ...opts });
    return true;
  }

  async function deliver(urls, o) {
    try {
      notify(`${urls.length} 件の URL を JDownloader 2 へ送信中…`);
      await jdAdd(urls, o);
      notify(
        `${urls.length} 件の URL を JDownloader 2 へ送りました。${o.password ? 'パスワードも渡しています。' : ''}` +
          (o.autoStart ? '自動でダウンロードを開始します' : 'リンクグラバーを確認してください'),
        'success',
      );
      if (o.closeTab) closeTabSoon();
    } catch (e) {
      console.error(LOG, e);
      if (e.offline) {
        enqueue(urls, o);
        notify(
          `JDownloader 2 に接続できないため、${urls.length} 件の URL を未送信として取っておきました。` +
            'JD2 を起動してから「未送信」（ツールバー、または Tampermonkey のメニュー）から送り直してください',
          'error',
        );
      } else {
        notify(`JDownloader 2 への送信に失敗しました: ${e.message}`, 'error');
      }
    } finally {
      sending = false;
    }
  }

  // 前に送ったものが含まれていれば、確かめてから送る（設定でオフなら確かめない）。
  //   send と同じく、すぐ送り始めたら true、送らなかったら false を同期で返す。確かめるポップアップを出したときも false
  //   （呼んだポップアップは開いたままにして、キャンセルしたら入力をやり直せるようにする）。
  //   onSent: 確かめたうえで送ったときに呼ぶ（呼んだポップアップを閉じるため）。
  //   GoFile の画面部品が無いとき（簡易版）は、confirm で「すべて送るか」だけを聞く。
  function sendChecked(urls, opts = {}, { onSent } = {}) {
    if (busy()) return false;
    const hits = warnDupSetting() ? priorSends(urls) : [];
    if (!hits.length) return send(urls, opts);
    const SHOW = 10;
    if (!ui.popup) {
      const lines = hits.slice(0, SHOW).map((x) => `・${x.url}：${priorSendText(x)}`);
      const more = hits.length > SHOW ? `\n・ほか ${hits.length - SHOW} 件` : '';
      const ok = confirm(
        `GoFile → JD2: 次の ${hits.length} 件は、前に JDownloader 2 へ送っています。\n${lines.join('\n')}${more}\n\n` +
          `すべて送りますか？（OK = すべて送る / キャンセル = 送らない）`,
      );
      return ok ? send(urls, opts) : false;
    }
    const dup = new Set(hits.map((x) => x.url));
    const fresh = urls.filter((u) => !dup.has(u));
    // 送れたら確認を閉じ、呼んだポップアップも閉じる。送信中なら確認を開いたままにする
    const go = (list) => {
      if (!send(list, opts)) return false;
      onSent?.();
    };
    const rows = hits
      .slice(0, SHOW)
      .map(
        (x) => `<li>
                  <div class="truncate font-mono text-xs text-slate-300">${escapeHtml(x.url)}</div>
                  <div class="text-xs text-slate-400">${escapeHtml(priorSendText(x))}</div></li>`,
      )
      .join('');
    const more = hits.length > SHOW ? `<li class="text-xs text-slate-500">ほか ${hits.length - SHOW} 件</li>` : '';
    ui.popup.open({
      title: '前に送ったものが含まれています',
      size: 'lg',
      content: `<p class="mb-3 text-sm text-slate-400">次の ${hits.length} 件は、前に JDownloader 2 へ送っています。もう一度送ると、同じものをまたダウンロードすることがあります。</p>
                <ul class="space-y-2">${rows}${more}</ul>`,
      actions: [
        { label: 'キャンセル', variant: 'ghost' },
        ...(fresh.length
          ? [{ label: `前に送っていないものだけ送る（${fresh.length} 件）`, variant: 'secondary', onClick: () => go(fresh) }]
          : []),
        { label: fresh.length ? `すべて送る（${urls.length} 件）` : 'もう一度送る', variant: 'primary', onClick: () => go(urls) },
      ],
    });
    return false;
  }

  // テキストから URL を取り出して送る。送るものが無いか、送信中で受け付けなかったら false。
  //   check は sendChecked に渡す（{ onSent }）。
  function sendText(text, opts, check) {
    if (busy()) return false;
    const { urls, skipped } = parseGofileUrls(text);
    if (!urls.length) {
      notify('GoFile の URL が見つかりません', 'warning');
      return false;
    }
    if (skipped) notify(`URL として読み取れなかった行 ${skipped} 件は送っていません`, 'warning');
    return sendChecked(urls, opts, check);
  }

  // ---------------------------------------------------------------------------
  // 未送信の URL
  //   JD2 に接続できなかった（起動していないなど）ときの送信を取っておき、あとでまとめて送り直す。
  //   JD2 が応答して断った場合や、応答が無かった（タイムアウト。JD2 の許可ダイアログ待ちのことが多く、
  //   許可すれば追加される）場合は取っておかない。
  //   パスワードは、ページで入れたものと同じく取っておいてから 24 時間（PW_TTL）で消す。
  //   URL・保存先・開始方法は残すので、そのあと送り直すと JD2 の GoFile プラグインがパスワードを聞いてくる。
  //   送り直して JD2 が断った（タイムアウト・中断も含む）項目には failed（{ at, message }）を付け、
  //   自動の送り直しでは送らない（手動の「送り直す」では送る）。
  // ---------------------------------------------------------------------------
  const QUEUE_KEY = 'queue';
  const QUEUE_LIST_ID = 'gm-jd-queue';
  let onQueueChange = () => {}; // ツールバーができたら差し替える

  // 送り直しのタブ間の印（{ owner: タブの ID, until: 期限 }）。取れたタブだけが送り直す。
  //   GM の値はタブ間で不可分に読み書きできないので、書いてから少し待って読み直し、自分のままなら取れたとする。
  //   それでも同時に取れてしまったときのために、送る直前にもその項目がまだ取り置きにあるかを読み直す。
  //   期限は送る項目ごとに延ばす（jdAdd のタイムアウト 60 秒より長く）。タブが途中で閉じられても期限で外れる。
  const LOCK_KEY = 'queue.lock';
  const LOCK_LEASE = 2 * 60 * 1000;
  const LOCK_SETTLE = 500;
  const TAB_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function lockOwner() {
    const l = GM_getValue(LOCK_KEY);
    return l && typeof l.until === 'number' && l.until > Date.now() ? l.owner : null;
  }
  const lockedByOtherTab = () => ![null, TAB_ID].includes(lockOwner());
  const holdQueueLock = () => GM_setValue(LOCK_KEY, { owner: TAB_ID, until: Date.now() + LOCK_LEASE });

  async function acquireQueueLock() {
    if (lockedByOtherTab()) return false;
    holdQueueLock();
    await sleep(LOCK_SETTLE);
    return lockOwner() === TAB_ID;
  }

  function releaseQueueLock() {
    if (GM_getValue(LOCK_KEY)?.owner === TAB_ID) GM_setValue(LOCK_KEY, null);
  }

  function loadQueue() {
    const raw = GM_getValue(QUEUE_KEY);
    if (!Array.isArray(raw)) return [];
    const now = Date.now();
    let expired = false;
    const q = raw
      .filter((e) => e && Array.isArray(e.urls) && e.urls.length)
      .map((e) => {
        if (!e.password || (typeof e.at === 'number' && now - e.at < PW_TTL)) return e;
        expired = true;
        return { ...e, password: '', passwordExpired: true };
      });
    // 件数は変わらないので onQueueChange は呼ばない
    if (expired) GM_setValue(QUEUE_KEY, q);
    return q;
  }

  function saveQueue(q) {
    GM_setValue(QUEUE_KEY, q);
    onQueueChange();
    scheduleAutoResend();
  }

  // 自動の送り直しで送る項目（JD2 が一度断ったものは除く）
  const autoResendTargets = () => loadQueue().filter((e) => !e.failed);

  function markFailed(id, message) {
    saveQueue(loadQueue().map((e) => (e.id === id ? { ...e, failed: { at: Date.now(), message: String(message ?? '') } } : e)));
  }

  const queueUrlCount = (q = loadQueue()) => q.reduce((n, e) => n + e.urls.length, 0);

  function enqueue(urls, { password, dir, autoStart }) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      at: Date.now(),
      urls,
      password: password || '',
      dir: dir || '',
      autoStart: !!autoStart,
    };
    const key = (e) => JSON.stringify([e.urls, e.password, e.dir, e.autoStart]);
    const q = loadQueue();
    if (!q.some((e) => key(e) === key(entry))) q.push(entry);
    saveQueue(q);
  }

  // 取っておいた送信を古い順に送り直す。JD2 にまだ接続できなければそこでやめる。
  //   auto: 自動の送り直し。送信中やほかのタブが送り直し中なら黙ってやめ、失敗の印が付いた項目は送らない。
  async function resendQueue({ auto = false } = {}) {
    if (auto ? sending : busy()) return;
    const targets = () => (auto ? autoResendTargets() : loadQueue());
    if (!targets().length) return auto ? undefined : notify('未送信の URL はありません', 'success');
    const say = (message, type) => notify(message, type, { quiet: auto });
    sending = true;
    let sent = 0;
    let error = null;
    try {
      if (!(await acquireQueueLock())) {
        if (!auto) say('別のタブで未送信を送り直しています。少し待ってください', 'warning');
        return;
      }
      // 印を取るまでの間に、ほかのタブが送ったかもしれないので読み直す
      const q = targets();
      if (!q.length) return;
      say(`${auto ? 'JDownloader 2 が起動したので、' : ''}未送信の ${queueUrlCount(q)} 件の URL を JDownloader 2 へ送信中…`);
      for (const e of q) {
        // ほかのタブが先に送った（または破棄した）ものは送らない
        if (!loadQueue().some((x) => x.id === e.id)) continue;
        holdQueueLock();
        try {
          await jdAdd(e.urls, e);
          sent += e.urls.length;
          saveQueue(loadQueue().filter((x) => x.id !== e.id));
        } catch (err) {
          console.error(LOG, err);
          error = err;
          if (err.offline) break;
          markFailed(e.id, err.message);
        }
      }
    } finally {
      releaseQueueLock();
      sending = false;
      // 送っている途中で予約した確認は、自動で送るものが残っていなければ取り消す
      if (!autoResendTargets().length) cancelAutoResend();
    }
    if (!sent && !error) return;
    const head = auto ? 'JDownloader 2 が起動したので、' : '';
    if (!error) return say(`${head}未送信だった ${sent} 件の URL を JDownloader 2 へ送りました`, 'success');
    // 自動で送っている途中で JD2 に接続できなくなったときは、次の確認に任せて黙っている
    if (auto && error.offline && !sent) return;
    const left = queueUrlCount();
    say(
      `${head}${sent ? `${sent} 件は送りましたが、` : ''}残りの ${left} 件を送れませんでした: ${error.message}` +
        (error.offline ? '' : '（JD2 が受け付けなかった項目は自動では送り直しません。「未送信」の一覧で確かめてください）'),
      'error',
    );
  }

  // ---------------------------------------------------------------------------
  // 未送信の自動の送り直し
  //   未送信があるあいだ、GoFile のタブが RESEND_INTERVAL ごとに JD2 を確かめ（jdcheck.js）、
  //   応答があれば送り直す。確かめた時刻はタブで共有し（CHECK_KEY）、タブがいくつあっても 1 回にまとめる。
  //   ユーザースクリプトは GoFile のページでしか動かないので、GoFile のタブが 1 つも無いと送り直さない。
  //   背景のタブのタイマーはブラウザが間引くので、間隔は延びることがある。
  // ---------------------------------------------------------------------------
  const CHECK_KEY = 'queue.lastCheck';
  const RESEND_INTERVAL = 30 * 1000;
  const RESEND_FIRST = 3 * 1000; // ページを開いた直後や設定を変えた直後
  let resendTimer = null;

  function scheduleAutoResend(delay = RESEND_INTERVAL) {
    if (resendTimer || extensionPresent() || !autoResendSetting() || !autoResendTargets().length) return;
    resendTimer = setTimeout(autoResendTick, delay);
  }

  function cancelAutoResend() {
    clearTimeout(resendTimer);
    resendTimer = null;
  }

  async function autoResendTick() {
    resendTimer = null;
    try {
      if (extensionPresent() || !autoResendSetting() || !autoResendTargets().length || sending || lockedByOtherTab()) return;
      const last = GM_getValue(CHECK_KEY);
      const age = Date.now() - (typeof last === 'number' ? last : 0);
      if (age >= 0 && age < RESEND_INTERVAL - 1000) return;
      GM_setValue(CHECK_KEY, Date.now());
      try {
        await jdCheck();
      } catch {
        return; // まだ起動していない
      }
      await resendQueue({ auto: true });
    } catch (e) {
      console.error(LOG, e);
    } finally {
      scheduleAutoResend();
    }
  }

  onSettingsChange = () => scheduleAutoResend(RESEND_FIRST);

  function discardQueue() {
    saveQueue([]);
    notify('未送信の URL を破棄しました', 'success');
  }

  // 取っておいた送信を 1 つだけ破棄する。破棄した URL の件数を返す（見つからなければ 0）。
  function dropQueued(id) {
    const q = loadQueue();
    const hit = q.find((e) => e.id === id);
    if (!hit) return 0;
    saveQueue(q.filter((e) => e.id !== id));
    return hit.urls.length;
  }

  // 未送信の一覧の「破棄」ボタン。popup の描画タイミングに左右されないよう、document で一度だけ受ける。
  document.addEventListener(
    'click',
    (ev) => {
      const btn = ev.target?.closest?.(`#${QUEUE_LIST_ID} [data-gm-act="drop"]`);
      if (!btn) return;
      const n = dropQueued(btn.dataset.id);
      const list = btn.closest(`#${QUEUE_LIST_ID}`);
      btn.closest('li')?.remove();
      if (list && !list.querySelector('[data-gm-act="drop"]'))
        list.outerHTML = '<p class="text-sm text-slate-400">未送信の URL はありません</p>';
      if (n) notify(`未送信の URL ${n} 件を破棄しました`, 'success');
    },
    true,
  );

  // 未送信の一覧。GoFile の画面部品が無いときは confirm で送り直すかだけを聞く。
  function openQueue() {
    const q = loadQueue();
    if (!q.length) return notify('未送信の URL はありません', 'success');
    const count = queueUrlCount(q);
    if (!ui.popup) {
      if (confirm(`GoFile → JD2: 未送信の URL が ${count} 件あります。JDownloader 2 へ送り直しますか？`)) resendQueue();
      return;
    }
    const SHOW = 5;
    const rows = q
      .map((e) => {
        const meta = [
          new Date(e.at).toLocaleString('ja-JP'),
          `保存先: ${e.dir || 'JD2 の既定'}`,
          e.autoStart ? '自動で開始' : 'リンクグラバーで止める',
          ...(e.password ? ['パスワードあり'] : []),
          ...(e.passwordExpired ? ['パスワードは 24 時間たったので消しました'] : []),
          ...(e.failed ? [`送れなかった理由: ${e.failed.message}（自動では送り直しません）`] : []),
        ];
        const urls = e.urls
          .slice(0, SHOW)
          .map((u) => `<li class="truncate">${escapeHtml(u)}</li>`)
          .join('');
        const more = e.urls.length > SHOW ? `<li class="text-slate-500">ほか ${e.urls.length - SHOW} 件</li>` : '';
        return `<li class="space-y-1">
                  <div class="flex items-start gap-2">
                    <div class="flex-1 text-xs text-slate-400">${escapeHtml(meta.join(' ・ '))}</div>
                    <button type="button" data-gm-act="drop" data-id="${escapeHtml(e.id)}"
                            class="btn-secondary shrink-0 rounded-lg px-2 py-0.5 text-xs">破棄</button>
                  </div>
                  <ul class="font-mono text-xs text-slate-300">${urls}${more}</ul></li>`;
      })
      .join('');
    ui.popup.open({
      title: `未送信の URL（${count} 件）`,
      size: '2xl',
      content: `<p class="mb-3 text-sm text-slate-400">JDownloader 2 に接続できなかったときの送信です。JD2 を起動してから送り直してください。</p>
                <ul id="${QUEUE_LIST_ID}" class="space-y-3">${rows}</ul>`,
      actions: [
        {
          label: 'すべて破棄',
          variant: 'danger',
          // 件数は押したときに数え直す（一覧で 1 件ずつ破棄したあとかもしれない）
          onClick: () => {
            const n = queueUrlCount();
            if (!n) return;
            if (!confirm(`未送信の URL ${n} 件をすべて破棄しますか？`)) return false;
            discardQueue();
          },
        },
        { label: '閉じる', variant: 'ghost' },
        {
          label: '送り直す',
          variant: 'primary',
          // 送信中なら閉じずに残す（少し待ってからもう一度押せるように）
          onClick: () => {
            if (busy()) return false;
            void resendQueue();
          },
        },
      ],
    });
  }

  // 別のタブで未送信が増減したときも、ツールバーの表示を合わせ、自動の送り直しを始める
  if (typeof GM_addValueChangeListener === 'function') {
    GM_addValueChangeListener(QUEUE_KEY, (_name, _old, _new, remote) => {
      if (!remote) return;
      onQueueChange();
      scheduleAutoResend();
    });
  }

  // 期限を過ぎたパスワードを、一覧を開かなくても消しておく
  loadQueue();
  scheduleAutoResend(RESEND_FIRST);

  // ---------------------------------------------------------------------------
  // 送り方の入力欄（保存先・開始方法・タブを閉じるか）。URL 指定と「保存先などを選んで送る」で使う。
  // ---------------------------------------------------------------------------
  function sendOptionsHtml({ withCloseTab }) {
    const dirs = dirsSetting();
    const options = [...dirs.map((d) => [d, d]), ['', 'JD2 の既定の保存先']]
      .map(([v, l], i) => `<option value="${escapeHtml(v)}" ${i === 0 ? 'selected' : ''}>${escapeHtml(l)}</option>`)
      .join('');
    return `
      <div>
        <label for="gm-send-dir" class="mb-1.5 block text-xs font-medium text-slate-400">保存先フォルダ</label>
        <select id="gm-send-dir" name="dir" class="input">${options}</select>
        ${dirs.length ? '' : '<p class="mt-1 text-xs text-slate-500">保存先は ⚙ の設定で複数登録できます</p>'}
      </div>
      <label class="flex items-center gap-2 text-sm text-slate-300">
        <input name="autoStart" type="checkbox" ${autoStartSetting() ? 'checked' : ''}>
        リンクグラバーを経由せずダウンロードを開始する
      </label>
      ${
        withCloseTab
          ? `<label class="flex items-center gap-2 text-sm text-slate-300">
               <input name="closeTab" type="checkbox" ${closeTabSetting() ? 'checked' : ''}>
               送れたらこのタブを閉じる（このフォルダ全体・このファイルを送るとき）
             </label>`
          : ''
      }`;
  }

  const readSendOptions = (els) => ({ dir: els.dir?.value ?? '', autoStart: !!els.autoStart?.checked, closeTab: !!els.closeTab?.checked });

  // ---------------------------------------------------------------------------
  // 操作：URL を指定して
  // ---------------------------------------------------------------------------
  function runUrls() {
    if (!ui.popup) {
      const text = prompt(
        'GoFile の URL を貼り付けてください（複数ならスペース区切り。ID だけでも可）\n' +
          '※ GoFile の画面部品を読み込めないため簡易版です。パスワードは渡せません。',
      );
      if (text != null) sendText(text.split(/\s+/).join('\n'));
      return;
    }
    ui.popup.open({
      title: 'URL を指定して JDownloader 2 へ送る',
      size: '2xl',
      content: `
        <form id="${URL_FORM_ID}" class="space-y-4" onsubmit="return false">
          <div>
            <label for="gm-urls" class="mb-1.5 block text-xs font-medium text-slate-400">GoFile の URL（1 行に 1 つ。ID だけでも可。Ctrl+Enter で送る）</label>
            <textarea id="gm-urls" rows="8" class="input font-mono text-sm" style="height:auto"
                      placeholder="https://gofile.io/d/xxxxxx&#10;https://gofile.io/d/yyyyyy"></textarea>
          </div>
          <div>
            <label for="gm-urls-pwd" class="mb-1.5 block text-xs font-medium text-slate-400">パスワード（任意）</label>
            <input id="gm-urls-pwd" type="password" class="input" autocomplete="off" placeholder="JD2 に一緒に渡します">
          </div>
          ${sendOptionsHtml({ withCloseTab: false })}
        </form>`,
      actions: [
        { label: 'キャンセル', variant: 'ghost' },
        {
          label: '送る',
          variant: 'primary',
          // false を返すとポップアップを閉じない（送るものが無いときや、前に送ったものを確かめているときは開いたままにする）
          onClick: (handle) => {
            const els = document.forms[URL_FORM_ID]?.elements;
            if (!els) return notify('入力欄を読み取れませんでした。送っていません', 'error');
            const text = els['gm-urls']?.value ?? '';
            const password = els['gm-urls-pwd']?.value ?? '';
            return sendText(text, { ...readSendOptions(els), password }, { onSent: () => handle?.close() });
          },
        },
      ],
    });
    setTimeout(() => document.getElementById('gm-urls')?.focus(), 50);
  }

  // ---------------------------------------------------------------------------
  // 設定画面
  // ---------------------------------------------------------------------------
  async function testConnection(value) {
    const url = normalizeJdUrl(value);
    if (!url) return { ok: false, message: `接続失敗: ${INVALID_JD_URL}` };
    try {
      const ver = await jdCheck(url);
      return { ok: true, message: `接続成功: JDownloader 2${ver ? `（ビルド ${ver}）` : ''}` };
    } catch (e) {
      return { ok: false, message: `接続失敗: ${e.message}` };
    }
  }

  // 接続テストボタン。popup の描画タイミングに左右されないよう、document で一度だけ受ける。
  document.addEventListener(
    'click',
    async (ev) => {
      const btn = ev.target?.closest?.(`#${FORM_ID} [data-gm-act="test"]`);
      if (!btn || btn.disabled) return;
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = '確認中…';
      try {
        const { ok, message } = await testConnection(btn.form?.elements.jdUrl?.value.trim());
        notify(message, ok ? 'success' : 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    },
    true,
  );

  // ポップアップをキーボードで確定する。
  //   GoFile の popup の確定ボタン（actions）は onClick にしか処理を持たないので、
  //   入力欄から祖先をたどってそのボタンを探し、クリックする。
  //   設定画面: テキスト欄で Enter → 保存 / URL 指定: URL 欄で Ctrl+Enter、パスワード欄で Enter → 送る
  function clickPopupAction(fromEl, label) {
    for (let el = fromEl.parentElement; el && el !== document.body; el = el.parentElement) {
      const btn = [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
      if (btn) return btn.click();
    }
  }

  document.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key !== 'Enter' || ev.isComposing) return;
      const t = ev.target;
      let label = null;
      if (t?.closest?.(`#${FORM_ID}`) && t.tagName === 'INPUT' && t.type === 'text') label = '保存';
      else if (t?.id === 'gm-urls' && (ev.ctrlKey || ev.metaKey)) label = '送る';
      else if (t?.id === 'gm-urls-pwd') label = '送る';
      if (!label) return;
      ev.preventDefault();
      clickPopupAction(t, label);
    },
    true,
  );

  async function openSettingsFallback() {
    const input = prompt("JDownloader 2 の Click'n'Load アドレス（簡易版の設定画面です）", jdUrlSetting());
    if (input == null) return;
    const jdUrl = normalizeJdUrl(input);
    if (!jdUrl) return notify(`${INVALID_JD_URL}。保存していません`, 'error');
    const dirs = prompt('保存先フォルダ（複数なら | で区切る。先頭が既定。空欄なら JD2 の既定の保存先）', dirsSetting().join(' | '));
    if (dirs == null) return;
    const autoStart = confirm(
      '送ったらリンクグラバーを経由せずダウンロードを開始しますか？\n（OK = 開始する / キャンセル = リンクグラバーで止める）',
    );
    // タブを閉じる・自動の送り直し・前に送ったものの確認は、簡易版では変えない（今の値のまま）
    saveSettings({ jdUrl, autoStart, dirs, closeTab: closeTabSetting(), autoResend: autoResendSetting(), warnDup: warnDupSetting() });
    const { ok, message } = await testConnection(jdUrlSetting());
    notify(`設定を保存しました。${message}`, ok ? 'success' : 'error');
  }

  function openSettings() {
    if (!ui.popup) return openSettingsFallback();
    ui.popup.open({
      title: 'GoFile → JD2 設定',
      size: 'lg',
      content: `
        <form id="${FORM_ID}" class="space-y-4" onsubmit="return false">
          <div>
            <label for="gm-jdUrl" class="mb-1.5 block text-xs font-medium text-slate-400">JDownloader 2 の Click'n'Load アドレス</label>
            <input id="gm-jdUrl" name="jdUrl" type="text" class="input" autocomplete="off"
                   value="${escapeHtml(jdUrlSetting())}" placeholder="${DEFAULT_JD_URL}">
            <p class="mt-1 text-xs text-slate-500">JD2 の初期値は ${DEFAULT_JD_URL}（http:// は省略可）</p>
          </div>
          <div>
            <label for="gm-dirs" class="mb-1.5 block text-xs font-medium text-slate-400">保存先フォルダ（1 行に 1 つ。1 行目が既定）</label>
            <textarea id="gm-dirs" name="dirs" rows="3" class="input font-mono text-sm" style="height:auto"
                      placeholder="例: D:\\Downloads\\GoFile">${escapeHtml(dirsSetting().join('\n'))}</textarea>
            <p class="mt-1 text-xs text-slate-500">空欄なら JD2 の既定の保存先。JD2 が動いている PC 上のフォルダを絶対パスで指定します。中には GoFile のフォルダ名ごとにフォルダを作ります。2 つ目からは「保存先などを選んで送る…」で選べます</p>
          </div>
          <label class="flex items-center gap-2 text-sm text-slate-300">
            <input name="autoStart" type="checkbox" ${autoStartSetting() ? 'checked' : ''}>
            送ったらリンクグラバーを経由せずダウンロードを開始する
          </label>
          <label class="flex items-center gap-2 text-sm text-slate-300">
            <input name="closeTab" type="checkbox" ${closeTabSetting() ? 'checked' : ''}>
            「このフォルダ全体」「このファイル」で送れたらタブを閉じる
          </label>
          <label class="flex items-center gap-2 text-sm text-slate-300">
            <input name="autoResend" type="checkbox" ${autoResendSetting() ? 'checked' : ''}>
            JD2 が起動したら未送信を自動で送り直す
          </label>
          <label class="flex items-center gap-2 text-sm text-slate-300">
            <input name="warnDup" type="checkbox" ${warnDupSetting() ? 'checked' : ''}>
            前に送ったものを送るときは確かめる
          </label>
          <button type="button" data-gm-act="test" class="w-full rounded-lg border border-sky-500/70 px-3 py-2 text-sky-400 hover:bg-white/5">接続テスト</button>
        </form>`,
      actions: [
        { label: 'キャンセル', variant: 'ghost' },
        {
          label: '保存',
          variant: 'primary',
          // false を返すとポップアップを閉じない（アドレスが正しくないときは開いたままにする）
          onClick: () => {
            const els = document.forms[FORM_ID]?.elements;
            if (!els) return notify('設定画面の入力欄を読み取れませんでした。保存していません', 'error');
            const jdUrl = normalizeJdUrl(els.jdUrl.value);
            if (!jdUrl) {
              notify(INVALID_JD_URL, 'error');
              return false;
            }
            saveSettings({
              jdUrl,
              autoStart: els.autoStart.checked,
              dirs: els.dirs.value,
              closeTab: els.closeTab.checked,
              autoResend: els.autoResend?.checked,
              warnDup: els.warnDup?.checked,
            });
            notify('設定を保存しました', 'success');
          },
        },
      ],
    });
  }

  // ---------------------------------------------------------------------------
  // 自己診断：GoFile の部品と JD2 への接続を 1 つずつ確かめて一覧にする
  //   GoFile の更新で動かなくなったとき、どこを直せばいいかを見るためのもの。
  //   GoFile の画面部品が読めなくても出せるよう、表示は素の DOM で作る。
  // ---------------------------------------------------------------------------
  let startError = null; // start() が失敗した理由（boot で入れる）
  const DIAG_ID = 'gm-jd-diag';

  // 結果は { name, level: 'ok' | 'warn' | 'ng' | 'info', detail }。
  //   ng: GoFile の仕様変更が疑われる / warn: 状況しだいで正常なこともある / info: 確かめなかった理由
  function diagnosePage() {
    const rows = [];
    const row = (name, level, detail) => rows.push({ name, level, detail });
    const onContentPage = CONTENT_PATH_RE.test(location.pathname);

    if (ui.toast) row('画面部品（/js/ui/menu.js・popup.js・toast.js）', 'ok', '読み込めた');
    else if (startError) row('画面部品（/js/ui/menu.js・popup.js・toast.js）', 'ng', startError);
    else row('画面部品（/js/ui/menu.js・popup.js・toast.js）', 'warn', 'まだ読み込み中（少し待ってからもう一度）');

    if (!onContentPage) {
      row('ページの中身', 'info', 'フォルダかファイルのページ（/d/…）で開くと、ファイル管理部分も確かめます');
      return rows;
    }

    row(
      'FileManager の捕捉（loadSeq）',
      fm ? 'ok' : 'ng',
      fm
        ? '捕捉できた'
        : recaptureTried
          ? '描き直させても捕捉できない（コンストラクタが loadSeq を代入しなくなった？）'
          : '捕捉できない（ファイル管理部分が出るのを待っている、またはコンストラクタが loadSeq を代入しなくなった？）',
    );
    if (!fm) return rows;

    const st = fm.state;
    const hasStatus = !!st && 'status' in st;
    row('state.status', hasStatus ? (st.status === 'ready' ? 'ok' : 'warn') : 'ng', hasStatus ? `"${st.status}"` : 'state.status がない');
    row('ファイル管理部分（#fm-root）', gofile.hasFileManagerRoot() ? 'ok' : 'ng', gofile.hasFileManagerRoot() ? 'ある' : '見つからない');

    const bar = gofile.barState();
    if (bar.ready) row('ツールバーを置く場所', 'ok', bar.fileView ? '#fm-root（単一ファイル）' : '#fm-toolbar（フォルダ）');
    else
      row('ツールバーを置く場所', bar.problem ? 'ng' : 'warn', bar.problem ?? 'まだ準備ができていない（読み込み中・パスワード待ちなど）');

    if (!gofile.isLoaded()) {
      row('フォルダ情報（state.folder）', 'warn', 'まだ読めていない（読み込み中・パスワード待ちなら正常）');
      return rows;
    }
    row('フォルダ情報（state.folder）', 'ok', '読めた');

    const code = gofile.folderCode();
    row('フォルダのコード（folder.code / params.contentId）', code ? 'ok' : 'ng', code ?? '分からない（「このフォルダ全体」が送れない）');

    if (!st.fileView) {
      const list = gofile.children();
      const bad = list.filter((c) => !c?.id || !c?.type);
      if (!list.length) row('一覧の項目（folder.children / contents / items）', 'warn', '0 件（空のフォルダなら正常）');
      else if (bad.length)
        row('一覧の項目（folder.children / contents / items）', 'ng', `${list.length} 件中 ${bad.length} 件に id か type がない`);
      else row('一覧の項目（folder.children / contents / items）', 'ok', `${list.length} 件`);

      const folders = list.filter((c) => c?.type === 'folder');
      if (folders.length) {
        const noCode = folders.filter((c) => !c.code).length;
        row(
          'サブフォルダのコード（項目の code）',
          noCode ? 'ng' : 'ok',
          noCode ? `${folders.length} 件中 ${noCode} 件にない` : `${folders.length} 件ともある`,
        );
      }

      const sel = st.selection;
      const selOk = sel instanceof Set || (sel && typeof sel.size === 'number' && typeof sel[Symbol.iterator] === 'function');
      row('選択（state.selection）', selOk ? 'ok' : 'ng', selOk ? `${sel.size} 件を選択中` : 'Set ではない（選択が数えられない）');
    }

    const pw = st.folder?.password;
    if (pw === undefined) row('パスワードの印（folder.password）', 'warn', 'ない（パスワード付きでなければ正常なこともある）');
    else row('パスワードの印（folder.password）', 'ok', pw === true ? 'パスワード付き' : `${pw}`);
    const ids = gofile.folderIds().filter(Boolean);
    row('パスワードを探す ID', ids.length ? 'ok' : 'warn', ids.length ? `${new Set(ids).size} 個` : 'ない（パスワードを JD2 に渡せない）');

    return rows;
  }

  async function diagnoseJd2() {
    const name = `JDownloader 2（${jdBase()}）`;
    try {
      const v = await jdCheck();
      return { name, level: 'ok', detail: v ? `応答あり（${v}）` : '応答あり' };
    } catch (e) {
      return { name, level: 'ng', detail: e?.message || String(e) };
    }
  }

  const DIAG_MARK = { ok: '✔', warn: '△', ng: '✖', info: '・' };
  const DIAG_COLOR = { ok: '#86efac', warn: '#fcd34d', ng: '#fca5a5', info: '#cbd5e1' };
  const diagText = (rows) =>
    [
      `GoFile → JD2 v${typeof GM_info !== 'undefined' ? GM_info.script?.version : '?'} 自己診断（${location.href}）`,
      ...rows.map((r) => `${DIAG_MARK[r.level]} ${r.name}: ${r.detail}`),
    ].join('\n');

  function showDiagnosis(rows) {
    document.getElementById(DIAG_ID)?.remove();
    const ng = rows.filter((r) => r.level === 'ng').length;
    const box = document.createElement('div');
    box.id = DIAG_ID;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'GoFile → JD2 の自己診断');
    box.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:520px;max-height:80vh;overflow:auto;padding:12px 14px;' +
      `border-radius:12px;background:#0f172a;border:1px solid ${ng ? '#f87171' : '#334155'};color:#e2e8f0;` +
      'font:13px/1.6 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4)';
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:600;margin-bottom:6px;padding-right:20px';
    title.textContent = ng
      ? `GoFile → JD2 の自己診断：おかしいところが ${ng} つ`
      : 'GoFile → JD2 の自己診断：おかしいところは見つかりませんでした';
    const list = document.createElement('div');
    for (const r of rows) {
      const line = document.createElement('div');
      line.style.cssText = 'display:flex;gap:6px;word-break:break-all';
      const mark = document.createElement('span');
      mark.style.cssText = `color:${DIAG_COLOR[r.level]};flex:none`;
      mark.textContent = DIAG_MARK[r.level];
      const text = document.createElement('span');
      text.textContent = `${r.name}：${r.detail}`;
      line.append(mark, text);
      list.appendChild(line);
    }
    const note = document.createElement('div');
    note.style.cssText = 'margin-top:6px;color:#94a3b8;font-size:12px';
    note.textContent = '✖ を直すときは README の「GoFile への依存点」を見てください。△ は読み込み中や空のフォルダでも出ます。';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = '結果をコピー';
    copy.style.cssText =
      'margin-top:8px;padding:4px 10px;border-radius:8px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;cursor:pointer';
    copy.onclick = () =>
      navigator.clipboard.writeText(diagText(rows)).then(
        () => (copy.textContent = 'コピーしました'),
        () => (copy.textContent = 'コピーできませんでした'),
      );
    const close = document.createElement('button');
    close.textContent = '×';
    close.title = '閉じる';
    close.setAttribute('aria-label', '閉じる');
    close.style.cssText = 'position:absolute;top:6px;right:10px;background:none;border:0;color:#e2e8f0;font-size:18px;cursor:pointer';
    close.onclick = () => box.remove();
    box.append(title, list, note, copy, close);
    document.body.appendChild(box);
    close.focus();
  }

  // 自己診断の一覧は Esc でも閉じる。開いている間の Esc はこれだけに使い、GoFile（選択の解除やポップアップを閉じる）には渡さない。
  document.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key !== 'Escape' || ev.isComposing) return;
      const box = document.getElementById(DIAG_ID);
      if (!box) return;
      ev.preventDefault();
      ev.stopPropagation();
      box.remove();
    },
    true,
  );

  async function runDiagnosis() {
    const rows = diagnosePage();
    rows.push(await diagnoseJd2());
    console.log(LOG, diagText(rows));
    document.body ? showDiagnosis(rows) : alert(diagText(rows));
  }

  // Tampermonkey のメニューからも呼べるようにする（フォルダページ以外でも、GoFile の画面部品を読めなくても使える）
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('URL を指定して JDownloader 2 へ送る', runUrls);
    GM_registerMenuCommand('未送信の URL を送り直す', openQueue);
    GM_registerMenuCommand('送信履歴', openHistory);
    GM_registerMenuCommand('設定', openSettings);
    GM_registerMenuCommand('自己診断（GoFile の部品と JD2 への接続を確かめる）', runDiagnosis);
  }

  // ---------------------------------------------------------------------------
  // 本体（GoFile の UI モジュールを読み込んでから動く）
  // ---------------------------------------------------------------------------
  async function start() {
    const mod = (p) =>
      import(new URL(p, location.origin).href).catch((e) => {
        throw new Error(`${p} を読み込めません (${e.message})`);
      });
    const [{ openMenu }, { popup }, { toast }] = await Promise.all([mod('/js/ui/menu.js'), mod('/js/ui/popup.js'), mod('/js/ui/toast.js')]);
    const missing = Object.entries({ openMenu, toast, 'popup.open': popup?.open })
      .filter(([, f]) => typeof f !== 'function')
      .map(([k]) => k);
    if (missing.length) throw new Error(`見つからない関数: ${missing.join(', ')}`);
    Object.assign(ui, { openMenu, popup, toast });

    // ---- 操作：表示中のページから ----

    const NOT_LOADED = 'フォルダ情報を読み込めていません。ページを再読み込みしてください。';
    const NO_CODE = 'このページの GoFile のコードが分かりません。GoFile の仕様が変わった可能性があります。';

    // どれも opts（保存先・開始方法・タブを閉じるか）を省くと設定の値で送る。
    // ページでパスワードを入れていれば、それも渡す。前に送ったものなら確かめてから送る（check は sendChecked に渡す）。
    // 送り始めたら true、送らなかったら（知らせを出して）・確かめているときは false を返す。
    const refuse = (message, type) => {
      notify(message, type);
      return false;
    };

    // 単一ファイルのページ：表示中のファイル
    function sendCurrentFile(opts = {}, check) {
      if (!gofile.isLoaded()) return refuse(NOT_LOADED, 'error');
      const url = gofile.currentFileUrl();
      if (!url) return refuse(NO_CODE, 'error');
      return sendChecked([url], { password: pagePassword(), closeTab: closeTabSetting(), ...opts }, check);
    }

    // フォルダのページ：表示中のフォルダ全体
    function sendCurrentFolder(opts = {}, check) {
      if (!gofile.isLoaded()) return refuse(NOT_LOADED, 'error');
      const code = gofile.folderCode();
      if (!code) return refuse(NO_CODE, 'error');
      return sendChecked([gofileUrl(code)], { password: pagePassword(), closeTab: closeTabSetting(), ...opts }, check);
    }

    // フォルダのページ：選択した項目（続けてほかの項目も選ぶことがあるので、タブは閉じない）
    function sendSelected(opts = {}, check) {
      if (!gofile.isLoaded()) return refuse(NOT_LOADED, 'error');
      const entries = gofile.selectedEntries();
      if (!entries.length) return refuse('項目が選択されていません', 'warning');
      const folderCode = gofile.folderCode();
      const urls = entries.map((c) => gofile.entryUrl(c, folderCode)).filter(Boolean);
      if (urls.length < entries.length) notify(`URL が分からない項目 ${entries.length - urls.length} 件は送っていません`, 'warning');
      return urls.length ? sendChecked(urls, { password: pagePassword(), ...opts, closeTab: false }, check) : false;
    }

    // 送るもの・保存先・開始方法・タブを閉じるかを選んで送る
    function openChooser(fileView) {
      const sel = gofile.selectionCount();
      const targets = fileView
        ? [['file', 'このファイル', false]]
        : [
            ['selected', `選択した項目（${sel}）`, !sel],
            ['folder', 'このフォルダ全体', false],
          ];
      const initial = fileView ? 'file' : sel ? 'selected' : 'folder';
      const radios = targets
        .map(
          ([v, l, disabled]) => `<label class="flex items-center gap-2 text-sm ${disabled ? 'text-slate-500' : 'text-slate-300'}">
             <input type="radio" name="target" value="${v}" ${v === initial ? 'checked' : ''} ${disabled ? 'disabled' : ''}> ${escapeHtml(l)}
           </label>`,
        )
        .join('');
      const password = pagePassword();
      ui.popup.open({
        title: '保存先などを選んで JDownloader 2 へ送る',
        size: 'lg',
        content: `
          <form id="${CHOOSE_FORM_ID}" class="space-y-4" onsubmit="return false">
            <div class="space-y-1">
              <div class="mb-1.5 text-xs font-medium text-slate-400">送るもの</div>
              ${radios}
              ${password ? '<p class="mt-1 text-xs text-slate-500">このページで入れたパスワードも一緒に渡します</p>' : ''}
            </div>
            ${sendOptionsHtml({ withCloseTab: true })}
          </form>`,
        actions: [
          { label: 'キャンセル', variant: 'ghost' },
          {
            label: '送る',
            variant: 'primary',
            // 送れなかったとき（送信中・選択が外れた・読み込み前など）は閉じずに残す
            //   （選んだ保存先などをやり直さずに、送るものを選び直したり少し待って押し直したりできるように）
            onClick: (handle) => {
              if (busy()) return false;
              const els = document.forms[CHOOSE_FORM_ID]?.elements;
              if (!els) return notify('入力欄を読み取れませんでした。送っていません', 'error');
              const opts = readSendOptions(els);
              const action = { file: sendCurrentFile, folder: sendCurrentFolder, selected: sendSelected }[els.target?.value];
              if (!action) return refuse('送るものを選んでください', 'warning');
              // 前に送ったものを確かめたうえで送ったら、このポップアップも閉じる
              return action(opts, { onSent: () => handle?.close() });
            },
          },
        ],
      });
    }

    // ---- ツールバー ----

    const ICON = {
      send: '<svg xmlns="http://www.w3.org/2000/svg" class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17V3"/><path d="m6 11 6 6 6-6"/><path d="M19 21H5"/></svg>',
      gear: '<svg xmlns="http://www.w3.org/2000/svg" class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><circle cx="12" cy="12" r="4"/></svg>',
    };

    function iconButton(icon, label, onClick, withText) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = withText ? 'btn-secondary flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm' : 'icon-btn';
      b.title = label;
      b.setAttribute('aria-label', label);
      b.innerHTML = withText ? `${icon}<span>${escapeHtml(label)}</span>` : icon;
      b.addEventListener('click', onClick);
      return b;
    }

    function buildBar(fileView) {
      const bar = document.createElement('div');
      bar.id = BAR_ID;
      bar.className = 'panel mb-3 px-2 py-1.5 shadow-lg shadow-black/20';
      if (fileView) bar.classList.add('mx-auto', 'max-w-3xl');
      const row = document.createElement('div');
      row.className = 'flex items-center gap-1.5';

      const title = document.createElement('span');
      title.className = 'px-1 text-sm text-slate-400';
      title.textContent = 'GoFile → JD2';
      const spacer = document.createElement('span');
      spacer.className = 'flex-1';

      // 表示中のフォルダ（ファイル）を前に送っていれば出す。中身は updateSentBadge で合わせる。
      const sent = document.createElement('span');
      sent.id = SENT_ID;
      sent.className = 'whitespace-nowrap px-1 text-xs text-emerald-400';

      // 未送信の URL があるときだけ出す。件数は updatePending で合わせる。
      const pending = document.createElement('button');
      pending.type = 'button';
      pending.id = PENDING_ID;
      pending.className = 'btn-secondary rounded-lg px-2.5 py-1.5 text-sm text-amber-400';
      pending.title = 'JDownloader 2 に接続できず、まだ送れていない URL';
      pending.addEventListener('click', openQueue);

      const sendButton = iconButton(
        ICON.send,
        'JD2 へ送る',
        (ev) => {
          const sel = gofile.selectionCount();
          const left = queueUrlCount();
          ui.openMenu({
            anchor: ev.currentTarget,
            placement: 'bottom-end',
            items: () => [
              { type: 'label', label: 'JDownloader 2 へ送る' },
              ...(fileView
                ? [{ label: 'このファイル', icon: 'file', onClick: () => void sendCurrentFile() }]
                : [
                    {
                      label: `選択した項目${sel ? `（${sel}）` : ''}`,
                      icon: 'square-check-big',
                      disabled: !sel,
                      onClick: () => void sendSelected(),
                    },
                    { label: 'このフォルダ全体', icon: 'folder-tree', onClick: () => void sendCurrentFolder() },
                  ]),
              { label: 'URL を指定して…', icon: 'link', onClick: () => runUrls() },
              { type: 'separator' },
              { label: '保存先などを選んで送る…', icon: 'folder-cog', onClick: () => openChooser(fileView) },
              ...(left ? [{ label: `未送信の URL（${left}）…`, icon: 'rotate-cw', onClick: () => openQueue() }] : []),
              { label: '送信履歴…', icon: 'history', onClick: () => openHistory() },
            ],
          });
        },
        true,
      );

      row.append(title, sent, spacer, pending, sendButton, iconButton(ICON.gear, '設定', openSettings));
      bar.appendChild(row);
      updatePending(pending);
      updateSentBadge(sent, fileView);
      return bar;
    }

    // 送信済みの表示。mountBar から DOM が変わるたびに呼ばれるので、表示中の URL と履歴が変わったときだけ作り直す。
    function updateSentBadge(el = document.getElementById(SENT_ID), fileView = gofile.isFileView()) {
      if (!el) return;
      const code = gofile.folderCode();
      const url = fileView ? gofile.currentFileUrl() : code ? gofileUrl(code) : null;
      const key = `${url}|${historyRev}`;
      if (el.dataset.key === key) return;
      el.dataset.key = key;
      const hit = url ? priorSends([url])[0] : null;
      el.style.display = hit ? '' : 'none';
      el.textContent = !hit
        ? ''
        : hit.why === 'files'
          ? `一部送信済み（ファイル ${hit.count} 件・${ago(hit.at)}）`
          : `送信済み（${hit.why === 'folder' ? 'フォルダごと・' : ''}${ago(hit.at)}）`;
      el.title = !hit
        ? ''
        : hit.why === 'files'
          ? 'このフォルダの中のファイルを JDownloader 2 へ送ったことがあります'
          : hit.why === 'folder'
            ? 'このファイルを含むフォルダ全体を JDownloader 2 へ送ったことがあります'
            : 'JDownloader 2 へ送ったことがあります';
    }
    onHistoryChange = () => updateSentBadge();

    function updatePending(el = document.getElementById(PENDING_ID)) {
      if (!el) return;
      const n = queueUrlCount();
      el.style.display = n ? '' : 'none'; // GoFile のボタンのクラスが display を決めるので hidden 属性は効かない
      el.textContent = `未送信 ${n}`;
    }
    onQueueChange = () => updatePending();

    // GoFile のファイル管理部分があるのに、一定時間たってもツールバーを置けず、
    // その理由が仕様変更らしいときに警告する
    let hookTimer = null;
    let hookWarned = false;
    function watchHook() {
      if (hookWarned || hookTimer || document.getElementById(BAR_ID) || !gofile.hasFileManagerRoot()) return;
      hookTimer = setTimeout(() => {
        hookTimer = null;
        if (document.getElementById(BAR_ID) || !gofile.hasFileManagerRoot()) return;
        const { problem } = gofile.barState();
        if (!problem) return;
        hookWarned = true;
        showBanner(
          'ツールバーを表示できません',
          `GoFile の仕様が変わった可能性があります（${problem}）。Tampermonkey のメニューの「URL を指定して JDownloader 2 へ送る」は使えます。どの部品が読めないかは、メニューの「自己診断」で一覧にできます。`,
        );
      }, 10000);
    }

    function mountBar() {
      gofile.recapture();
      watchHook();
      const existing = document.getElementById(BAR_ID);
      const s = gofile.barState();
      if (!s.ready) {
        existing?.remove();
        return;
      }
      if (existing && existing.dataset.view === String(s.fileView)) return updateSentBadge(undefined, s.fileView);
      existing?.remove();
      const bar = buildBar(s.fileView);
      bar.dataset.view = String(s.fileView);
      s.fileView ? s.target.prepend(bar) : s.target.insertAdjacentElement('beforebegin', bar);
    }

    // DOM の変更はページ全体で頻繁に起きるので、mountBar は 1 フレームに 1 回にまとめる
    let mountQueued = false;
    const scheduleMount = () => {
      if (mountQueued) return;
      mountQueued = true;
      requestAnimationFrame(() => {
        mountQueued = false;
        mountBar();
      });
    };

    new MutationObserver(scheduleMount).observe(document.documentElement, { childList: true, subtree: true });
    mountBar();
  }

  // 拡張機能 Gofile JD2 Manager（v0.11.0 以降）が入っているときは、ツールバーはそちらが出すので、このスクリプトは動かない
  //   （二重にツールバーを出さない・未送信を二重に送り直さない）。拡張機能のブリッジが <html> に付ける印を見る
  const boot = () => {
    if (extensionPresent()) {
      cancelAutoResend();
      showBanner(
        'このスクリプトは使われていません',
        '拡張機能「Gofile JD2 Manager」に同じ機能が入っているので、ツールバーはそちらが出します。Tampermonkey / Violentmonkey から「GoFile → JD2」を削除してください。',
      );
      return;
    }
    start()
      .then(() => {
        if (GM_getValue(MOVED_KEY)) return;
        GM_setValue(MOVED_KEY, Date.now());
        notify(MOVED_MESSAGE, 'warning');
      })
      .catch((e) => {
        startError = e?.message || String(e);
        showBanner(
          '起動できませんでした',
          `GoFile の仕様が変わった可能性があります。Tampermonkey のメニューから簡易版の「URL を指定して JDownloader 2 へ送る」と「設定」は使えます。どの部品が読めないかは、メニューの「自己診断」で一覧にできます。詳細: ${startError}`,
        );
      });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
