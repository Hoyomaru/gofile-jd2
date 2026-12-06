// 送信履歴と、前に送ったものを送るときの確認。JD2 への通信は harness が記録するだけで、外へは出さない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, clickAction } from './harness.mjs';

const DAY = 24 * 60 * 60 * 1000;
const h = (url, ago = 0, dir = '') => ({ url, at: Date.now() - ago, dir });
const DUP_TITLE = '前に送ったものが含まれています';

// URL 指定のフォームに入れて「送る」を押す。onClick の戻り値を返す
function submitUrls(t, text, password = '') {
  t.openUrlForm();
  t.forms['gm-jd-urlform'] = { elements: { 'gm-urls': { value: text }, 'gm-urls-pwd': { value: password }, dir: { value: 'D:\\DL' } } };
  return clickAction(t.popups.at(-1), '送る');
}

const folderPage = (selection = []) => ({
  state: {
    status: 'ready',
    fileView: false,
    folderId: 'uuid-abc',
    folder: { id: 'uuid-abc', code: 'abc', type: 'folder', children: { a: { id: 'f1', type: 'file' } } },
    items: [],
    selection: new Set(selection),
  },
});
const filePage = () => ({
  state: { status: 'ready', fileView: true, folderId: 'f1', folder: { id: 'f1', type: 'file' }, items: [], selection: new Set() },
});
const badge = (t) => t.elements['gm-jd-sent'] ?? findBadge(t.bar());
const findBadge = (e) => (!e ? null : e.id === 'gm-jd-sent' ? e : ((e.children ?? []).map(findBadge).find(Boolean) ?? null));

// ---- D1: 履歴に残す ----

test('D1 JD2 が受け付けた URL を、時刻と保存先と一緒に新しい順で履歴に残す', async () => {
  const t = await load({ values: { history: [h('https://gofile.io/d/Old111', DAY)], 'cfg.warnDup': false } });
  submitUrls(t, 'https://gofile.io/d/Aaa111\nhttps://gofile.io/d/Bbb222');
  await t.tick();
  const [a, b, old] = t.store.history;
  assert.deepEqual([a.url, b.url, old.url], ['https://gofile.io/d/Aaa111', 'https://gofile.io/d/Bbb222', 'https://gofile.io/d/Old111']);
  assert.equal(a.dir, 'D:\\DL');
  assert.ok(Date.now() - a.at < 5000);
});

test('D1 同じ URL をまた送ったら、時刻を新しくして先頭に移す（重ねて残さない）', async () => {
  const t = await load({
    values: { history: [h('https://gofile.io/d/Bbb222'), h('https://gofile.io/d/Aaa111', 3 * DAY)], 'cfg.warnDup': false },
  });
  submitUrls(t, 'https://gofile.io/d/Aaa111');
  await t.tick();
  assert.deepEqual([...t.store.history.map((e) => e.url)], ['https://gofile.io/d/Aaa111', 'https://gofile.io/d/Bbb222']);
  assert.ok(Date.now() - t.store.history[0].at < 5000);
});

test('D1 送れなかった URL は履歴に残さない', async () => {
  const t = await load({ respond: (r) => r.onload({ status: 500, responseText: 'failed' }) });
  submitUrls(t, 'https://gofile.io/d/Aaa111');
  await t.tick();
  assert.equal(t.store.history, undefined);
});

test('D1 未送信を送り直して送れたものも履歴に残す', async () => {
  const t = await load({
    values: { queue: [{ id: 'q', at: Date.now(), urls: ['https://gofile.io/d/Que111'], password: '', dir: '', autoStart: true }] },
  });
  t.menu['未送信の URL を送り直す']();
  clickAction(t.popups.at(-1), '送り直す');
  await t.tick();
  assert.equal(t.store.history[0].url, 'https://gofile.io/d/Que111');
});

test('D1 90 日より古いものと、2000 件を超えた分は消す', async () => {
  const many = Array.from({ length: 2000 }, (_, i) => h(`https://gofile.io/d/Many${i}`, i * 1000));
  const t = await load({ values: { history: [...many.slice(0, 1999), h('https://gofile.io/d/Old111', 91 * DAY)], 'cfg.warnDup': false } });
  submitUrls(t, 'https://gofile.io/d/New111\nhttps://gofile.io/d/New222');
  await t.tick();
  assert.equal(t.store.history.length, 2000);
  assert.equal(t.store.history[0].url, 'https://gofile.io/d/New111');
  assert.ok(!t.store.history.some((e) => e.url === 'https://gofile.io/d/Old111'), '90 日より古いものは消す');
  assert.equal(t.store.history.at(-1).url, 'https://gofile.io/d/Many1997', '多すぎる分は古いほうから消す');
});

test('D1 履歴が壊れていたら空とみなす', async () => {
  const t = await load({ values: { history: 'broken' } });
  submitUrls(t, 'https://gofile.io/d/Aaa111');
  await t.tick();
  assert.deepEqual([...t.store.history.map((e) => e.url)], ['https://gofile.io/d/Aaa111']);
});

// ---- D2・D3: 前に送ったものを送るときの確認 ----

test('D2 前に送った URL が含まれていれば、送らずに確認を重ねて出す（元のポップアップは開いたまま）', async () => {
  const t = await load({ values: { history: [h('https://gofile.io/d/Aaa111', 3 * DAY)] } });
  const ret = submitUrls(t, 'https://gofile.io/d/Aaa111\nhttps://gofile.io/d/Bbb222');
  await t.tick();
  assert.equal(ret, false, 'URL 指定のポップアップは閉じない');
  assert.equal(t.requests.length, 0);
  const p = t.popups.at(-1);
  assert.equal(p.title, DUP_TITLE);
  assert.match(p.content, /https:\/\/gofile\.io\/d\/Aaa111/);
  assert.match(p.content, /3 日前/);
  assert.doesNotMatch(p.content, /Bbb222/, '前に送っていないものは一覧に出さない');
});

test('D3 「前に送っていないものだけ送る」で新しいものだけを送り、元のポップアップも閉じる', async () => {
  const t = await load({ values: { history: [h('https://gofile.io/d/Aaa111')] } });
  submitUrls(t, 'https://gofile.io/d/Aaa111\nhttps://gofile.io/d/Bbb222', 'pw');
  const form = t.popups.at(-2); // URL 指定のポップアップ（確認の 1 つ前）
  const dup = t.popups.at(-1);
  const ret = clickAction(dup, '前に送っていないものだけ送る（1 件）');
  await t.tick();
  assert.notEqual(ret, false, '確認は閉じる');
  const b = t.sentBodies()[0];
  assert.equal(b.urls, 'https://gofile.io/d/Bbb222');
  assert.equal(b.dpass, 'pw', 'パスワードや保存先は元の入力のまま');
  assert.equal(form.closed, true, 'URL 指定のポップアップも閉じる');
});

test('D3 「すべて送る」で前に送ったものも含めて送る', async () => {
  const t = await load({ values: { history: [h('https://gofile.io/d/Aaa111')] } });
  submitUrls(t, 'https://gofile.io/d/Aaa111\nhttps://gofile.io/d/Bbb222');
  clickAction(t.popups.at(-1), 'すべて送る（2 件）');
  await t.tick();
  assert.equal(t.sentBodies()[0].urls, 'https://gofile.io/d/Aaa111\nhttps://gofile.io/d/Bbb222');
});

test('D3 前に送ったものしか無いときは「もう一度送る」だけを出す', async () => {
  const t = await load({ values: { history: [h('https://gofile.io/d/Aaa111')] } });
  submitUrls(t, 'https://gofile.io/d/Aaa111');
  const labels = t.popups.at(-1).actions.map((a) => a.label);
  assert.deepEqual([...labels], ['キャンセル', 'もう一度送る']);
  clickAction(t.popups.at(-1), 'もう一度送る');
  await t.tick();
  assert.equal(t.sentBodies().length, 1);
});

test('D3 「キャンセル」なら送らず、元のポップアップは開いたまま', async () => {
  const t = await load({ values: { history: [h('https://gofile.io/d/Aaa111')] } });
  submitUrls(t, 'https://gofile.io/d/Aaa111');
  const form = t.popups.at(-2);
  clickAction(t.popups.at(-1), 'キャンセル');
  await t.tick();
  assert.equal(t.requests.length, 0);
  assert.notEqual(form.closed, true);
});

test('D2 ファイルを送るとき、そのフォルダ全体を前に送っていれば確かめる', async () => {
  const t = await load({ values: { history: [h('https://gofile.io/d/abc', 2 * 60 * 60 * 1000)] } });
  submitUrls(t, 'https://gofile.io/d/abc#file=f1');
  const p = t.popups.at(-1);
  assert.equal(p.title, DUP_TITLE);
  assert.match(p.content, /フォルダ全体を送っています（2 時間前）/);
});

test('D2 フォルダ全体を送るとき、その中のファイルを前に送っていれば確かめる', async () => {
  const t = await load({ values: { history: [h('https://gofile.io/d/abc#file=f1'), h('https://gofile.io/d/abc#file=f2')] } });
  submitUrls(t, 'https://gofile.io/d/abc');
  assert.match(t.popups.at(-1).content, /このフォルダのファイル 2 件を/);
});

test('D2 ツールバーの「このフォルダ全体」でも確かめる', async () => {
  const t = await load({ fileManager: folderPage(), values: { history: [h('https://gofile.io/d/abc')] } });
  t.clickSendMenu('このフォルダ全体');
  await t.tick();
  assert.equal(t.requests.length, 0);
  assert.equal(t.popups.at(-1).title, DUP_TITLE);
});

test('D3 「保存先などを選んで送る」から確かめて送ったら、そのポップアップも閉じる', async () => {
  const t = await load({ fileManager: folderPage(), values: { history: [h('https://gofile.io/d/abc')] } });
  t.clickSendMenu('保存先などを選んで送る');
  const chooser = t.popups.at(-1);
  t.forms['gm-jd-choose'] = {
    elements: { target: { value: 'folder' }, dir: { value: '' }, autoStart: { checked: true }, closeTab: { checked: false } },
  };
  assert.equal(clickAction(chooser, '送る'), false);
  clickAction(t.popups.at(-1), 'もう一度送る');
  await t.tick();
  assert.equal(t.sentBodies()[0].urls, 'https://gofile.io/d/abc');
  assert.equal(chooser.closed, true);
});

// ---- D4: 設定 ----

test('D4 設定で確認をオフにすると、前に送ったものでも確かめずに送る（履歴は残す）', async () => {
  const t = await load({ values: { history: [h('https://gofile.io/d/Aaa111', DAY)], 'cfg.warnDup': false } });
  submitUrls(t, 'https://gofile.io/d/Aaa111');
  await t.tick();
  assert.equal(t.sentBodies().length, 1);
  assert.ok(Date.now() - t.store.history[0].at < 5000);
});

test('D4 設定画面に確認の欄があり、保存できる', async () => {
  const t = await load();
  t.menu['設定']();
  const p = t.popups.at(-1);
  assert.match(p.content, /name="warnDup" type="checkbox" checked/);
  t.forms['gm-jd-settings'] = {
    elements: {
      jdUrl: { value: '' },
      dirs: { value: '' },
      autoStart: { checked: true },
      closeTab: { checked: false },
      autoResend: { checked: true },
      warnDup: { checked: false },
    },
  };
  clickAction(p, '保存');
  assert.equal(t.store['cfg.warnDup'], false);
});

// ---- D5: 送信済みの表示 ----

test('D5 表示中のフォルダを前に送っていれば、ツールバーに「送信済み（N 日前）」を出す', async () => {
  const t = await load({ fileManager: folderPage(), values: { history: [h('https://gofile.io/d/abc', 3 * DAY)] } });
  const b = badge(t);
  assert.ok(b);
  assert.notEqual(b.style.display, 'none');
  assert.match(b.textContent, /送信済み（3 日前）/);
});

test('D5 前に送っていなければ出さず、送ったら出す', async () => {
  const t = await load({ fileManager: folderPage() });
  assert.equal(badge(t).style.display, 'none');
  t.clickSendMenu('このフォルダ全体');
  await t.tick();
  assert.notEqual(badge(t).style.display, 'none');
  assert.match(badge(t).textContent, /送信済み/);
});

test('D5 フォルダの中のファイルだけを送っていれば「一部送信済み」と出す', async () => {
  const t = await load({ fileManager: folderPage(), values: { history: [h('https://gofile.io/d/abc#file=f1', DAY)] } });
  assert.match(badge(t).textContent, /一部送信済み（ファイル 1 件・1 日前）/);
});

test('D5 単一ファイルのページでも出す', async () => {
  const t = await load({ fileManager: filePage(), values: { history: [h('https://gofile.io/d/abc', 5 * 60 * 1000)] } });
  assert.match(badge(t).textContent, /送信済み（5 分前）/);
});

test('D5 フォルダを移ったら表示を合わせる', async () => {
  const t = await load({ fileManager: folderPage(), values: { history: [h('https://gofile.io/d/abc')] } });
  assert.notEqual(badge(t).style.display, 'none');
  // 別のフォルダ（サブフォルダ）へ移った。ツールバーは置き直さず、表示だけを合わせる
  t.fm.state.folder = { id: 'uuid-sub', code: 'sub1', type: 'folder', children: {} };
  await t.mutate(); // GoFile が一覧を描き直した
  assert.equal(badge(t).style.display, 'none');
});

// ---- D6: 履歴の一覧 ----

test('D6 「送信履歴」で新しい順に一覧にし、「履歴を消す」で確かめてから消す', async () => {
  const t = await load({
    values: { history: [h('https://gofile.io/d/New111', 0, 'D:\\A'), h('https://gofile.io/d/Old111', DAY)] },
  });
  t.menu['送信履歴']();
  const p = t.popups.at(-1);
  assert.equal(p.title, '送信履歴（2 件）');
  assert.ok(p.content.indexOf('New111') < p.content.indexOf('Old111'));
  assert.match(p.content, /保存先: D:\\A/);
  t.setConfirm(false);
  assert.equal(clickAction(p, '履歴を消す'), false, 'やめたら閉じない');
  assert.equal(t.store.history.length, 2);
  t.setConfirm(true);
  clickAction(p, '履歴を消す');
  assert.deepEqual([...t.store.history], []);
});

test('D6 履歴が無ければそう知らせる', async () => {
  const t = await load();
  t.menu['送信履歴']();
  assert.equal(t.popups.length, 0);
  assert.ok(t.notices.some((n) => /送信履歴はありません/.test(n.message)));
});

test('D6 一覧は 200 件まで', async () => {
  const many = Array.from({ length: 250 }, (_, i) => h(`https://gofile.io/d/Many${i}`, i * 1000));
  const t = await load({ values: { history: many } });
  t.menu['送信履歴']();
  const p = t.popups.at(-1);
  assert.match(p.content, /Many199</);
  assert.doesNotMatch(p.content, /Many200</);
  assert.match(p.content, /ほか 50 件/);
});

test('D6 ツールバーのメニューからも開ける', async () => {
  const t = await load({ fileManager: folderPage(), values: { history: [h('https://gofile.io/d/Aaa111')] } });
  t.clickSendMenu('送信履歴');
  assert.match(t.popups.at(-1).title, /送信履歴/);
});

// ---- D7・D8 ----

test('D7 未送信の送り直しは、前に送ったものでも確かめない', async () => {
  const t = await load({
    values: {
      history: [h('https://gofile.io/d/Que111')],
      queue: [{ id: 'q', at: Date.now(), urls: ['https://gofile.io/d/Que111'], password: '', dir: '', autoStart: true }],
    },
  });
  t.menu['未送信の URL を送り直す']();
  clickAction(t.popups.at(-1), '送り直す');
  await t.tick();
  assert.equal(t.sentBodies().length, 1);
  assert.ok(!t.popups.some((p) => p.title === DUP_TITLE));
});

test('D8 簡易版では confirm で「すべて送るか」だけを聞く', async () => {
  const t = await load({ withUi: false, values: { history: [h('https://gofile.io/d/Aaa111')] } });
  t.setPrompt('https://gofile.io/d/Aaa111 https://gofile.io/d/Bbb222');
  t.setConfirm(false);
  t.openUrlForm();
  await t.tick();
  assert.equal(t.requests.length, 0, 'キャンセルなら送らない');
  t.setConfirm(true);
  t.openUrlForm();
  await t.tick();
  assert.equal(t.sentBodies()[0].urls, 'https://gofile.io/d/Aaa111\nhttps://gofile.io/d/Bbb222');
});
