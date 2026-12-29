const targets=await (await fetch('http://127.0.0.1:9224/json/list')).json();
const page=targets.find(x=>x.type==='page'&&x.url.startsWith('app://-/index.html'));
if(!page)throw Error('Codex page unavailable');
const socket=new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail;});
let id=0;
const evaluate=expression=>new Promise((ok,fail)=>{const n=++id,timer=setTimeout(()=>fail(Error('timeout')),5000);const handler=e=>{const msg=JSON.parse(e.data);if(msg.id!==n)return;clearTimeout(timer);socket.removeEventListener('message',handler);if(msg.result?.exceptionDetails)fail(Error(msg.result.exceptionDetails.text));else ok(msg.result?.result?.value);};socket.addEventListener('message',handler);socket.send(JSON.stringify({id:n,method:'Runtime.evaluate',params:{expression,returnByValue:true}}));});
try {
 const result=await evaluate(`(() => {
   const bar=document.getElementById('cxsb-bar');
   const prices=localStorage.getItem('cxsb:prices:v1');
   const tipVisible=()=>!!document.querySelector('#cxsb-tip')&&getComputedStyle(document.querySelector('#cxsb-tip')).display!=='none';
   document.body.click();
   const [cost,speed,context]=bar.querySelectorAll('.zcsb-seg');
   cost.click();
   const pricing=document.querySelector('#cxsb-tip');
   const subscription=cost.getAttribute('aria-label')==='订阅额度';
   const pricingOpen=tipVisible()&&(subscription ? pricing.innerText.includes('Codex 订阅额度') : pricing.querySelectorAll('[data-price]').length===4);
   cost.click();
   const pricingClosed=!tipVisible();
   cost.click();
   speed.querySelector('.zcsb-dot').click();
   const tip=document.querySelector('#cxsb-tip'), visible=tipVisible(), text=tip.innerText;
   const chart=tip.querySelector('[data-cxsb-chart]');
   const timings=tip.querySelector('.cxsb-timings');
   const timingsBelow=!!chart&&!!timings&&!!(chart.compareDocumentPosition(timings)&Node.DOCUMENT_POSITION_FOLLOWING);
   document.body.click();
   return {pricingOpen,pricingClosed,pricingSeparate:!tip.querySelector('[data-price-model]'),visible,timingsBelow,ordered:cost.dataset.panel==='pricing'&&speed.dataset.panel==='speed'&&context.dataset.panel==='context'&&bar.children.length===3,average:text.includes('平均速度'),peak:text.includes('峰值速度'),latest:text.includes('最近输出速度'),precision:/累计 Token\\s+(?:--|[0-9]+\\.[0-9]{2}[kMB]?)/.test(text),closed:!tipVisible(),pricesPreserved:prices===localStorage.getItem('cxsb:prices:v1')};
 })()`);
 console.log(JSON.stringify(result));if(!Object.values(result).every(Boolean))process.exitCode=1;
}finally{socket.close();}
