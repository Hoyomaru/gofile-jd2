// ユーザースクリプトを node:vm の中で動かすための台。
//   GM_* ・ブラウザの API ・GoFile の画面部品（/js/ui/*.js）を差し替え、
//   JD2 への通信（GM_xmlhttpRequest）は外へ出さずに記録する。
import vm from 'node:vm';
import fs from 'node:fs';

const SRC_PATH = new URL('../gofile-jd2.user.js', import.meta.url);
const src = fs.readFileSync(SRC_PATH, 'utf8');

const tick = () => new Promise((r) => setTimeout(r, 0));

// GoFile の画面部品の代わり。main のコンテキストの data: モジュールとして作り、
// 中身は globalThis.__gofileUi（テストごとに差し替える）へ回す。
const uiModules = {};
async function uiModule(name) {
  uiModules[name] ??= await import(
    `data:text/javascript,${encodeURIComponent(
      {
        menu: 'export const openMenu = (o) => globalThis.__gofileUi.openMenu(o);',
        popup: 'export const popup = { open: (o) => globalThis.__gofileUi.popupOpen(o) };',
        toast: 'export const toast = (m, o) => globalThis.__gofileUi.toast(m, o);',
      }[name],
    )}`
  );
  return uiModules[name];
}

// ツールバーを作るのに足りるだけの偽の要素
function fakeElement(tag) {
  const e = {
    tagName: String(tag).toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    isConnected: true,
    children: [],
    listeners: {},
    attrs: {},
    dataset: {},
    style: {},
    classList: { add: (...c) => (e.className += ` ${c.join(' ')}`) },
    setAttribute: (k, v) => (e.attrs[k] = String(v)),
    addEventListener: (type, fn) => (e.listeners[type] ??= []).push(fn),
    append: (...c) => e.children.push(...c),
    appendChild: (c) => (e.children.push(c), c),
    prepend: (c) => e.children.unshift(c),
    insertAdjacentElement: (_pos, c) => (e.inserted = c),
    remove: () => (e.removed = true),
    focus: () => {},
  };
  return e;
}

const findElement = (root, pred) => {
  if (!root) return null;
  if (pred(root)) return root;
  for (const c of [...(root.children ?? []), root.inserted].filter(Boolean)) {
    const hit = findElement(c, pred);
    if (hit) return hit;
  }
  return null;
};

/**
 * @param {object} opts
 * @param {object} [opts.values]   GM_getValue の初期値
 * @param {boolean} [opts.withUi]  GoFile の画面部品を読み込めるようにする（false なら簡易版）
 * @param {(req, i) => void} [opts.respond]  GM_xmlhttpRequest への応答。省略すると 200 を返す
 * @param {object} [opts.fileManager]  GoFile の FileManager の代わり（{ state, params }）。
 *   渡すと loadSeq の捕捉を通してスクリプトに拾わせ、#fm-toolbar（単一ファイルなら #fm-root）を用意する
 * @param {boolean|'stuck'} [opts.late]  スクリプトが GoFile より遅れて動いたことにする（FileManager はスクリプトより先に作られていて
 *   捕捉できない）。popstate が来たら GoFile のルーターと同じく FileManager を作り直す。'stuck' なら作り直さない
 * @param {string} [opts.hash]  location.hash
 * @param {boolean|'old'} [opts.withExtension]  拡張機能 Gofile JD2 Manager が入っていることにする（'old' なら v0.11.0 の印）
 */
export async function load({ values = {}, withUi = true, respond, fileManager, late = false, hash = '', withExtension = false } = {}) {
  // 「拡張機能に移りました」の一度だけの知らせは、出したことにしておく（ほかのテストの知らせに混ざらないように）
  const store = structuredClone({ movedNotice: 1, ...values });
  const menu = {};
  const requests = [];
  const notices = []; // { message, type }
  const popups = []; // popup.open に渡されたもの
  const forms = {};
  let promptAnswer = null;
  let confirmAnswer = true;
  const noop = () => {};
  const listeners = {}; // document.addEventListener で受けたもの（type ごと）
  const elements = {}; // document.getElementById が返すもの（テストで入れる）
  const menus = []; // openMenu に渡されたもの

  // GoFile のファイル管理部分（fileManager を渡したときだけ）
  const fmRoot = fakeElement('div');
  const fmToolbar = fakeElement('div');
  const findById = (id) =>
    elements[id] ?? findElement(fmToolbar, (e) => e.id === id && !e.removed) ?? findElement(fmRoot, (e) => e.id === id && !e.removed);

  // 1 秒以上のタイマー（自動の送り直しの間隔・タブを閉じるまでの間など）は動かさずに溜め、runTimers で動かす。
  //   短いもの（タブ間の印の確かめ待ちなど）はすぐ動かす（テストを待たせないため）。
  const timers = [];
  const fakeSetTimeout = (fn, ms = 0) => {
    if (ms >= 1000) {
      const t = { fn, ms };
      timers.push(t);
      return t;
    }
    return setTimeout(fn, 0);
  };
  const fakeClearTimeout = (t) => {
    const i = timers.indexOf(t);
    if (i >= 0) timers.splice(i, 1);
    else clearTimeout(t);
  };
  const valueListeners = {}; // GM_addValueChangeListener で受けたもの（キーごと）
  const observers = []; // MutationObserver のコールバック

  globalThis.__gofileUi = {
    openMenu: (o) => menus.push(o),
    // GoFile の popup.open と同じく handle を返す。close されたら o.closed を立てる
    popupOpen: (o) => {
      popups.push(o);
      o.handle = { close: () => (o.closed = true) };
      return o.handle;
    },
    toast: (message, o) => notices.push({ message, type: o?.type }),
  };

  const ctx = {
    console: { log: noop, warn: noop, error: noop },
    GM_getValue: (k) => store[k],
    GM_setValue: (k, v) => (store[k] = v),
    GM_registerMenuCommand: (name, fn) => (menu[name] = fn),
    GM_addValueChangeListener: (k, fn) => (valueListeners[k] ??= []).push(fn),
    GM_xmlhttpRequest: (req) => {
      requests.push(req);
      (respond ?? ((r) => r.onload({ status: 200, responseText: '' })))(req, requests.length - 1);
    },
    location: { href: `https://gofile.io/d/abc${hash}`, origin: 'https://gofile.io', pathname: '/d/abc', hash },
    document: {
      readyState: 'complete',
      visibilityState: 'visible',
      addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
      body: null,
      forms,
      // withExtension: 拡張機能 Gofile JD2 Manager が入っている（ブリッジの印がある）。'old' なら v0.11.0（Gofile Tab Cleaner）の印
      documentElement: {
        dataset: withExtension === 'old' ? { gofileTabCleanerJd2: '1' } : withExtension ? { gofileJd2Manager: '1' } : {},
      },
      getElementById: (id) => findById(id) ?? null,
      querySelector: (sel) => (fileManager ? ({ '#fm-root': fmRoot, '#fm-toolbar': fmToolbar }[sel] ?? null) : null),
      createElement: fakeElement,
    },
    window: { postMessage: noop, close: noop },
    MutationObserver: class {
      constructor(fn) {
        observers.push(fn);
      }
      observe() {}
    },
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    prompt: () => promptAnswer,
    alert: (message) => notices.push({ message, type: 'alert' }),
    confirm: () => confirmAnswer,
    URL,
    URLSearchParams,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    Promise,
  };
  // ページの window。popstate を受けたら（GoFile のルーターの代わりに）FileManager を作り直す
  const popstates = [];
  let fm = null;
  const createFileManager = () => {
    fm = { root: { isConnected: true }, destroyed: false, params: { contentId: 'abc' }, ...fileManager };
    fm.loadSeq = 0; // GoFile の FileManager のコンストラクタと同じ
  };
  ctx.unsafeWindow = {
    Object,
    history: { state: null },
    PopStateEvent: class {
      constructor(type, init) {
        Object.assign(this, { type }, init);
      }
    },
    dispatchEvent: (ev) => {
      popstates.push(ev);
      if (ev.type === 'popstate' && fileManager && late !== 'stuck') createFileManager();
      return true;
    },
  };

  const script = new vm.Script(src, {
    filename: 'gofile-jd2.user.js',
    importModuleDynamically: (spec) => {
      const name = spec.match(/\/js\/ui\/(menu|popup|toast)\.js$/)?.[1];
      if (!withUi || !name) throw new Error(`読み込めません: ${spec}`);
      return uiModule(name);
    },
  });
  // 遅れて動いたことにするなら、FileManager はスクリプトより先に（セッターが無いうちに）作られている
  if (late && fileManager) {
    fm = { root: { isConnected: true }, destroyed: false, params: { contentId: 'abc' }, ...fileManager, loadSeq: 0 };
  }
  script.runInNewContext(ctx);
  // GoFile の FileManager のコンストラクタと同じく loadSeq を代入して、スクリプトに捕捉させる
  //   （unsafeWindow.Object がこの realm の Object なので、ここで作ったオブジェクトで捕まる）
  if (fileManager && !late) createFileManager();
  for (let i = 0; i < 5; i++) await tick(); // start() の import を待つ

  const sentBodies = () => requests.map((r) => Object.fromEntries(new URLSearchParams(r.data ?? '')));

  return {
    store,
    menu,
    requests,
    notices,
    popups,
    forms,
    elements,
    sentBodies,
    tick: async (n = 20) => {
      for (let i = 0; i < n; i++) await tick();
    },
    // document に届いたことにしてイベントを渡す（ev は target・key などを持つ偽物でよい）
    timers,
    // 溜めたタイマーを（いま溜まっている分だけ）動かす
    runTimers: async () => {
      for (const t of timers.splice(0)) await t.fn();
      for (let i = 0; i < 20; i++) await tick();
    },
    // ページの DOM が変わったことにする（MutationObserver を呼ぶ）
    mutate: async () => {
      for (const fn of observers) fn([]);
      for (let i = 0; i < 20; i++) await tick();
    },
    // ほかのタブが GM の値を書き換えたことにする
    remoteSet: async (k, v) => {
      const old = store[k];
      store[k] = v;
      for (const fn of valueListeners[k] ?? []) await fn(k, old, v, true);
      for (let i = 0; i < 20; i++) await tick();
    },
    fire: async (type, ev) => {
      for (const fn of listeners[type] ?? []) await fn({ preventDefault: noop, stopPropagation: noop, ...ev });
    },
    setPrompt: (v) => (promptAnswer = v),
    setConfirm: (v) => (confirmAnswer = v),
    // メニューの「URL を指定して…」を開く
    openUrlForm: () => menu['URL を指定して JDownloader 2 へ送る'](),
    get fm() {
      return fm;
    },
    popstates,
    // 置かれたツールバー（無ければ null）
    bar: () => findById('gm-jd-bar'),
    // ツールバーの「JD2 へ送る」を押して、メニューの項目（ラベルで始まるもの）を押す。onClick の戻り値を返す
    clickSendMenu: (label) => {
      const btn = findElement(findById('gm-jd-bar'), (e) => e.attrs?.['aria-label'] === 'JD2 へ送る');
      if (!btn) throw new Error('ツールバーの「JD2 へ送る」がありません');
      for (const fn of btn.listeners.click ?? []) fn({ currentTarget: btn });
      const item = menus
        .at(-1)
        .items()
        .find((i) => i.label?.startsWith(label));
      if (!item) throw new Error(`メニューの項目がありません: ${label}`);
      if (item.disabled) return 'disabled';
      return item.onClick();
    },
  };
}

// popup.open に渡された actions から、ラベルでボタンを探して押す。onClick の戻り値を返す。
export function clickAction(popup, label) {
  const a = popup.actions.find((x) => x.label === label);
  if (!a) throw new Error(`ボタンがありません: ${label}`);
  return a.onClick?.(popup.handle);
}
