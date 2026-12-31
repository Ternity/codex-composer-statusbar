import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { globSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pickPage } from './debug-target.mjs';

const pages = await (await fetch('http://127.0.0.1:9224/json/list')).json();
const page = pickPage(pages);
assert(page, 'Codex main window must be available');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.onopen = resolve;
  socket.onerror = reject;
});
let id = 0;
function call(method, params) {
  return new Promise((resolve, reject) => {
    const request = ++id;
    const timeout = setTimeout(() => {
      socket.removeEventListener('message', receive);
      reject(new Error(method + ' timed out'));
    }, 5000);
    function receive(event) {
      const reply = JSON.parse(event.data);
      if (reply.id !== request) return;
      socket.removeEventListener('message', receive);
      clearTimeout(timeout);
      const error = reply.error || reply.result?.exceptionDetails;
      if (error) reject(new Error(error.exception?.description || error.text || error.message));
      else resolve(reply.result);
    }
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({id:request, method, params}));
  });
}
async function evaluate(fn) {
  return (await call('Runtime.evaluate', {expression:'(' + fn.toString() + ')()', returnByValue:true, awaitPromise:true})).result.value;
}
if (process.argv.includes('--waiting')) {
  try {
    const state = await evaluate(() => {
      const bar = document.getElementById('cxsb-bar');
      const rect = bar.getBoundingClientRect();
      const inside = [...document.querySelectorAll('[data-composer-surface-variant]')].some(surface => {
        const bounds = surface.getBoundingClientRect();
        return rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
      });
      return { inside, text:bar.innerText, clip:{x:rect.left-5,y:rect.top-2,width:rect.width+10,height:rect.height+4,scale:1} };
    });
    assert(state.inside && state.clip.width > 10);
    assert.equal(state.text.trim(), '等待 Codex 会话…');
    if (process.argv.includes('--screenshots')) {
      const result = await call('Page.captureScreenshot', {format:'png', clip:state.clip});
      await writeFile(new URL('./docs/images/composer-waiting.png', import.meta.url), Buffer.from(result.data, 'base64'));
    }
    if (process.argv.includes('--diagnostics')) {
      const log = new URL('./statusbar-9224.log', import.meta.url);
      const size = () => statSync(log, {throwIfNoEntry:false})?.size ?? 0;
      const original = await evaluate(() => localStorage.getItem('cxsb:diagnostic-log'));
      try {
        await evaluate(() => document.querySelector('#cxsb-bar .cxsb-waiting').click());
        const settings = await evaluate(() => {
          const tip = document.getElementById('cxsb-tip');
          const rect = tip.getBoundingClientRect();
          return { hasSwitch:!!tip.querySelector('[data-cxsb-diagnostic]'), clip:{x:rect.left,y:rect.top,width:rect.width,height:rect.height,scale:1} };
        });
        assert(settings.hasSwitch && settings.clip.width > 0);
        if (process.argv.includes('--screenshots')) {
          const result = await call('Page.captureScreenshot', {format:'png', clip:settings.clip});
          await writeFile(new URL('./docs/images/diagnostics.png', import.meta.url), Buffer.from(result.data, 'base64'));
        }
        await evaluate(() => {
          const input = document.querySelector('[data-cxsb-diagnostic]');
          if (input.checked) input.click();
        });
        await new Promise(resolve => setTimeout(resolve, 3300));
        const before = size();
        await evaluate(() => document.querySelector('[data-cxsb-diagnostic]').click());
        await new Promise(resolve => setTimeout(resolve, 3300));
        assert(await evaluate(() => window.__codexSB.diagnostic().enabled));
        assert(size() > before || (size() < before && before >= 256 * 1024));
        assert.match(readFileSync(log, 'utf8').trim().split('\n').at(-1), /waiting-for-thread-data/);
        const enabledSize = size();
        await evaluate(() => document.querySelector('[data-cxsb-diagnostic]').click());
        await new Promise(resolve => setTimeout(resolve, 3300));
        assert.equal(await evaluate(() => window.__codexSB.diagnostic().enabled), false);
        assert.equal(size(), enabledSize);
        console.log('PASS: diagnostic checkbox enables and disables file logging without a restart');
      } finally {
        await call('Runtime.evaluate', {expression:`(() => {
          const original = ${JSON.stringify(original)}, key = 'cxsb:diagnostic-log';
          if (original === null) localStorage.removeItem(key); else localStorage.setItem(key, original);
          document.body.click();
        })()`});
      }
    }
    console.log('PASS: new composer shows a placeholder without stale metrics');
  } finally {
    socket.close();
  }
  process.exit(0);
}
try {
  const waitUntil = Date.now() + 15000;
  while (!(await evaluate(() => {
    const bar = document.querySelector('#cxsb-bar');
    return (bar?.getBoundingClientRect().width ?? 0) > 0 && !!bar.querySelector('[data-panel=context]');
  }))) {
    assert(Date.now() < waitUntil, 'Open a populated Codex conversation to verify the visible status bar');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  await call('DOM.enable', {});
  await call('CSS.enable', {});
  const {root} = await call('DOM.getDocument', {});
  async function highlight(index) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const {nodeIds} = await call('DOM.querySelectorAll', {nodeId:root.nodeId, selector:'#cxsb-bar > .zcsb-seg'});
      for (const [i, nodeId] of nodeIds.entries()) {
        await call('CSS.forcePseudoState', {nodeId, forcedPseudoClasses:i === index ? ['hover'] : []});
      }
      const colors = await evaluate(() => [...document.querySelector('#cxsb-bar').children].map(el => {
        getComputedStyle(el).backgroundColor;
        el.getAnimations().forEach(animation => animation.finish());
        return getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)';
      }));
      if (colors.length === 3 && colors.every((on, i) => on === (i === index))) return;
    }
    assert.fail('Each group must highlight independently');
  }
  const data = await evaluate(() => {
    const bar = document.getElementById('cxsb-bar');
    document.body.click();
    bar.querySelector('[data-panel=speed]').click();
    const tip = document.getElementById('cxsb-tip');
    const chart = tip.querySelector('canvas');
    const r = chart.getBoundingClientRect();
    const hover = x => {
      chart.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, clientX:x}));
      return tip.querySelector('[data-chart-round]').textContent;
    };
    const first = hover(r.left + 2), last = hover(r.right - 2);
    const speed = tip.innerText;
    const composer = [...document.querySelectorAll('[data-composer-surface-variant]')].filter(el => {
      const r = el.getBoundingClientRect(), css = getComputedStyle(el);
      return r.width > 60 && r.height > 6 && r.bottom > 0 && r.top < innerHeight && css.visibility !== 'hidden';
    }).sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
    const label = [...composer.querySelectorAll('[data-model-selection-label]')].find(el =>
      el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    const modelMatches = !label || tip.querySelector('.cxsb-sub').textContent === '当前模型 · ' + label.getAttribute('data-model-selection-label');
    bar.querySelector('[data-panel=context]').click();
    const context = tip.innerText;
    return {first, last, speed, context, modelMatches, noChart:!tip.querySelector('canvas')};
  });
  assert.notEqual(data.first, data.last);
  assert.match(data.speed, /模型用时[\s\S]*工具用时[\s\S]*首 Token 延迟/);
  assert.match(data.context, /上下文窗口[\s\S]*缓存复用[\s\S]*最近请求未缓存/);
  assert.match(data.context, /模型文本（估算）[\s\S]*工具调用与返回（估算）/);
  assert(data.noChart);
  assert(data.modelMatches, 'Model label must come from the active composer');
  console.log('PASS: hover selects different rounds; speed and context open independently');
  const billing = await call('Runtime.evaluate', {
    expression:`(() => {
      const original = JSON.parse(localStorage.getItem('cxsb:last'));
      const originalQuotaWindow = localStorage.getItem('cxsb:quota-window:v1');
      const originalBilling = localStorage.getItem('cxsb:billing-display:v1');
      const overlay = window.__codexSB;
      const tile = () => document.querySelector('#cxsb-sidebar-preview [data-cxsb-side=cost]');
      const bar = () => document.querySelector('#cxsb-bar [data-panel=pricing]');
      const tip = () => document.getElementById('cxsb-tip');
      const panel = () => document.getElementById('cxsb-sidebar-panel');
      const initiallyExpanded = tile()?.getAttribute('aria-expanded') === 'true';
      if (!tile()) return {noSidebar:true};
      function setBilling(value) {
        const select = tip().querySelector('[data-billing-display]');
        select.value = value;
        select.dispatchEvent(new Event('change', {bubbles:true}));
      }
      try {
        if (!initiallyExpanded) tile().click();
        overlay.update({...original, subscriptionQuota:null});
        document.body.click();
        bar().click();
        setBilling('auto');
        const thirdParty = bar().getAttribute('aria-label') === '费用与计价' && !!tip().querySelector('[data-price-model]');
        const sidePrices = panel().querySelector('[data-cxsb-open-prices]');
        sidePrices?.click();
        const sideSettings = !!sidePrices && tip().style.display === 'block' && !!tip().querySelector('[data-price-model]');
        let pricingClip;
        if (${process.argv.includes('--billing-screenshot')}) {
          const copy = tip().cloneNode(true);
          copy.dataset.cxsbBillingDemo = '';
          copy.style.left = '330px';
          copy.style.top = '12px';
          copy.style.maxHeight = 'none';
          copy.querySelector('[data-price-model]').replaceChildren(new Option('GPT Demo','gpt-demo'));
          copy.querySelector('[data-price-mode]').value = 'flat';
          copy.querySelector('[data-base-title]').hidden = true;
          copy.querySelector('[data-peak-section]').hidden = true;
          copy.querySelectorAll('input').forEach(input => { input.value = ''; });
          copy.querySelector('[data-price-note]').textContent = '输入按总输入扣除缓存读取和创建计算。';
          document.body.append(copy);
          const rect = copy.getBoundingClientRect();
          pricingClip = {x:rect.left,y:rect.top,width:rect.width,height:rect.height,scale:1};
        }
        setBilling('quota');
        const quotaPending = /待更新/.test(bar().innerText) && !tip().querySelector('[data-price-model]');
        setBilling('auto');
        const returnsToCost = bar().getAttribute('aria-label') === '费用与计价';
        const now = Date.now();
        overlay.update({...original, subscriptionQuota:{observedAt:now - 60000, credits:'120', windows:[
          {minutes:300,remaining:65,resetsAt:now+3600000},
          {minutes:10080,remaining:82,resetsAt:now+86400000}
        ]}});
        tip().querySelector('[data-quota-window-auto]')?.click();
        const native = bar().getAttribute('aria-label') === '订阅额度' && /Codex 订阅额度/.test(tip().innerText) &&
          !tip().querySelector('[data-price-model]') && /5 小时剩余[\\s\\S]*65%[\\s\\S]*每周剩余[\\s\\S]*82%/.test(tip().innerText);
        tip().querySelector('[data-quota-window-toggle]')?.click();
        const quotaSwitched = bar().innerText.includes('周 82%') && localStorage.getItem('cxsb:quota-window:v1') === 'week';
        tip().querySelector('[data-quota-window-auto]')?.click();
        const quotaAuto = bar().innerText.includes('5h 65%') && localStorage.getItem('cxsb:quota-window:v1') === 'auto';
        const sideQuota = /订阅额度/.test(tile().innerText) && /每周重置/.test(panel().innerText) && panel().querySelector('[data-cxsb-open-prices]')?.textContent === '展示设置';
        let clip;
        if (${process.argv.includes('--quota-screenshot')}) {
          const copy = tip().cloneNode(true);
          copy.dataset.cxsbQuotaDemo = '';
          copy.style.left = '12px';
          copy.style.top = '12px';
          copy.style.maxHeight = 'none';
          const values = ['65%', '12/11 19:05', '82%', '12/16 09:30', '120', '12/11 18:05'];
          copy.querySelectorAll('.zcsb-tip-v').forEach((element,index) => {
            element.textContent = values[index]; element.title = values[index];
          });
          document.body.append(copy);
          const rect = copy.getBoundingClientRect();
          clip = {x:rect.left,y:rect.top,width:rect.width,height:rect.height,scale:1};
        }
        overlay.update({...original, subscriptionQuota:{observedAt:now-7200000,credits:null,windows:[
          {minutes:300,remaining:65,resetsAt:now-1}
        ]}});
        const expired = /待更新/.test(bar().innerText) && !/65%/.test(tip().innerText);
        overlay.update({...original, subscriptionQuota:{observedAt:now, credits:null, windows:[
          {minutes:300,remaining:65,resetsAt:now+3600000},
          {minutes:10080,remaining:82,resetsAt:now+86400000}
        ]}});
        setBilling('cost');
        const forcedCost = bar().getAttribute('aria-label') === '费用与计价' &&
          !!tip().querySelector('[data-price-model]') && /预估费用/.test(tile().innerText);
        setBilling('auto');
        const returnsToQuota = bar().getAttribute('aria-label') === '订阅额度';
        if (originalQuotaWindow === '5h' || originalQuotaWindow === 'week') {
          const toggle = () => tip().querySelector('[data-quota-window-toggle]')?.click();
          toggle();
          if (originalQuotaWindow === '5h') toggle();
        }
        return {thirdParty,sideSettings,native,quotaSwitched,quotaAuto,sideQuota,expired,
          quotaPending,returnsToCost,forcedCost,returnsToQuota,clip,pricingClip};
      } finally {
        if (tip()?.querySelector('[data-billing-display]')) setBilling(originalBilling || 'auto');
        if (originalBilling === null) localStorage.removeItem('cxsb:billing-display:v1');
        overlay.update(original);
        if (originalQuotaWindow === null) localStorage.removeItem('cxsb:quota-window:v1');
        else localStorage.setItem('cxsb:quota-window:v1', originalQuotaWindow);
        if (!initiallyExpanded) tile().click();
        document.body.click();
      }
    })()`,
    returnByValue:true
  });
  const billingResult = billing.result.value;
  if (!billingResult?.noSidebar) {
    try {
      assert(billingResult?.thirdParty && billingResult.sideSettings && billingResult.native && billingResult.quotaSwitched && billingResult.quotaAuto && billingResult.sideQuota && billingResult.expired &&
        billingResult.quotaPending && billingResult.returnsToCost && billingResult.forcedCost && billingResult.returnsToQuota, JSON.stringify(billingResult));
      if (billingResult.pricingClip) {
        const screenshot = await call('Page.captureScreenshot', {format:'png',clip:billingResult.pricingClip});
        await writeFile(new URL('./docs/images/pricing.png', import.meta.url), Buffer.from(screenshot.data,'base64'));
      }
      if (billingResult.clip) {
        const screenshot = await call('Page.captureScreenshot', {format:'png',clip:billingResult.clip});
        await writeFile(new URL('./docs/images/subscription-quota.png', import.meta.url), Buffer.from(screenshot.data,'base64'));
      }
    } finally {
      await evaluate(() => document.querySelectorAll('[data-cxsb-quota-demo], [data-cxsb-billing-demo]').forEach(node => node.remove()));
    }
    console.log('PASS: quota, stale reset and third-party pricing work in the sidebar and bottom bar');
  }
  const groups = await evaluate(() => {
    document.body.click();
    const bar = document.querySelector('#cxsb-bar');
    const rect = bar.getBoundingClientRect();
    const ring = [...document.querySelectorAll('[data-composer-surface-variant] [role=img][aria-label]')]
      .find(el => /context usage|上下文用量/i.test(el.getAttribute('aria-label')) && el.getBoundingClientRect().width);
    const points = [...bar.children].map(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint((r.left+r.right)/2, (r.top+r.bottom)/2));
    });
    return { points, ringGap: ring ? ring.getBoundingClientRect().left - rect.right : null };
  });
  assert.equal(groups.points.length, 3);
  assert(groups.points.every(Boolean), 'All three groups must be pointer targets in the actual window');
  if (groups.ringGap !== null) assert(groups.ringGap >= 3 && groups.ringGap <= 9);
  // Some Electron windows do not acknowledge synthetic pointer movement. The
  // computed hover styles below still verify all three groups independently.
  await call('Input.dispatchMouseEvent', {type:'mouseMoved', x:3, y:3}).catch(error => {
    if (error.message !== 'Input.dispatchMouseEvent timed out') throw error;
  });
  for (let i = 0; i < 3; i++) {
    await highlight(i);
    assert.equal(await evaluate(() => getComputedStyle(document.getElementById('cxsb-tip')).display), 'none');
  }
  console.log('PASS: three independent hover pills, no hover popup, native ring spacing');
  const narrow = await evaluate(async () => {
    const bar = document.querySelector('#cxsb-bar');
    const ring = [...document.querySelectorAll('[data-composer-surface-variant] [role=img][aria-label]')]
      .find(el => /context usage|上下文用量/i.test(el.getAttribute('aria-label')) && el.getBoundingClientRect().width);
    if (!ring) return null;
    const surface = ring.closest('[data-composer-surface-variant]');
    const left = ring.getBoundingClientRect().right;
    const picker = [...surface.querySelectorAll('button,[role=button]')].find(el => {
      const r = el.getBoundingClientRect();
      return r.width > 40 && r.left >= left && r.bottom > surface.getBoundingClientRect().bottom - 45;
    });
    if (!picker) return null;
    const blocker = document.createElement('button');
    blocker.tabIndex = -1;
    blocker.setAttribute('aria-hidden', 'true');
    const ringBox = ring.getBoundingClientRect();
    const originalDensity = bar.dataset.density;
    const originalFont = bar.style.fontSize;
    bar.style.fontSize = '11px';
    bar.dataset.density = 'essential';
    const essentialWidth = Math.ceil(bar.getBoundingClientRect().width);
    bar.dataset.density = originalDensity;
    bar.style.fontSize = originalFont;
    blocker.style.cssText = 'position:fixed;pointer-events:none;opacity:0;width:24px;height:28px;padding:0;left:' +
      (ringBox.left - essentialWidth - 39) + 'px;top:' + (ringBox.top - 6) + 'px';
    const settle = async () => {
      window.__codexSB.kick();
      await new Promise(resolve => setTimeout(resolve, 120));
    };
    try {
      surface.append(blocker);
      await settle();
      const b = bar.getBoundingClientRect(), s = surface.getBoundingClientRect(), r = ring.getBoundingClientRect();
      const metrics = ['.zcsb-rounds', '[data-panel=speed] .zcsb-value', '.zcsb-control-cache',
        '[data-panel=pricing] .zcsb-value', '.zcsb-context-pct'].map(selector => {
        const metric = bar.querySelector(selector);
        return (metric?.getBoundingClientRect().width ?? 0) > 0 ? metric.textContent : '';
      });
      const icon = bar.querySelector('.zcsb-cache-icon svg').getBoundingClientRect();
      const cache = bar.querySelector('.zcsb-control-cache').getBoundingClientRect();
      const cacheIconVisible = icon.width > 0 && icon.height > 0 && icon.left >= b.left && icon.right <= cache.left;
      return { density: bar.dataset.density, visible: b.width > 0, inside: b.left >= s.left && b.bottom <= s.bottom && b.top >= s.top, gap:r.left - b.right, metrics, cacheIconVisible };
    } finally {
      blocker.remove();
      await settle();
    }
  });
  if (narrow) {
    assert.notEqual(narrow.density, 'full', JSON.stringify(narrow));
    assert(narrow.visible && narrow.inside && narrow.gap >= 3 && narrow.gap <= 9, JSON.stringify(narrow));
    assert.match(narrow.metrics[0], /\d+轮\s*\d+步/);
    assert.match(narrow.metrics[1], /(?:\d+|--) tok\/s/);
    assert.match(narrow.metrics[2], /^(?:\d+%|--)$/);
    assert.match(narrow.metrics[3], /^(?:\d+\.\d{2}|(?:5h |周 )?\d+(?:\.\d)?%|待更新|--)$/);
    assert.match(narrow.metrics[4], /^(?:\d+%|--)$/);
    assert(narrow.cacheIconVisible, 'The cache icon must remain visible to the left of the cache hit rate');
    console.log('PASS: compact bar retains cost, round/step counts, speed, cache hit rate, and context without covering the native ring');
  }
  if (process.argv.includes('--live-usage')) {
    const metrics = await evaluate(() => {
      const {sessionId, totalTokens} = JSON.parse(localStorage.getItem('cxsb:last'));
      return {sessionId, totalTokens};
    });
    assert.match(metrics.sessionId, /^[a-f0-9-]{36}$/i);
    const root = process.env.CXSB_CODEX_HOME || path.join(homedir(), '.codex');
    const files = globSync(['sessions/**/*.jsonl','archived_sessions/**/*.jsonl'], {cwd:root})
      .filter(file => file.includes(metrics.sessionId)).map(file => path.join(root,file))
      .sort((a,b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    assert(files.length, 'Current Codex rollout must exist');
    const snapshots = [];
    for (const line of readFileSync(files[0], 'utf8').split('\n')) {
      if (!line.includes('"type":"token_usage_record"')) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      const value = event.payload?.thread_token_usage?.total_tokens;
      if (event.type === 'token_usage_record' && event.payload.thread_id === metrics.sessionId && Number.isSafeInteger(value)) snapshots.push(value);
    }
    // The daemon polls the file, so the most recent request can land during verification.
    assert(snapshots.slice(-3).includes(metrics.totalTokens), 'Live metric must match a recent native checkpoint');
    console.log('PASS: live cumulative Token matches a Codex checkpoint for the selected conversation');
  }
  if (process.argv.includes('--screenshots') || process.argv.includes('--composer-screenshot') || process.argv.includes('--context-screenshot')) {
    await highlight(1);
    const composer = await evaluate(() => {
      const bar = document.querySelector('#cxsb-bar'), r = bar.getBoundingClientRect();
      const surface = [...document.querySelectorAll('[data-composer-surface-variant]')].find(el => {
        const rect = el.getBoundingClientRect();
        return rect.left <= r.left && rect.right >= r.right && rect.bottom >= r.bottom;
      });
      const box = surface.getBoundingClientRect();
      for (const [selector, demo] of [
        ['[data-panel=pricing] > span:last-child', '3.64'],
        ['.zcsb-rounds', '8轮 183步'],
        ['[data-panel=speed] .zcsb-num', '156'],
        ['.zcsb-control-cache', '89%'],
        ['.zcsb-context-pct', '18%'],
      ]) {
        const field = bar.querySelector(selector);
        field.dataset.demoOriginal = field.textContent;
        field.textContent = demo;
      }
      const x = Math.max(box.left, r.left - 14), y = r.top - 3;
      return {x,y,width:Math.min(box.right, r.right + 30)-x,height:r.height+6,scale:1};
    });
    const composerImage = await call('Page.captureScreenshot', {format:'png', clip:composer});
    await writeFile(new URL('./docs/images/composer.png', import.meta.url), Buffer.from(composerImage.data, 'base64'));
    await evaluate(() => {
      for (const field of document.querySelectorAll('#cxsb-bar [data-demo-original]')) {
        field.textContent = field.dataset.demoOriginal;
        delete field.dataset.demoOriginal;
      }
    });
    await highlight(-1);
    for (const kind of process.argv.includes('--screenshots') ? ['speed', 'context', 'pricing'] : process.argv.includes('--context-screenshot') ? ['context'] : []) {
      const result = await call('Runtime.evaluate', {
        expression:`(() => {
          document.body.click();
          document.querySelector('#cxsb-bar [data-panel=${kind}]').click();
          const tip = document.getElementById('cxsb-tip');
          tip.style.left = '12px'; tip.style.top = '12px';
          const copy = tip.cloneNode(true);
          copy.id = tip.id;
          copy.setAttribute('data-cxsb-demo', '');
          if (${kind !== 'pricing'}) copy.querySelector('.cxsb-sub').textContent = '当前模型 · gpt-demo';
          const sample = ${JSON.stringify(kind)} !== 'context'
            ? ['8 / 183','9.90M','18.1% · 158k / 872k','156 tok/s','142 tok/s','190 tok/s','89%','¥3.64','12 分 35 秒','20 分 43 秒','2.6s']
            : ['18.1% · 158k / 872k','714k','157k · 99.3%','1.1k · 0.7%','≈42k · 4.8%','≈76k · 8.7%','≈40k · 4.6%','—'];
          copy.querySelectorAll('input').forEach(input => { input.value = ''; });
          copy.querySelector('[data-price-model]')?.replaceChildren(new Option('DeepSeek V4.1 Flash（示例）','deepseek-flash'));
          if (${JSON.stringify(kind)} === 'pricing') {
            const mode = copy.querySelector('[data-price-mode]');
            if (mode) mode.value = 'peak';
            const section = copy.querySelector('[data-peak-section]');
            if (section) { section.hidden = false; section.style.display = ''; }
            const title = copy.querySelector('[data-base-title]');
            if (title) { title.hidden = false; title.style.display = ''; }
            const note = copy.querySelector('[data-price-note]');
            if (note) note.textContent = '峰谷按 DeepSeek 规则：北京时间周一至周五（不含中国法定节假日）09:00–12:00、14:00–18:00 为高峰，其余为空闲；按每条用量记录时间归小时估算。';
            const base = { input:'1', cached:'0.02', write:'0', output:'4' };
            const peak = { input:'2', cached:'0.04', write:'0', output:'8' };
            for (const [field, value] of Object.entries(base)) copy.querySelector('[data-price="' + field + '"]').value = value;
            for (const [field, value] of Object.entries(peak)) copy.querySelector('[data-price-peak="' + field + '"]').value = value;
          }
          copy.querySelectorAll('.zcsb-tip-v').forEach((row, i) => {
            row.textContent = sample[i]; row.title = sample[i];
          });
          const progress = copy.querySelector('.cxsb-progress span');
          if (progress) progress.style.width = '18.1%';
          if (copy.querySelector('canvas')) {
            const canvas = copy.querySelector('canvas'), ctx = canvas.getContext('2d');
            ctx.lineWidth = 3;
            [[28,45,54,39,56,48,50,72],[79,84,69,86,85,73,87,88]].forEach((values,index) => {
              ctx.strokeStyle = index ? '#9bc67e' : '#63a5ff';
              ctx.beginPath();
              values.forEach((value,i) => {
                const x=12+i*75, y=canvas.height-value;
                if(!i) ctx.moveTo(x,y);
                else ctx.bezierCurveTo(x-37,y+value-values[i-1],x-37,y,x,y);
              });
              ctx.stroke();
            });
            ctx.strokeStyle = '#8c8d98';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 5]);
            ctx.beginPath();
            ctx.moveTo(312, 0);
            ctx.lineTo(312, canvas.height);
            ctx.stroke();
            ctx.setLineDash([]);
            [[56, '#63a5ff'], [85, '#9bc67e']].forEach(([value, color]) => {
              ctx.fillStyle = color;
              ctx.beginPath();
              ctx.arc(312, canvas.height - value, 4, 0, 2 * Math.PI);
              ctx.fill();
            });
            copy.querySelector('[data-chart-round]').textContent = '#8 · gpt-demo';
            copy.querySelector('[data-chart-time]').textContent = '17:20:43';
            copy.querySelector('[data-chart-speed]').textContent = '速度 156.0 tok/s';
            copy.querySelector('[data-chart-cache]').textContent = '缓存 89.0%';
          }
          tip.style.display = 'none';
          document.body.append(copy);
          const r=copy.getBoundingClientRect();
          return {x:r.left,y:r.top,width:r.width,height:r.height,scale:1};
        })()`,
        returnByValue:true
      });
      const image = await call('Page.captureScreenshot', {format:'png', clip:result.result.value});
      await writeFile(new URL('./docs/images/' + ({speed:'statistics', context:'context', pricing:'pricing'}[kind]) + '.png', import.meta.url), Buffer.from(image.data, 'base64'));
      await evaluate(() => document.querySelector('[data-cxsb-demo]')?.remove());
    }
  }
} finally {
  await evaluate(() => {
    document.querySelector('[data-cxsb-demo]')?.remove();
    for (const field of document.querySelectorAll('#cxsb-bar [data-demo-original]')) {
      field.textContent = field.dataset.demoOriginal;
      delete field.dataset.demoOriginal;
    }
    document.body.click();
  }).catch(() => {});
  socket.close();
}
