// 未送信の送り直し（手動・自動）とタブ間の排他。JD2 への通信は harness が記録するだけで、外へは出さない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, clickAction } from './harness.mjs';

const entry = (id, urls, extra = {}) => ({ id, at: Date.now(), urls, password: '', dir: '', autoStart: true, ...extra });

// JD2 の応答の作り方。GET（jdcheck.js）と POST（flashgot）を分けて決める
const jd = ({ up = true, post = (r) => r.onload({ status: 200, responseText: '' }) } = {}) => {
  return (req, i) => {
    if (!up) return req.onerror();
    if (req.method === 'GET') return req.onload({ status: 200, responseText: "jdownloader=true;\nvar version='4.2';" });
    return post(req, i);
  };
};
const posts = (t) => t.requests.filter((r) => r.method === 'POST');
const gets = (t) => t.requests.filter((r) => r.method === 'GET');

// ---- C1・C2: 自動の送り直し ----

test('C1 未送信があれば、少ししてから JD2 を確かめ、起動していれば自動で送り直す', async () => {
  const t = await load({ values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'], { password: 'pw' })] }, respond: jd() });
  assert.equal(t.requests.length, 0, '読み込んだ直後は確かめない');
  assert.ok(
    t.timers.some((x) => x.ms === 3000),
    'ページを開いて 3 秒後に確かめる',
  );
  await t.runTimers();
  assert.equal(gets(t).length, 1);
  assert.match(gets(t)[0].url, /\/jdcheck\.js$/);
  const b = t.sentBodies().find((x) => x.urls);
  assert.equal(b.urls, 'https://gofile.io/d/Aaa111');
  assert.equal(b.dpass, 'pw');
  assert.deepEqual([...t.store.queue], [], '送れたら取り置きから消す');
  assert.ok(t.notices.some((n) => n.type === 'success' && /JDownloader 2 が起動したので/.test(n.message)));
  assert.equal(t.store['queue.lock'], null, '送り終えたらタブ間の印を外す');
  assert.equal(t.timers.length, 0, '未送信が無くなったら確かめるのをやめる');
});

test('C2 JD2 にまだ接続できなければ何も知らせず、30 秒後にまた確かめる', async () => {
  const t = await load({ values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])] }, respond: jd({ up: false }) });
  await t.runTimers();
  assert.equal(gets(t).length, 1);
  assert.equal(posts(t).length, 0);
  assert.equal(t.notices.length, 0);
  assert.equal(t.store.queue.length, 1);
  assert.deepEqual(
    t.timers.map((x) => x.ms),
    [30000],
  );
});

test('C2 未送信が無ければ確かめない', async () => {
  const t = await load({ respond: jd() });
  assert.equal(t.timers.length, 0);
});

test('C1 ほかのタブが 30 秒以内に確かめていれば、このタブでは確かめない', async () => {
  const t = await load({
    values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])], 'queue.lastCheck': Date.now() - 5000 },
    respond: jd(),
  });
  await t.runTimers();
  assert.equal(t.requests.length, 0);
  assert.equal(t.store.queue.length, 1);
  assert.equal(t.timers.length, 1, '次の確認は待つ');
});

test('C1 送信が失敗して未送信に回ったら、自動の送り直しを始める', async () => {
  const t = await load({ respond: jd({ up: false }) });
  assert.equal(t.timers.length, 0);
  t.openUrlForm();
  t.forms['gm-jd-urlform'] = { elements: { 'gm-urls': { value: 'https://gofile.io/d/Aaa111' }, 'gm-urls-pwd': { value: '' } } };
  clickAction(t.popups.at(-1), '送る');
  await t.tick();
  assert.equal(t.store.queue.length, 1);
  assert.deepEqual(
    t.timers.map((x) => x.ms),
    [30000],
  );
});

test('C1 ほかのタブで未送信が増えたときも、自動の送り直しを始める', async () => {
  const t = await load({ respond: jd() });
  await t.remoteSet('queue', [entry('a', ['https://gofile.io/d/Aaa111'])]);
  assert.equal(t.timers.length, 1);
  await t.runTimers();
  assert.equal(posts(t).length, 1);
});

// ---- C3: JD2 が断った項目 ----

test('C3 JD2 が断った項目は失敗の印と理由を付けて残し、自動では二度と送らない', async () => {
  const t = await load({
    values: { queue: [entry('a', ['https://gofile.io/d/Aaa111']), entry('b', ['https://gofile.io/d/Bbb222'])] },
    respond: jd({
      post: (r) => (r.data.includes('Aaa111') ? r.onload({ status: 500, responseText: 'failed: bad' }) : r.onload({ status: 200 })),
    }),
  });
  await t.runTimers();
  assert.equal(posts(t).length, 2, 'a で断られても b は送る');
  assert.equal(t.store.queue.length, 1);
  const [a] = t.store.queue;
  assert.equal(a.id, 'a');
  assert.match(a.failed.message, /failed: bad/);
  assert.ok(t.notices.some((n) => n.type === 'error' && /自動では送り直しません/.test(n.message)));
  assert.equal(t.timers.length, 0, '失敗の印が付いたものしか残っていなければ確かめない');

  t.menu['未送信の URL を送り直す']();
  assert.match(t.popups.at(-1).content, /送れなかった理由: failed: bad/);
});

test('C3 失敗の印が付いた項目も、手動の「送り直す」では送る', async () => {
  const t = await load({
    values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'], { failed: { at: Date.now(), message: 'x' } })] },
    respond: jd(),
  });
  assert.equal(t.timers.length, 0);
  t.menu['未送信の URL を送り直す']();
  clickAction(t.popups.at(-1), '送り直す');
  await t.tick();
  assert.equal(posts(t).length, 1);
  assert.deepEqual([...t.store.queue], []);
});

test('C3 タイムアウトした項目にも失敗の印を付ける（JD2 に追加されているかもしれないので自動では送らない）', async () => {
  const t = await load({ values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])] }, respond: jd({ post: (r) => r.ontimeout() }) });
  await t.runTimers();
  assert.ok(t.store.queue[0].failed);
});

// ---- C4: タブ間の排他 ----

test('C4 ほかのタブが送り直している間は、手動の「送り直す」を受け付けない', async () => {
  const t = await load({
    values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])], 'queue.lock': { owner: 'other', until: Date.now() + 60000 } },
    respond: jd(),
  });
  t.menu['未送信の URL を送り直す']();
  clickAction(t.popups.at(-1), '送り直す');
  await t.tick();
  assert.equal(posts(t).length, 0);
  assert.ok(t.notices.some((n) => n.type === 'warning' && /別のタブで未送信を送り直しています/.test(n.message)));
  assert.equal(t.store['queue.lock'].owner, 'other', 'ほかのタブの印は消さない');
});

test('C4 ほかのタブが送り直している間は、自動でも送らない', async () => {
  const t = await load({
    values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])], 'queue.lock': { owner: 'other', until: Date.now() + 60000 } },
    respond: jd(),
  });
  await t.runTimers();
  assert.equal(t.requests.length, 0);
  assert.equal(t.timers.length, 1);
});

test('C4 期限が切れた印（送り直しの途中でタブが閉じられたなど）は無視して送る', async () => {
  const t = await load({
    values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])], 'queue.lock': { owner: 'other', until: Date.now() - 1 } },
    respond: jd(),
  });
  t.menu['未送信の URL を送り直す']();
  clickAction(t.popups.at(-1), '送り直す');
  await t.tick();
  assert.equal(posts(t).length, 1);
});

test('C4 印を書いたあとでほかのタブに取られたら送らない', async () => {
  const t = await load({ values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])] }, respond: jd() });
  t.menu['未送信の URL を送り直す']();
  clickAction(t.popups.at(-1), '送り直す');
  // 印を書いてから確かめるまでの間に、ほかのタブが上書きした
  t.store['queue.lock'] = { owner: 'other', until: Date.now() + 60000 };
  await t.tick();
  assert.equal(posts(t).length, 0);
  assert.ok(t.notices.some((n) => /別のタブで未送信を送り直しています/.test(n.message)));
});

test('C4 送る直前に取り置きから消えていた項目（ほかのタブが送った・破棄した）は送らない', async () => {
  const t = await load({
    values: { queue: [entry('a', ['https://gofile.io/d/Aaa111']), entry('b', ['https://gofile.io/d/Bbb222'])] },
    respond: jd({
      post: (r) => {
        // a を送っている間に、ほかのタブが b を送って取り置きから消した
        t.store.queue = t.store.queue.filter((e) => e.id !== 'b');
        r.onload({ status: 200 });
      },
    }),
  });
  t.menu['未送信の URL を送り直す']();
  clickAction(t.popups.at(-1), '送り直す');
  await t.tick();
  assert.equal(posts(t).length, 1);
  assert.deepEqual([...t.store.queue], []);
});

// ---- C5: 設定 ----

test('C5 設定で自動の送り直しをオフにすると確かめない', async () => {
  const t = await load({ values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])], 'cfg.autoResend': false }, respond: jd() });
  assert.equal(t.timers.length, 0);
});

test('C5 設定画面に自動の送り直しの欄があり、保存できる', async () => {
  const t = await load({ values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])], 'cfg.autoResend': false } });
  t.menu['設定']();
  const p = t.popups.at(-1);
  assert.match(p.content, /name="autoResend" type="checkbox" (?!checked)/);
  t.forms['gm-jd-settings'] = {
    elements: {
      jdUrl: { value: '' },
      dirs: { value: '' },
      autoStart: { checked: true },
      closeTab: { checked: false },
      autoResend: { checked: true },
      warnDup: { checked: true },
    },
  };
  clickAction(p, '保存');
  assert.equal(t.store['cfg.autoResend'], true);
  assert.equal(t.timers.length, 1, 'オンにしたら確かめ始める');
});

// ---- C6: 簡易版 ----

test('C6 画面部品が無いとき（簡易版）、自動の送り直しでは alert を出さない', async () => {
  const t = await load({ withUi: false, values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])] }, respond: jd() });
  await t.runTimers();
  assert.equal(posts(t).length, 1);
  assert.equal(t.notices.filter((n) => n.type === 'alert').length, 0);
});
