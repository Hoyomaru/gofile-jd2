// 設定の読み出しと保存。JD2 への通信は harness が記録するだけで、外へは出さない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, clickAction } from './harness.mjs';

const FORM_ID = 'gm-jd-settings';

// 設定画面を開いて値を入れ、「保存」を押す。onClick の戻り値を返す。
function saveSettingsForm(t, { jdUrl = '', dirs = '', autoStart = true, closeTab = false }) {
  t.menu['設定']();
  t.forms[FORM_ID] = {
    elements: { jdUrl: { value: jdUrl }, dirs: { value: dirs }, autoStart: { checked: autoStart }, closeTab: { checked: closeTab } },
  };
  return clickAction(t.popups.at(-1), '保存');
}

test('何も設定していなければ既定値（127.0.0.1:9666・すぐ開始・保存先なし）で送る', async () => {
  const t = await load({ withUi: false });
  t.setPrompt('AbC123');
  t.openUrlForm();
  await t.tick();
  assert.equal(t.requests[0].url, 'http://127.0.0.1:9666/flashgot');
  const b = t.sentBodies()[0];
  assert.equal(b.autostart, '1');
  assert.equal(b.dir, undefined);
});

test('設定画面で保存した値を同じキーに書き、送信に使う', async () => {
  const t = await load();
  const ret = saveSettingsForm(t, { jdUrl: '192.168.0.5:9666/', dirs: 'D:\\A\n\nD:\\B\nD:\\A', autoStart: false, closeTab: true });
  assert.notEqual(ret, false, '保存したら閉じる');
  assert.equal(t.store['cfg.jdUrl'], 'http://192.168.0.5:9666');
  assert.deepEqual([...t.store['cfg.dirs']], ['D:\\A', 'D:\\B']);
  assert.equal(t.store['cfg.autoStart'], false);
  assert.equal(t.store['cfg.closeTab'], true);
});

test('アドレスが URL として読めなければ保存せず、画面を閉じない', async () => {
  const t = await load({ values: { 'cfg.jdUrl': 'http://127.0.0.1:9666' } });
  const ret = saveSettingsForm(t, { jdUrl: 'ftp://x' });
  assert.equal(ret, false);
  assert.equal(t.store['cfg.jdUrl'], 'http://127.0.0.1:9666');
  assert.ok(t.notices.some((n) => n.type === 'error'));
});

test('v0.8 までの 1 つだけの保存先（cfg.dir）を 1 行目として引き継ぐ', async () => {
  const t = await load({ withUi: false, values: { 'cfg.dir': 'D:\\Old' } });
  t.setPrompt('AbC123');
  t.openUrlForm();
  await t.tick();
  assert.equal(t.sentBodies()[0].dir, 'D:\\Old\\<jd:packagename>');
});
