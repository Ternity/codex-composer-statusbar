import assert from 'node:assert/strict';
import test from 'node:test';
import { pickPage } from './debug-target.mjs';

const page = url => ({ type: 'page', url, webSocketDebuggerUrl: 'ws://127.0.0.1:9224/page' });
const avatar = page('app://-/index.html?initialRoute=%2Favatar-overlay');
const main = page('app://-/index.html');

test('selects the main Codex window even when the avatar overlay is listed first', () => {
  assert.equal(pickPage([avatar, main]), main);
  assert.equal(pickPage([main, avatar]), main);
});

test('waits for the main window rather than targeting an auxiliary page', () => {
  assert.equal(pickPage([avatar, page('about:blank'), page('https://example.com/index.html')]), null);
});
