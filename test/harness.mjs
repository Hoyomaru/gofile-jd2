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

/**
 * @param {object} opts
 * @param {object} [opts.values]   GM_getValue の初期値
 * @param {boolean} [opts.withUi]  GoFile の画面部品を読み込めるようにする（false なら簡易版）
 * @param {(req, i) => void} [opts.respond]  GM_xmlhttpRequest への応答。省略すると 200 を返す
 */
export async function load({ values = {}, withUi = true, respond } = {}) {
  const store = structuredClone(values);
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

  globalThis.__gofileUi = {
    openMenu: noop,
    popupOpen: (o) => popups.push(o),
    toast: (message, o) => notices.push({ message, type: o?.type }),
  };

  const ctx = {
    console: { log: noop, warn: noop, error: noop },
    GM_getValue: (k) => store[k],
    GM_setValue: (k, v) => (store[k] = v),
    GM_registerMenuCommand: (name, fn) => (menu[name] = fn),
    GM_addValueChangeListener: noop,
    GM_xmlhttpRequest: (req) => {
      requests.push(req);
      (respond ?? ((r) => r.onload({ status: 200, responseText: '' })))(req, requests.length - 1);
    },
    location: { href: 'https://gofile.io/d/abc', origin: 'https://gofile.io', pathname: '/d/abc', hash: '' },
    document: {
      readyState: 'complete',
      addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
      body: null,
      forms,
      documentElement: {},
      getElementById: (id) => elements[id] ?? null,
      querySelector: () => null,
    },
    window: { postMessage: noop, close: noop },
    MutationObserver: class {
      observe() {}
    },
    requestAnimationFrame: noop,
    prompt: () => promptAnswer,
    alert: (message) => notices.push({ message, type: 'alert' }),
    confirm: () => confirmAnswer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    Promise,
  };
  ctx.unsafeWindow = { Object };

  const script = new vm.Script(src, {
    filename: 'gofile-jd2.user.js',
    importModuleDynamically: (spec) => {
      const name = spec.match(/\/js\/ui\/(menu|popup|toast)\.js$/)?.[1];
      if (!withUi || !name) throw new Error(`読み込めません: ${spec}`);
      return uiModule(name);
    },
  });
  script.runInNewContext(ctx);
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
    tick: async (n = 5) => {
      for (let i = 0; i < n; i++) await tick();
    },
    // document に届いたことにしてイベントを渡す（ev は target・key などを持つ偽物でよい）
    fire: async (type, ev) => {
      for (const fn of listeners[type] ?? []) await fn({ preventDefault: noop, stopPropagation: noop, ...ev });
    },
    setPrompt: (v) => (promptAnswer = v),
    setConfirm: (v) => (confirmAnswer = v),
    // メニューの「URL を指定して…」を開く
    openUrlForm: () => menu['URL を指定して JDownloader 2 へ送る'](),
  };
}

// popup.open に渡された actions から、ラベルでボタンを探して押す。onClick の戻り値を返す。
export function clickAction(popup, label) {
  const a = popup.actions.find((x) => x.label === label);
  if (!a) throw new Error(`ボタンがありません: ${label}`);
  return a.onClick?.();
}
