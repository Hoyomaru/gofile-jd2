// node --test で動かす。JD2 への通信は harness が記録するだけで、外へは出さない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, clickAction } from './harness.mjs';

const URL_FORM_ID = 'gm-jd-urlform';

// 「URL を指定して…」のポップアップに入力して「送る」を押す。onClick の戻り値を返す。
async function submitUrlForm(t, text, { password = '', dir = null } = {}) {
  t.openUrlForm();
  const popup = t.popups.at(-1);
  t.forms[URL_FORM_ID] = {
    elements: {
      'gm-urls': { value: text },
      'gm-urls-pwd': { value: password },
      dir: dir == null ? undefined : { value: dir },
      autoStart: { checked: true },
    },
  };
  const ret = clickAction(popup, '送る');
  await t.tick();
  return ret;
}

const sentUrls = (t) => t.sentBodies().map((b) => b.urls.split('\n'));

// ---------------------------------------------------------------------------
// URL の読み取り
// ---------------------------------------------------------------------------
test('URL の後ろの記号（括弧・句読点）はコードに含めない', async () => {
  const cases = [
    ['「https://gofile.io/d/AbC123」', 'https://gofile.io/d/AbC123'],
    ['(https://gofile.io/d/AbC123)', 'https://gofile.io/d/AbC123'],
    ['https://gofile.io/d/AbC123.', 'https://gofile.io/d/AbC123'],
    ['ここ→https://gofile.io/d/AbC123です', 'https://gofile.io/d/AbC123'],
    ['<https://gofile.io/d/AbC123>', 'https://gofile.io/d/AbC123'],
  ];
  for (const [text, want] of cases) {
    const t = await load();
    await submitUrlForm(t, text);
    assert.deepEqual(sentUrls(t), [[want]], text);
  }
});

test('カンマや読点で区切った複数の URL をすべて送る', async () => {
  for (const text of ['https://gofile.io/d/AbC123,https://gofile.io/d/Def456', 'https://gofile.io/d/AbC123、https://gofile.io/d/Def456']) {
    const t = await load();
    await submitUrlForm(t, text);
    assert.deepEqual(sentUrls(t), [['https://gofile.io/d/AbC123', 'https://gofile.io/d/Def456']], text);
  }
});

test('#file= 付きの URL はファイルだけを送り、クエリやパスは落とす', async () => {
  const t = await load();
  await submitUrlForm(
    t,
    [
      'https://gofile.io/d/AbC123#file=0f1e2d3c-aaaa-bbbb',
      'https://gofile.io/d/Def456/?x=1#file=zz9',
      'https://gofile.io/d/Ghi789?x=1#other',
    ].join('\n'),
  );
  assert.deepEqual(sentUrls(t), [
    ['https://gofile.io/d/AbC123#file=0f1e2d3c-aaaa-bbbb', 'https://gofile.io/d/Def456#file=zz9', 'https://gofile.io/d/Ghi789'],
  ]);
});

test('ID だけの行は送り、URL として読めない行は数えて知らせる', async () => {
  const t = await load();
  await submitUrlForm(t, 'AbC123\nこれは URL ではない\n\n');
  assert.deepEqual(sentUrls(t), [['https://gofile.io/d/AbC123']]);
  assert.ok(t.notices.some((n) => n.type === 'warning' && /1 件は送っていません/.test(n.message)));
});

test('同じ URL は 1 回だけ送る', async () => {
  const t = await load();
  await submitUrlForm(t, 'https://gofile.io/d/AbC123\nhttps://gofile.io/d/AbC123/\nAbC123');
  assert.deepEqual(sentUrls(t), [['https://gofile.io/d/AbC123']]);
});

// ---------------------------------------------------------------------------
// 保存先フォルダ
// ---------------------------------------------------------------------------
test('保存先の末尾に <jd:packagename> を、そのフォルダと同じ区切り文字で付ける', async () => {
  const cases = [
    ['D:\\Downloads\\GoFile', 'D:\\Downloads\\GoFile\\<jd:packagename>'],
    ['D:\\Downloads\\GoFile\\', 'D:\\Downloads\\GoFile\\<jd:packagename>'],
    ['C:\\', 'C:\\<jd:packagename>'],
    ['\\\\nas\\share\\GoFile', '\\\\nas\\share\\GoFile\\<jd:packagename>'],
    ['/home/me/Downloads', '/home/me/Downloads/<jd:packagename>'],
    ['/Users/me/Downloads/', '/Users/me/Downloads/<jd:packagename>'],
    ['/', '/<jd:packagename>'],
    ['D:/Downloads', 'D:/Downloads/<jd:packagename>'],
    ['D:', 'D:/<jd:packagename>'],
    ['/home/me/<jd:packagename>-gofile', '/home/me/<jd:packagename>-gofile'],
  ];
  for (const [dir, want] of cases) {
    const t = await load({ values: { 'cfg.dirs': [dir] } });
    await submitUrlForm(t, 'https://gofile.io/d/AbC123', { dir });
    assert.equal(t.sentBodies()[0].dir, want, dir);
  }
});

test('保存先が空なら dir を渡さない', async () => {
  const t = await load();
  await submitUrlForm(t, 'https://gofile.io/d/AbC123', { dir: '' });
  assert.equal(t.sentBodies()[0].dir, undefined);
});

// ---------------------------------------------------------------------------
// 送信中の扱い
// ---------------------------------------------------------------------------
test('送信中に「送る」を押したらポップアップを閉じず、入力を残す', async () => {
  const t = await load({ respond: () => {} }); // 1 件目の応答を返さない（送信中のまま）
  await submitUrlForm(t, 'https://gofile.io/d/AbC123');
  assert.equal(t.requests.length, 1);
  const ret = await submitUrlForm(t, 'https://gofile.io/d/Def456');
  assert.equal(ret, false, 'false を返すとポップアップは閉じない');
  assert.equal(t.requests.length, 1, '2 件目は送っていない');
  assert.ok(t.notices.some((n) => n.type === 'warning' && /前の送信がまだ終わっていません/.test(n.message)));
});

test('送信中に未送信の「送り直す」を押したらポップアップを閉じない', async () => {
  const queue = [{ id: 'q1', at: 0, urls: ['https://gofile.io/d/Old111'], password: '', dir: '', autoStart: true }];
  const t = await load({ values: { queue }, respond: () => {} });
  await submitUrlForm(t, 'https://gofile.io/d/AbC123'); // 送信中のままにする
  t.menu['未送信の URL を送り直す']();
  const ret = clickAction(t.popups.at(-1), '送り直す');
  await t.tick();
  assert.equal(ret, false);
  assert.equal(t.requests.length, 1);
});

test('送れたときは「送る」でポップアップを閉じる', async () => {
  const t = await load();
  const ret = await submitUrlForm(t, 'https://gofile.io/d/AbC123');
  assert.notEqual(ret, false);
});

test('通信が中断されても「送信中」のまま固まらず、失敗を知らせる', async () => {
  const t = await load({
    respond: (r, i) => (i === 0 ? r.onabort?.() : r.onload({ status: 200, responseText: '' })),
  });
  await submitUrlForm(t, 'https://gofile.io/d/AbC123');
  assert.ok(
    t.notices.some((n) => n.type === 'error' && /送信に失敗しました/.test(n.message)),
    '失敗を知らせる',
  );
  await submitUrlForm(t, 'https://gofile.io/d/Def456');
  assert.equal(t.requests.length, 2, '次の送信ができる');
  assert.equal((t.store.queue ?? []).length, 0, '中断は未送信に取っておかない（JD2 には届いている可能性がある）');
});

test('GM_xmlhttpRequest が例外を投げても「送信中」のまま固まらない', async () => {
  const t = await load({
    respond: (r, i) => {
      if (i === 0) throw new Error('boom');
      r.onload({ status: 200, responseText: '' });
    },
  });
  await submitUrlForm(t, 'https://gofile.io/d/AbC123');
  await submitUrlForm(t, 'https://gofile.io/d/Def456');
  assert.equal(t.requests.length, 2);
});

// ---------------------------------------------------------------------------
// 既存の動き（壊していないことの確認）
// ---------------------------------------------------------------------------
test('パスワードは URL と同じ行数で dpass・apass に並べる', async () => {
  const t = await load();
  await submitUrlForm(t, 'AbC123\nDef456', { password: 'pw' });
  const b = t.sentBodies()[0];
  assert.equal(b.dpass, 'pw\npw');
  assert.equal(b.apass, 'pw\npw');
  assert.equal(b.autostart, '1');
});

test('JD2 に接続できないときは未送信に取っておく', async () => {
  const t = await load({ respond: (r) => r.onerror({}) });
  await submitUrlForm(t, 'AbC123');
  assert.equal(t.store.queue.length, 1);
  assert.deepEqual([...t.store.queue[0].urls], ['https://gofile.io/d/AbC123']);
});

test('画面部品が無いときの簡易版（スペース区切り）でも送れる', async () => {
  const t = await load({ withUi: false });
  t.setPrompt('https://gofile.io/d/AbC123」 Def456');
  t.openUrlForm();
  await t.tick();
  assert.deepEqual(sentUrls(t), [['https://gofile.io/d/AbC123', 'https://gofile.io/d/Def456']]);
});
