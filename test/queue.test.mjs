// 未送信の取り置き（JD2 に接続できなかった送信）。JD2 への通信は harness が記録するだけで、外へは出さない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, clickAction } from './harness.mjs';

const HOUR = 60 * 60 * 1000;
const entry = (id, urls, extra = {}) => ({ id, at: Date.now(), urls, password: '', dir: '', autoStart: true, ...extra });

// 「破棄」ボタンを押したことにする。一覧の要素は偽物で、何が消えたかを記録する
function dropButton(id, { lastOne = false } = {}) {
  const removed = [];
  const list = { outerHTML: null, querySelector: () => (lastOne ? null : {}) };
  const li = { remove: () => removed.push('li') };
  const btn = {
    dataset: { id },
    closest: (sel) => (sel.includes('[data-gm-act="drop"]') ? btn : sel === '#gm-jd-queue' ? list : sel === 'li' ? li : null),
  };
  return { btn, list, removed };
}

test('取っておいてから 24 時間たった項目はパスワードだけを消し、URL などは残す', async () => {
  const t = await load({
    values: {
      queue: [
        entry('old', ['https://gofile.io/d/Old111'], { at: Date.now() - 25 * HOUR, password: 'secret', dir: 'D:\\X' }),
        entry('new', ['https://gofile.io/d/New222'], { at: Date.now() - 1 * HOUR, password: 'fresh' }),
      ],
    },
  });
  // 一覧を開かなくても、読み込んだ時点で保存領域から消えている
  const [old, fresh] = t.store.queue;
  assert.equal(old.password, '');
  assert.equal(old.passwordExpired, true);
  assert.deepEqual([...old.urls], ['https://gofile.io/d/Old111']);
  assert.equal(old.dir, 'D:\\X');
  assert.equal(fresh.password, 'fresh');

  t.menu['未送信の URL を送り直す']();
  assert.match(t.popups.at(-1).content, /パスワードは 24 時間たったので消しました/);
});

test('期限を過ぎた項目を送り直すと、パスワードは渡さない', async () => {
  const t = await load({
    values: { queue: [entry('old', ['https://gofile.io/d/Old111'], { at: Date.now() - 25 * HOUR, password: 'secret' })] },
  });
  t.menu['未送信の URL を送り直す']();
  clickAction(t.popups.at(-1), '送り直す');
  await t.tick();
  const b = t.sentBodies()[0];
  assert.equal(b.urls, 'https://gofile.io/d/Old111');
  assert.equal(b.dpass, undefined);
  assert.deepEqual([...t.store.queue], [], '送れたら取り置きから消す');
});

test('一覧の「破棄」でその項目だけを消す', async () => {
  const t = await load({
    values: {
      queue: [entry('a', ['https://gofile.io/d/Aaa111', 'https://gofile.io/d/Aaa222']), entry('b', ['https://gofile.io/d/Bbb111'])],
    },
  });
  t.menu['未送信の URL を送り直す']();
  assert.match(t.popups.at(-1).content, /data-gm-act="drop" data-id="a"/);
  const { btn, removed, list } = dropButton('a');
  await t.fire('click', { target: btn });
  assert.deepEqual(
    t.store.queue.map((e) => e.id),
    ['b'],
  );
  assert.deepEqual(removed, ['li'], '一覧からその行を消す');
  assert.equal(list.outerHTML, null, 'ほかの項目が残っていれば一覧はそのまま');
  assert.ok(t.notices.some((n) => n.type === 'success' && /2 件を破棄しました/.test(n.message)));
});

test('最後の 1 件を「破棄」したら、一覧を「ありません」に置き換える', async () => {
  const t = await load({ values: { queue: [entry('a', ['https://gofile.io/d/Aaa111'])] } });
  const { btn, list } = dropButton('a', { lastOne: true });
  await t.fire('click', { target: btn });
  assert.deepEqual([...t.store.queue], []);
  assert.match(list.outerHTML, /未送信の URL はありません/);
});

test('「すべて破棄」の件数は押したときに数え直し、キャンセルなら消さない', async () => {
  const t = await load({ values: { queue: [entry('a', ['https://gofile.io/d/Aaa111']), entry('b', ['https://gofile.io/d/Bbb111'])] } });
  t.menu['未送信の URL を送り直す']();
  const popup = t.popups.at(-1);
  await t.fire('click', { target: dropButton('a').btn });
  t.setConfirm(false);
  assert.equal(clickAction(popup, 'すべて破棄'), false, 'キャンセルなら閉じない');
  assert.equal(t.store.queue.length, 1);
  t.setConfirm(true);
  clickAction(popup, 'すべて破棄');
  assert.deepEqual([...t.store.queue], []);
});
