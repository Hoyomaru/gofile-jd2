// 拡張機能 Gofile Tab Cleaner（v0.11.0 以降）へ移ったことの扱い。
//   拡張機能が入っていれば動かない（ツールバーを出さない・未送信を送り直さない）。入っていなければ、移ったことを一度だけ知らせる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';

const fileManager = { state: { status: 'ready', selection: new Set(), folder: { code: 'abc', children: {} }, fileView: false } };
const entry = { id: 'a', at: Date.now(), urls: ['https://gofile.io/d/Aaa111'], password: '', dir: '', autoStart: true };
const jdUp = (req) =>
  req.method === 'GET'
    ? req.onload({ status: 200, responseText: "jdownloader=true;\nvar version='4.2';" })
    : req.onload({ status: 200, responseText: '' });

test('拡張機能が入っていれば、ツールバーを出さず、未送信も送り直さない', async () => {
  const t = await load({ withExtension: true, fileManager, values: { queue: [entry] }, respond: jdUp });
  await t.mutate();
  assert.equal(t.bar(), null);
  await t.runTimers();
  await t.runTimers();
  assert.equal(t.requests.length, 0);
  assert.deepEqual(t.store.queue, [entry]);
});

test('拡張機能が入っていなければ今までどおり動き、移ったことを一度だけ知らせる', async () => {
  const t = await load({ fileManager, values: { movedNotice: undefined } });
  await t.mutate();
  assert.ok(t.bar());
  const moved = t.notices.filter((n) => /Gofile Tab Cleaner/.test(n.message));
  assert.equal(moved.length, 1);
  assert.equal(moved[0].type, 'warning');
  assert.equal(typeof t.store.movedNotice, 'number');

  const again = await load({ fileManager, values: { movedNotice: t.store.movedNotice } });
  assert.equal(again.notices.filter((n) => /Gofile Tab Cleaner/.test(n.message)).length, 0);
});
