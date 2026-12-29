import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pricing from './pricing-core.cjs';

const pages = await (await fetch('http://127.0.0.1:9224/json/list')).json();
const page = pages.find(item => item.type === 'page' && item.url.startsWith('app://-/index.html'));
if (!page) throw Error('Codex page unavailable');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
let nextId = 0;
function evaluate(expression) {
  return new Promise((resolve, reject) => {
    const id = ++nextId, timer = setTimeout(() => reject(Error('timeout')), 5000);
    const receive = event => {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', receive);
      if (message.result?.exceptionDetails) reject(Error(message.result.exceptionDetails.text));
      else resolve(message.result?.result?.value);
    };
    ws.addEventListener('message', receive);
    ws.send(JSON.stringify({id, method:'Runtime.evaluate', params:{expression, returnByValue:true}}));
  });
}

const official = {
  input: 1, cached: 0.02, write: 0, output: 4,
  peak: { input: 2, cached: 0.04, write: 0, output: 8 },
  schedule: 'deepseek-cn'
};

try {
  const original = await evaluate(`localStorage.getItem('cxsb:prices:v1')`);
  const metrics = JSON.parse(await evaluate(`localStorage.getItem('cxsb:last')`));
  const model = metrics.pricingUsage?.find(group => group.model && group.usageByHour?.length)?.model || metrics.model;
  metrics.pricingUsage = (metrics.pricingUsage || []).filter(group => group.model === model);
  const prices = {...JSON.parse(original || '{}'), [model]: official};
  const expected = pricing.sessionCostBreakdown(metrics, id => prices[id])?.total;
  assert(expected != null && expected > 0, 'live metrics must have hourly usage and prices for the recorded models');
  const source = readFileSync(new URL('./overlay-codex.js', import.meta.url), 'utf8');
  const version = Number(/\bvar VERSION = (\d+);/.exec(source)?.[1]);
  assert.equal(await evaluate(`window.__codexSB?.version`), version);
  const result = await evaluate(`(() => {
    const key = 'cxsb:prices:v1', model = ${JSON.stringify(model)};
    const original = localStorage.getItem(key);
    const live = JSON.parse(localStorage.getItem("cxsb:last"));
    try {
      window.__codexSB.update({...live, subscriptionQuota:null, pricingUsage:(live.pricingUsage || []).filter(group => group.model === model)});
      document.body.click();
      document.querySelector('#cxsb-bar [data-panel=pricing]').click();
      const tip = document.getElementById('cxsb-tip');
      const picker = tip.querySelector('[data-price-model]');
      picker.value = model;
      picker.dispatchEvent(new Event('change', {bubbles:true}));
      const mode = tip.querySelector('[data-price-mode]');
      mode.value = 'peak';
      mode.dispatchEvent(new Event('change', {bubbles:true}));
      const section = tip.querySelector('[data-peak-section]');
      const base = { input:'1', cached:'0.02', write:'0', output:'4' };
      const peak = { input:'2', cached:'0.04', write:'0', output:'8' };
      for (const [field, value] of Object.entries(base)) tip.querySelector('[data-price="' + field + '"]').value = value;
      for (const [field, value] of Object.entries(peak)) tip.querySelector('[data-price-peak="' + field + '"]').value = value;
      tip.querySelector('[data-save-prices]').click();
      const saved = JSON.parse(localStorage.getItem(key))[model];
      const freshTip = document.getElementById('cxsb-tip');
      const amount = document.querySelector('#cxsb-bar [data-panel=pricing] > span:last-child').textContent;
      const okay = {
        peakSectionVisible: section.hidden === false,
        peakInputs: freshTip.querySelectorAll('[data-price-peak]').length,
        mode: freshTip.querySelector('[data-price-mode]').value,
        saved,
        amount,
        status: freshTip.querySelector('[data-price-status]').textContent
      };
      return okay;
    } finally {
      if (original == null) localStorage.removeItem(key); else localStorage.setItem(key, original);
      window.__codexSB.update(live);
      window.__codexSB.kick();
      document.body.click();
    }
  })()`);
  assert.equal(result.peakSectionVisible, true);
  assert.equal(result.peakInputs, 4);
  assert.equal(result.mode, 'peak');
  assert.deepEqual(result.saved, official);
  assert.equal(result.amount, expected.toFixed(2));
  assert.match(result.status, /已保存/);
  assert.equal(await evaluate(`localStorage.getItem('cxsb:prices:v1')`), original);
  console.log(JSON.stringify({pass:true, expectedLiveCost:Number(expected.toFixed(6)), peakSection:result.peakSectionVisible, peakInputs:result.peakInputs, restoredOriginalPrices:true}));
} finally {
  ws.close();
}
