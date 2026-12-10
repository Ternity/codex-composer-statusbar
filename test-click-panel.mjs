const targets=await (await fetch('http://127.0.0.1:9224/json/list')).json();
const page=targets.find(x=>x.type==='page'&&x.url.startsWith('app://-/index.html'));
if(!page)throw Error('Codex page unavailable');
const socket=new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail;});
let id=0;
const evaluate=expression=>new Promise((ok,fail)=>{const n=++id,timer=setTimeout(()=>fail(Error('timeout')),5000);const handler=e=>{const msg=JSON.parse(e.data);if(msg.id!==n)return;clearTimeout(timer);socket.removeEventListener('message',handler);if(msg.result?.exceptionDetails)fail(Error(msg.result.exceptionDetails.text));else ok(msg.result?.result?.value);};socket.addEventListener('message',handler);socket.send(JSON.stringify({id:n,method:'Runtime.evaluate',params:{expression,returnByValue:true}}));});
try {
 const result=await evaluate(`(() => {const bar=document.getElementById('cxsb-bar');const prices=localStorage.getItem('cxsb:prices:v1');const r=bar.getBoundingClientRect();document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.left+5,clientY:r.top+5}));let tip=document.getElementById('cxsb-tip');const hover=!!tip&&getComputedStyle(tip).display!=='none';bar.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+5,clientY:r.top+5}));tip=document.getElementById('cxsb-tip');const visible=!!tip&&getComputedStyle(tip).display!=='none';const text=tip?.innerText||'';const chart=!!tip?.querySelector('canvas[data-cxsb-chart]');document.body.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:5,clientY:5}));return {hover,visible,chart,average:text.includes('平均速度'),peak:text.includes('峰值速度'),latest:text.includes('最近输出速度'),closed:getComputedStyle(tip).display==='none',pricesPreserved:prices===localStorage.getItem('cxsb:prices:v1')};})()`);
 console.log(JSON.stringify(result));if(result.hover||!result.visible||!result.chart||!result.average||!result.peak||!result.latest||!result.closed||!result.pricesPreserved)process.exitCode=1;
}finally{socket.close();}
