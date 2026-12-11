import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const pages = await (await fetch('http://127.0.0.1:9224/json/list')).json();
const page = pages.find(page => page.type === 'page' && page.url.startsWith('app://-/index.html'));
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
      if (error) reject(new Error(error.text || error.message));
      else resolve(reply.result);
    }
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({id:request, method, params}));
  });
}
async function evaluate(fn) {
  return (await call('Runtime.evaluate', {expression:'(' + fn.toString() + ')()', returnByValue:true})).result.value;
}
try {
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
    bar.querySelector('[data-panel=context]').click();
    const context = tip.innerText;
    return {first, last, speed, context, noChart:!tip.querySelector('canvas')};
  });
  assert.notEqual(data.first, data.last);
  assert.match(data.speed, /模型用时[\s\S]*工具用时[\s\S]*首 Token 延迟/);
  assert.match(data.context, /上下文窗口[\s\S]*缓存复用[\s\S]*最近请求未缓存/);
  assert(data.noChart);
  console.log('PASS: hover selects different rounds; speed and context open independently');
  if (process.argv.includes('--screenshots')) {
    for (const kind of ['speed', 'context']) {
      const result = await call('Runtime.evaluate', {
        expression:`(() => {
          document.body.click();
          document.querySelector('#cxsb-bar [data-panel=${kind}]').click();
          const tip = document.getElementById('cxsb-tip');
          tip.style.left = '12px'; tip.style.top = '12px';
          const copy = tip.cloneNode(true);
          copy.id = tip.id;
          copy.setAttribute('data-cxsb-demo', '');
          copy.querySelector('.cxsb-sub').textContent = '当前模型 · gpt-demo';
          const sample = ${JSON.stringify(kind)} === 'speed'
            ? ['8 / 183','9.9M','18.1% · 158k / 872k','156 tok/s','142 tok/s','190 tok/s','89%','¥3.64','12分35秒','20分43秒','2.6s']
            : ['18.1% · 158k / 872k','714k','157k · 99.3%','1.1k · 0.7%','未记录分类'];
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
      await writeFile(new URL('./docs/images/' + (kind === 'speed' ? 'statistics.png' : 'context.png'), import.meta.url), Buffer.from(image.data, 'base64'));
      await evaluate(() => document.querySelector('[data-cxsb-demo]')?.remove());
    }
  }
} finally {
  await evaluate(() => {
    document.querySelector('[data-cxsb-demo]')?.remove();
    document.body.click();
  }).catch(() => {});
  socket.close();
}
