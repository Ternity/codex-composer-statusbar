import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pickPage } from './debug-target.mjs';

const mode = process.argv[2] || 'enable';
assert(['enable', 'disable', 'verify', 'show', 'capture', 'capture-open', 'capture-context'].includes(mode), 'Use enable, disable, verify, show, capture, capture-open or capture-context');
const capture = mode.startsWith('capture');
assert(!capture || process.argv[3], 'Capture requires an output PNG path');
const pages = await (await fetch('http://127.0.0.1:9224/json/list', { signal: AbortSignal.timeout(5000) })).json();
const page = pickPage(pages);
assert(page, 'Open Codex through the statusbar launcher first');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.onopen = resolve;
  socket.onerror = reject;
});
let id = 0;
function call(method, params) {
  const request = ++id;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(method + ' timed out')), 5000);
    function finish(error, result) {
      clearTimeout(timer);
      socket.removeEventListener('message', receive);
      if (error) reject(error);
      else resolve(result);
    }
    function receive(event) {
      const reply = JSON.parse(event.data);
      if (reply.id !== request) return;
      const error = reply.error || reply.result?.exceptionDetails;
      finish(error && new Error(error.text || error.message), reply.result);
    }
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({ id:request, method, params }));
  });
}
async function evaluate(expression) {
  return (await call('Runtime.evaluate', { expression, returnByValue:true })).result.value;
}

try {
  if (mode === 'enable' || mode === 'disable') {
    const source = mode === 'enable' ? new URL('./overlay-codex.js', import.meta.url)
      : path.join(process.env.LOCALAPPDATA, 'Programs', 'codex-composer-statusbar', 'overlay-codex.js');
    const pricing = await readFile(new URL('./pricing-core.cjs', import.meta.url), 'utf8');
    const overlay = await readFile(source, 'utf8');
    await evaluate(pricing + '\n' + overlay);
    console.log('Overlay version ' + await evaluate('window.__codexSB?.version'));
  } else {
    const result = await evaluate(`(() => {
      const card = document.getElementById('cxsb-sidebar-preview');
      const bar = document.getElementById('cxsb-bar');
      if (!card || !bar) return null;
      const header = card.querySelector('.cxsb-side-toggle');
      const body = card.querySelector('#cxsb-sidebar-content');
      if (!header || !body) return null;
      const initiallyCollapsed = body.hidden;
      if (initiallyCollapsed) header.click();
      const panel = document.getElementById('cxsb-sidebar-panel');
      const buttons = [...card.querySelectorAll('[data-cxsb-side]')];
      const toggle = (button) => button.click();
      const expanded = () => buttons.filter(b => b.getAttribute('aria-expanded') === 'true');
      if (expanded().length) toggle(expanded()[0]);
      const sections = buttons.map(button => {
        toggle(button);
        const opened = !panel.hidden && expanded()[0] === button && card.contains(panel);
        const rows = panel.querySelectorAll('dt').length;
        const estimates = button.dataset.cxsbSide === 'context' ? [...panel.querySelectorAll('dd')].slice(2, 4).map(value => value.textContent) : undefined;
        toggle(button);
        return {section:button.dataset.cxsbSide, opened, rows, estimates, closed:panel.hidden};
      });
      toggle(buttons[0]);
      toggle(buttons[1]);
      const switched = expanded().length === 1 && expanded()[0] === buttons[1];
      const openHeight = card.getBoundingClientRect().height;
      header.click();
      const collapsed = header.getAttribute('aria-expanded') === 'false' && body.hidden &&
        body.getClientRects().length === 0 && card.getBoundingClientRect().height < openHeight &&
        localStorage.getItem('cxsb:sidebar-collapsed') === '1';
      header.click();
      const reopened = header.getAttribute('aria-expanded') === 'true' && !body.hidden &&
        !panel.hidden && expanded()[0] === buttons[1] && localStorage.getItem('cxsb:sidebar-collapsed') === '0';
      toggle(buttons[1]);
      if (${mode === 'show' || mode === 'capture-open'}) toggle(buttons[1]);
      if (${mode === 'capture-context'}) toggle(buttons.find(button => button.dataset.cxsbSide === 'context'));
      const rect = card.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      const parentRect = card.parentElement.getBoundingClientRect();
      const result = { sections, switched, collapsed, reopened, sidebarFit:rect.width <= parentRect.width && card.querySelectorAll('svg').length === 0, barVisible:barRect.width > 0,
        separate:rect.bottom <= barRect.top || rect.right <= barRect.left,
        clip:{ x:Math.floor(rect.x), y:Math.floor(rect.y), width:Math.floor(rect.width), height:Math.floor(rect.height), scale:1 } };
      if (${capture}) {
        const sample = card.cloneNode(true);
        sample.querySelector('[data-cxsb-side=cost] .cxsb-side-label span').textContent = '预估费用';
        const values = ['1.24M', '55 tok/s', '93%', '¥3.25', '42%'];
        for (const [index, value] of [...sample.querySelectorAll('.cxsb-side-value')].entries()) value.textContent = values[index];
        const details = ${mode === 'capture-context'}
          ? ['42.0% · 84K / 200K', '116K', '≈20K · 10.0%', '≈42K · 21.0%', '≈22K · 11.0%']
          : ['55 tok/s', '48 tok/s', '82 tok/s', '28.0s', '6.4s', '1.2s'];
        for (const [index, value] of [...sample.querySelectorAll('dd')].entries()) value.textContent = details[index] ?? '—';
        sample.querySelector('.cxsb-side-meter i').style.width = '42%';
        sample.dataset.captureSample = '';
        sample.style.cssText = 'position:fixed;z-index:2147483647;margin:0;left:' + rect.x + 'px;top:' + rect.y + 'px;width:' + rect.width + 'px;background:' + getComputedStyle(card.closest('[data-sidebar-primary-navigation]') ?? card).backgroundColor;
        const dark = matchMedia('(prefers-color-scheme: dark)').matches || getComputedStyle(card).color.match(/[0-9]+/g)?.slice(0,3).every(n => Number(n)>150);
        sample.style.background = dark ? '#222325' : '#f7f7f8';
        sample.style.color = getComputedStyle(card).color;
        document.body.append(sample);
        result.clip.height = Math.floor(sample.getBoundingClientRect().height);
      }
      if (initiallyCollapsed && ${mode !== 'show'}) header.click();
      return result;
    })()`);
    try {
      assert(result?.sections.length === 5 && result.sections.every(section => section.opened && section.closed && section.rows) &&
        result.switched && result.collapsed && result.reopened && result.sidebarFit && result.barVisible && result.separate, JSON.stringify(result));
      if (capture) {
        const { data } = await call('Page.captureScreenshot', { format:'png', clip:result.clip, captureBeyondViewport:false });
        await writeFile(process.argv[3], Buffer.from(data, 'base64'));
      }
    } finally {
      if (capture) await evaluate("document.querySelector('[data-capture-sample]')?.remove()");
    }
    console.log(JSON.stringify(result));
  }
} finally {
  socket.close();
}
