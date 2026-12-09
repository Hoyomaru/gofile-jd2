// GoFile の FileManager を使う操作（ツールバー・このフォルダ全体・選択した項目・このファイル・パスワード）。
//   FileManager と DOM は harness の偽物。JD2 への通信は記録するだけで、外へは出さない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, clickAction } from './harness.mjs';

const CHOOSE_FORM_ID = 'gm-jd-choose';

// フォルダ abc（コード abc）に、サブフォルダ sub1 とファイル f1・f2 があるページ
const folderPage = ({ selection = [], password } = {}) => ({
  state: {
    status: 'ready',
    fileView: false,
    folderId: 'uuid-abc',
    folder: {
      id: 'uuid-abc',
      code: 'abc',
      type: 'folder',
      ...(password === undefined ? {} : { password }),
      children: {
        s: { id: 'uuid-sub1', type: 'folder', code: 'sub1' },
        a: { id: 'f1', type: 'file' },
        b: { id: 'f2', type: 'file' },
      },
    },
    items: [],
    selection: new Set(selection),
  },
});

const filePage = () => ({
  state: { status: 'ready', fileView: true, folderId: 'f1', folder: { id: 'f1', type: 'file' }, items: [], selection: new Set() },
});

// 「保存先などを選んで送る…」で送るものを選んで「送る」を押す。onClick の戻り値を返す
function submitChooser(t, target) {
  t.clickSendMenu('保存先などを選んで送る');
  t.forms[CHOOSE_FORM_ID] = {
    elements: { target: { value: target }, dir: { value: '' }, autoStart: { checked: true }, closeTab: { checked: false } },
  };
  return clickAction(t.popups.at(-1), '送る');
}

test('フォルダのページでは #fm-toolbar の前にツールバーを置く', async () => {
  const t = await load({ fileManager: folderPage() });
  assert.ok(t.bar(), 'ツールバーがある');
  assert.equal(t.bar().dataset.view, 'false');
});

test('「このフォルダ全体」は表示中のフォルダの URL を送る', async () => {
  const t = await load({ fileManager: folderPage() });
  t.clickSendMenu('このフォルダ全体');
  await t.tick();
  assert.equal(t.sentBodies()[0].urls, 'https://gofile.io/d/abc');
});

test('「選択した項目」はフォルダを /d/<コード>、ファイルを #file=<ID> で送る', async () => {
  const t = await load({ fileManager: folderPage({ selection: ['uuid-sub1', 'f2'] }) });
  t.clickSendMenu('選択した項目');
  await t.tick();
  assert.deepEqual(t.sentBodies()[0].urls.split('\n'), ['https://gofile.io/d/sub1', 'https://gofile.io/d/abc#file=f2']);
});

test('何も選んでいなければ「選択した項目」は押せない', async () => {
  const t = await load({ fileManager: folderPage() });
  assert.equal(t.clickSendMenu('選択した項目'), 'disabled');
});

test('単一ファイルのページでは「このファイル」で #file= を残した URL を送る', async () => {
  const t = await load({ fileManager: filePage(), hash: '#file=f1' });
  assert.equal(t.bar().dataset.view, 'true');
  t.clickSendMenu('このファイル');
  await t.tick();
  assert.equal(t.sentBodies()[0].urls, 'https://gofile.io/d/abc#file=f1');
});

test('ページのパスワード入力欄で入れたパスワードを、フォルダを送るときに渡す', async () => {
  const t = await load({ fileManager: folderPage({ password: true }) });
  const form = { elements: { password: { value: 'open-sesame' } } };
  await t.fire('submit', { target: { closest: (sel) => (sel === 'form[data-fm="password"]' ? form : null) } });
  t.clickSendMenu('このフォルダ全体');
  await t.tick();
  const b = t.sentBodies()[0];
  assert.equal(b.dpass, 'open-sesame');
  assert.equal(b.apass, 'open-sesame');
});

test('「保存先などを選んで送る」で送れたら閉じる', async () => {
  const t = await load({ fileManager: folderPage() });
  assert.equal(submitChooser(t, 'folder'), true);
  await t.tick();
  assert.equal(t.sentBodies()[0].urls, 'https://gofile.io/d/abc');
});

test('「保存先などを選んで送る」で送れなかったとき（選択が外れていた）は閉じない', async () => {
  const t = await load({ fileManager: folderPage({ selection: ['f1'] }) });
  t.fm.state.selection.clear(); // ポップアップを開いたあとに選択が外れた
  assert.equal(submitChooser(t, 'selected'), false);
  assert.equal(t.requests.length, 0);
  assert.ok(t.notices.some((n) => n.type === 'warning' && /選択されていません/.test(n.message)));
});

test('自己診断の一覧は Esc で閉じ、その Esc は GoFile に渡さない', async () => {
  const t = await load();
  let removed = false;
  let stopped = false;
  t.elements['gm-jd-diag'] = { remove: () => (removed = true) };
  await t.fire('keydown', { key: 'Escape', stopPropagation: () => (stopped = true) });
  assert.ok(removed);
  assert.ok(stopped);
});

test('自己診断が開いていなければ Esc には何もしない', async () => {
  const t = await load();
  let stopped = false;
  await t.fire('keydown', { key: 'Escape', stopPropagation: () => (stopped = true) });
  assert.equal(stopped, false);
});

// Tampermonkey（MV3）の注入が GoFile より遅れると、FileManager のコンストラクタの loadSeq の代入に間に合わない。
//   そのときは popstate で GoFile に今のページを描き直させ、作り直された FileManager を拾う。
test('GoFile より遅れて動いたときは、popstate で描き直させて FileManager を拾い、ツールバーを置く', async () => {
  const t = await load({ fileManager: folderPage(), late: true });
  assert.equal(t.popstates.length, 1, 'popstate を 1 回だけ送る');
  assert.equal(t.popstates[0].type, 'popstate');
  await t.mutate(); // GoFile が描き直した
  assert.ok(t.bar(), 'ツールバーがある');
  t.clickSendMenu('このフォルダ全体');
  await t.tick();
  assert.equal(t.sentBodies()[0].urls, 'https://gofile.io/d/abc');
});

test('間に合って FileManager を拾えたときは、popstate を送らない', async () => {
  const t = await load({ fileManager: folderPage() });
  await t.mutate();
  assert.equal(t.popstates.length, 0);
});

test('ファイル管理部分の無いページでは、popstate を送らない', async () => {
  const t = await load();
  await t.mutate();
  assert.equal(t.popstates.length, 0);
});

test('描き直させても拾えなかったときは、popstate を繰り返さない', async () => {
  const t = await load({ fileManager: folderPage(), late: 'stuck' });
  await t.mutate();
  await t.mutate();
  assert.equal(t.popstates.length, 1);
  assert.equal(t.bar(), null);
});
