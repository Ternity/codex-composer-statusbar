/*
 * Codex 底部数据统计条 —— 页面端覆盖层（由 codex-statusbar.mjs 通过 CDP 注入）
 *
 * 移植自 zcode-statusbar 的 overlay.js（ZCode 版，https://github.com/xyqmbyl/zcode-statusbar），
 * 摆放算法、自愈机制、悬浮「会话统计」面板全部保持一致；数据源换成 Codex（真实 rollout usage），
 * 条上「累计 tok/s」换成 Codex 更需要的「上下文占用」——数字仍全部由注入器
 * 从 state_5.sqlite / thread_history_1.sqlite / rollout jsonl 算好推过来，
 * 页面侧只负责画，不自己查任何数据。
 *
 * 设计约束（为了「一直适配」）：
 *   1. 不依赖 Codex app 的 DOM 结构：只把自己挂到 document.body 的同级位置，
 *      不插进 React 的根节点，因此不会被 React 的 diff 清掉，也不会破坏布局。
 *   2. 不依赖 app 的 hash 类名/选择器。结构探测只有两类：「哪个元素可编辑」
 *      （textarea / [contenteditable]），以及 codex-bg 已验证稳定的
 *      [data-composer-surface-variant]（输入框容器属性）作为兜底锚点。
 *   3. 不依赖打包后的 chunk 文件名。
 *   4. position: fixed —— app 改布局也不影响它。
 *   5. pointer-events: none —— 永远不会挡住 app 自己的按钮。
 *
 * 摆放方式：压在「输入框卡片」正下方的纯文字条，不画背景不画边框。
 *   横向：右端对齐输入框卡片的右端（不是窗口右端 —— 那是窗口右下角，
 *         离输入框还有几百像素，看着就不像「在输入框下面」）。
 *         对齐优先，只在条左端要被挤出屏幕时才往右收（v16）。
 *   纵向：先探出输入框卡片的实际下边界，把条放进它正下方 GAP=6px 处；
 *         实测卡片底下只有十几像素，所以先把卡片整体抬高一点（改包裹层的内边距，
 *         页面内运行时样式，可逆），再按剩余空间决定字号。
 * 这样 ZCode 以后改内边距/改布局，条会自己跟着落下去，而不是压住输入框。
 *
 * 条上显示什么（v15）：本问在前、累计在后。
 *   「本问 [图标] X tok/s · Y tok │ 累计 N 轮 N 步 · M tok/s │ [库图标] Z tok」
 *   本问 = 最近一轮（这一问问得值不值），累计 = 整个会话。数字都由注入器从
 *   ZCode 自己的统计表算好推过来，页面侧只负责画；m.hasTurn 为假时整段本问不画。
 *   本问正在跑（m.turnRunning）时图标转圈，数字还没落盘时显示 --，不拿上一轮充数。
 *   v17：本问的 tok 改成「主轮口径」，和本问 tok/s 同分子 —— 之前用的是
 *   turn_usage.output_tokens，它把这一轮里的上下文压缩也算进去，于是会并排出现
 *   「150 tok/s · 13k tok」（反推 87s，实际纯生成 98.6s，对不上）。
 *   压缩量移到 tooltip 说明，不丢信息。
 *
 * v18/v19：修「条压在输入框上」。
 *   症状：偶尔 padded=0 而 anchored=true，条被摆到输入框上沿之上，一直不恢复。
 *   根因不是「找不到空隙」，而是「腾空隙腾错了地方」：只有底边真的落在窗口底上的
 *   那一层，加 padding-bottom 才会把输入框卡片整体抬起来。卡片自己（底边 919 /
 *   窗口 935）不是那一层 —— 给它加内边距只是把它自己往上撑高，卡片下沿纹丝不动，
 *   底下还是只有 16px，条照样压住输入框。更糟的是它是自锁的：唯一的补救动作
 *   （腾空隙）失败了，下一拍量到的还是同一个位置。
 *   修法分两步，都不猜 ZCode 的结构：
 *     1) 选容器只看「底边贴不贴窗口底」，容差保持 2px（放宽容差反而会选中卡片自己，
 *        v18 第一版就是这么错的，有实测）；
 *     2) 写完内边距立刻自检：写完必须真的多出一块可以放条的空隙。没多出来就地还原、
 *        记住这层不能用，并让 layout() 走「宁可整条藏起来，也绝不压住输入框」那条路。
 *
 * v20：把「卡片底边」这件事量准，并且自检改量「空隙有没有出来」。
 *   用 _t\wrapcheck.mjs 把 v18 那个坏状态**主动造出来**（把承担底部留白的那层内边距
 *   清零，卡片就贴到窗口底），然后 dump 整条祖先链，发现两处都还能被骗过去：
 *     a) composerBox() 往上走时，第一个碰到「底边贴住窗口底」的祖先就停，把已经量到的
 *        最大底边当卡片底边。可是卡片贴底时，输入框自己那一层就是第一个贴底的祖先 ——
 *        于是它返回**输入框自己的底边**（863.9）而不是卡片底边（935.6），凭空多出 71px
 *        「空地」，条正好被摆进卡片内部（卡片背景 rgb(43,43,43)、圆角 16px，实测条
 *        落在卡片里、盖住底部那排按钮）。量到的卡片底边比输入框底边更靠下过才算找到了
 *        卡片下沿；一层都没找到就按那个贴底祖先的底边算 —— 空间为 0，老实藏起来。
 *     b) 自检比的是「卡片底边有没有往上走」（cb - b2.bottom）。选错容器时输入框会跟着
 *        卡片内边距一起往上挪，这个差值照样很大，自检被骗过去 → padded=1 但底下没地方。
 *        改成直接量剩余空隙（窗口底 - 卡片底边），和 layout() 用的是同一个数、同一把尺。
 *   两处合起来：坏状态下 padded=0 且整条隐藏，绝不落进卡片里。回归用例 _t\wrapcheck.mjs。
 *
 * v22：tooltip 复活。之前 render() 里认真拼了一大段说明（会话名、首字耗时、压缩量），
 *   挂在 el.title 上，但整条是 pointer-events:none，title 永远弹不出来——纯死代码。
 *   现在页面自己监听 mousemove：光标落进条的矩形时弹出一张自绘小卡片（同样
 *   pointer-events:none，不挡任何东西），挪开就消失；条隐藏/过期时卡片跟着撤。
 *
 * v23：悬浮卡片从「一串说明文字」升级成「会话统计」面板。
 *   条上只放得下三个数（本问 tok/s · 累计轮步 · 总 tok），再塞就看不清了；
 *   而「这个会话一共花了多少时间、多少花在等模型、多少花在跑工具、首字多慢、
 *   缓存省了多少」这些问题都是同一类、且都值得一眼看到。所以卡片改成：
 *     标题「会话统计」+ 五行指标（左标签右数值，右对齐、等宽数字）
 *     · 模型用时      Σ 主轮请求 duration_ms
 *     · 工具调用用时  Σ tool_usage.duration_ms
 *     · 首 token 平均 AVG(time_to_first_token_ms)，只统计真的等到过首字的请求
 *     · 输出速度      Σ output_tokens ÷ Σ(duration_ms − ttft_ms)，和条上同一个口径
 *     · 缓存命中      cache_read ÷ input
 *   下面再跟几条灰字附注（会话名/ID、本问明细、压缩量、累计输入输出），
 *   也就是 v22 那张卡片的原始内容——升级不丢信息，只是把它降级成附注。
 *   全部数字仍由注入器从 SQLite 算好推过来，页面侧只负责画；
 *   字段缺失时显示 `--`，绝不拿 0 冒充（刷新后先按 localStorage 旧值画的那一瞬，
 *   旧 payload 里没有这些字段）。
 *
 * 只显示在工作区：设置页是一层盖满窗口的浮层（工作区 DOM 连同输入框都还在底下），
 * 所以用 ZCode 的 data-testid（settings-page / settings-back-button /
 * settings-section-nav-*）判断「现在在设置里」，命中就把条藏起来并还回输入框的空隙。
 *
 * v24：修「条压在输入框卡片里的按钮排上」。
 *   新版 ZCode 换了输入框（data-testid v4-composer），在输入行和卡片之间垫了一个
 *   **高度为 0** 的过渡层（conversation-bottom-dock-transition 一族）。往上走祖先链
 *   遇到 height=0 就 break 的老逻辑，永远走不到那张真正画了底/圆角的卡片（底边 913），
 *   于是把输入行自己的底边（860）当成了卡片底边，凭空算出 75px「空地」——条被摆进
 *   卡片内部，正好盖住 872–900 那排工具按钮。
 *   修法：祖先链上 height=0 的层不可能是「跨到别块面板」，跳过继续往上；
 *   其余判据（贴底容差、画底卡片、高度上限）原样不动。腾空隙那一侧
 *   （findComposerWrap）同理 —— 卡片底边量准之后，贴底的 16px 内边距包裹层
 *   才会被选中，输入框抬起来，条才有地方放。
 *
 * 反应速度（v12）：切换页面靠的是 React 自己重排，不会发任何我们能直接听到的事件。
 * 之前只靠守护进程推送（≥1.2s）和 3s 心跳来复核，用户点一下返回，条要愣上一两秒才消失，
 * 手感很钝。现在补两条快路径：
 *   1) 交互踢一脚：click / pointerdown / keydown / popstate / hashchange 一冒出来就立刻
 *      layout()，并在随后 1s 内按几档延迟重算（React 提交、动画结束都在这一秒内落定）；
 *   2) 心跳从 3s 收到 500ms：万一某次切换完全不伴随交互（自动恢复会话、窗口重新可见），
 *      最迟半秒也该归位。layout() 本身是幂等的，重复调用只会读几次矩形，代价可忽略。
 *
 * 只暴露 window.__codexSB = { update, remove, version, kick, probe }。
 */
(function () {
  "use strict";

  var VERSION = 45;
  var PRICING = globalThis.CXSBPricing;
  if (!PRICING) throw new Error("pricing-core.cjs was not loaded before overlay-codex.js");
  if (window.__codexSB && window.__codexSB.version === VERSION) return;
  /* 页面上可能还挂着更早的版本（比如注入器刚升级、页面还没刷新）。
     它的定时器会继续和我们抢着改样式，所以先让它自己清理干净再装新版本。 */
  try {
    if (window.__codexSB && typeof window.__codexSB.remove === "function") window.__codexSB.remove();
  } catch (e) { /* ignore */ }

  var BAR_ID = "cxsb-bar";
  var TIP_ID = "cxsb-tip";
  var TIP_TITLE = "会话统计";
  var STYLE_ID = "cxsb-style";
  var SIDEBAR_ID = "cxsb-sidebar-preview";
  var SIDEBAR_PANEL_ID = "cxsb-sidebar-panel";
  var SIDEBAR_COLLAPSED_KEY = "cxsb:sidebar-collapsed";
  var QUOTA_WINDOW_KEY = "cxsb:quota-window:v1";
  var BILLING_DISPLAY_KEY = "cxsb:billing-display:v1";
  var billingOptions = [['auto', '自动'], ['quota', '订阅额度'], ['cost', '预估费用']];
  var billingDisplay = 'auto';
  try {
    var storedBillingDisplay = localStorage.getItem(BILLING_DISPLAY_KEY);
    if (billingOptions.some(function (option) { return option[0] === storedBillingDisplay; })) billingDisplay = storedBillingDisplay;
  } catch (e) {}
  var sidebarCard = null;
  var sidebarSection = '';
  var sidebarData = null;
  var sidebarPricingButton = null;
  var sidebarCollapsed = false;
  var quotaWindowMode = 'auto';
  try {
    var storedQuotaWindow = localStorage.getItem(QUOTA_WINDOW_KEY);
    if (storedQuotaWindow === '5h' || storedQuotaWindow === 'week' || storedQuotaWindow === 'auto') quotaWindowMode = storedQuotaWindow;
  } catch (e) {}
  try { sidebarCollapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'; } catch (e) {}
  var VISIBILITY_KEY = "cxsb:user-hidden";
  var DIAGNOSTIC_KEY = "cxsb:diagnostic-log";
  var diagnosticDefault = false;
  function diagnosticEnabled() {
    try {
      var preference = localStorage.getItem(DIAGNOSTIC_KEY);
      if (preference !== null) return preference === "1";
    } catch (error) {}
    return diagnosticDefault;
  }
  var userHidden = false;
  try { userHidden = localStorage.getItem(VISIBILITY_KEY) === "1"; } catch (e) {}
  var CACHE_KEY = "cxsb:last";
  /* render() 组装好的卡片内容 {rows:[[标签,值]…], notes:[…]}；
     tipOn 记录光标当前是否停在条上（悬浮卡片开关） */
  var lastTip = null;
  var tipOn = false;
  var panelKind = 'speed';
  var chartRound = null;

  /* 刷新页面后守护进程可能要过一会儿才推下一轮指标。
     这里把上一轮指标存在本地，重载后先按旧值画出来，避免中间空一段。 */
  function loadCache() {
    try {
      var s = window.localStorage && localStorage.getItem(CACHE_KEY);
      return s ? JSON.parse(s) : null;
    } catch (e) { return null; }
  }
  function saveCache(m) {
    try { if (window.localStorage && m) localStorage.setItem(CACHE_KEY, JSON.stringify(m)); } catch (e) { /* ignore */ }
  }

  var last = loadCache();

  /* ---------- 样式（主题自适应，不写死颜色） ---------- */
  function installStyle() {
    var st = document.getElementById(STYLE_ID);
    var css = [
      "#cxsb-sidebar-preview{box-sizing:border-box;display:block;min-width:0;margin:5px 0;padding:10px;border:1px solid color-mix(in srgb,currentColor 13%,transparent);border-radius:10px;background:color-mix(in srgb,currentColor 3%,transparent);color:inherit;font:12px/1.35 system-ui;container-type:inline-size}",
      "#cxsb-sidebar-preview h2{margin:0;font-size:12px;font-weight:650;letter-spacing:.015em}",
      "#cxsb-sidebar-preview .cxsb-side-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}",
      "#cxsb-sidebar-preview button{box-sizing:border-box;display:block;min-width:0;width:100%;appearance:none;border:1px solid transparent;border-radius:6px;padding:5px 7px;color:inherit;background:color-mix(in srgb,currentColor 5%,transparent);font:inherit;text-align:left;cursor:pointer}",
      "#cxsb-sidebar-preview button:hover,#cxsb-sidebar-preview button[aria-expanded=true]{background:color-mix(in srgb,currentColor 10%,transparent);border-color:color-mix(in srgb,currentColor 20%,transparent)}",
      "#cxsb-sidebar-preview button:focus-visible{outline:2px solid currentColor;outline-offset:-2px}",
      "#cxsb-sidebar-preview .cxsb-side-toggle{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 4px;min-height:24px;background:transparent;font-weight:inherit}",
      "#cxsb-sidebar-preview .cxsb-side-toggle[aria-expanded=true]{background:transparent;border-color:transparent}",
      "#cxsb-sidebar-preview .cxsb-side-toggle:hover{background:color-mix(in srgb,currentColor 8%,transparent)}",
      "#cxsb-sidebar-content{margin-top:7px}#cxsb-sidebar-content[hidden]{display:none}",
      "#cxsb-sidebar-preview .cxsb-side-label{display:flex;align-items:center;justify-content:space-between;gap:4px;color:color-mix(in srgb,currentColor 72%,transparent);font-size:11px}",
      "#cxsb-sidebar-preview .cxsb-side-chevron{flex:0 0 5px;width:5px;height:5px;margin-right:2px;border-right:1px solid;border-bottom:1px solid;transform:rotate(45deg)}",
      "#cxsb-sidebar-preview button[aria-expanded=true] .cxsb-side-chevron{transform:rotate(225deg)}",
      "#cxsb-sidebar-preview .cxsb-side-value{display:block;overflow-wrap:anywhere;font-size:14px;font-variant-numeric:tabular-nums;font-weight:650}",
      "#cxsb-sidebar-preview .cxsb-side-context{display:grid;grid-template-columns:auto minmax(10px,1fr) auto;gap:6px;align-items:center;margin-top:5px}",
      "#cxsb-sidebar-preview .cxsb-side-context .cxsb-side-value{font-size:12px;text-align:right}#cxsb-sidebar-preview .cxsb-side-context .cxsb-side-label{white-space:nowrap}",
      "#cxsb-sidebar-preview .cxsb-side-meter{display:block;height:3px;border-radius:3px;background:color-mix(in srgb,currentColor 15%,transparent);overflow:hidden}",
      "#cxsb-sidebar-preview .cxsb-side-meter i{display:block;height:100%;border-radius:inherit;background:#599d80}",
      "#cxsb-sidebar-preview .cxsb-side-meter i[data-level=warning]{background:#d59a3e}#cxsb-sidebar-preview .cxsb-side-meter i[data-level=critical]{background:#d36b70}",
      "#cxsb-sidebar-panel:not([hidden]){display:block;margin:8px 0 0;padding:8px 2px 1px;border-top:1px solid color-mix(in srgb,currentColor 13%,transparent)}",
      "#cxsb-sidebar-panel[hidden]{display:none}#cxsb-sidebar-panel dl{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px 8px;margin:0}",
      "#cxsb-sidebar-panel dt{font-size:11px;opacity:.75}#cxsb-sidebar-panel dd{margin:0;text-align:right;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}",
      "#cxsb-sidebar-panel [data-cxsb-open-prices]{width:auto;margin:8px 0 0 auto}",
      "#cxsb-sidebar-panel .cxsb-quota-controls{display:flex;gap:6px;justify-content:flex-end;margin-top:8px}",
      "#cxsb-sidebar-panel .cxsb-quota-controls button{width:auto;padding:4px 7px;font-size:11px}",
      "@container (width < 155px){#cxsb-sidebar-preview .cxsb-side-grid{grid-template-columns:1fr}#cxsb-sidebar-preview .cxsb-side-grid button{display:grid;grid-template-columns:1fr auto;align-items:center;gap:5px}#cxsb-sidebar-preview .cxsb-side-value{font-size:12px}}",
      "#" + BAR_ID + "{",
      // right/bottom 由 layout() 按输入框卡片实时写入，这里是还没探测到时的兜底值
      "  position:fixed; right:5px; bottom:8px; z-index:2147483647;",
      "  display:flex; align-items:center; gap:5px;",
      "  margin:0; padding:0; border:0; background:transparent;",
      "  font:500 13px/1.15 'Segoe UI Rounded','Microsoft YaHei UI','Segoe UI',sans-serif;",
      "  font-variant-numeric:tabular-nums;",
      "  letter-spacing:.01em; white-space:nowrap;",
       "  pointer-events:auto; user-select:none;",
      "  color:var(--zcsb-fg);",
      /* 无背景，用同色系的柔光保证压到聊天内容上也还看得清 */
      "  text-shadow:0 1px 2px var(--zcsb-shadow), 0 0 1px var(--zcsb-shadow);",
      "}",
      "#" + BAR_ID + " .cxsb-icon{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;flex:none;color:#94d8a5;line-height:1}",
      "#" + BAR_ID + " .cxsb-icon svg{display:block;width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}",
      "#" + BAR_ID + " .cxsb-cache-low{color:#ef9b9f}",
      "#" + BAR_ID + " .cxsb-cache-mid{color:#e8c46b}",
      "#" + BAR_ID + " .cxsb-cache-high{color:#8ed7a4}",
      "#" + BAR_ID + " .cxsb-cache-low .cxsb-icon,#" + BAR_ID + " .cxsb-cache-mid .cxsb-icon,#" + BAR_ID + " .cxsb-cache-high .cxsb-icon{color:inherit}",
      "#" + BAR_ID + " .cxsb-good{color:#55c98b}",
      "#" + BAR_ID + " .cxsb-warning{color:#efbd54}",
      "#" + BAR_ID + " .cxsb-critical{color:#f17175}",
       "#" + BAR_ID + " .zcsb-seg,#" + BAR_ID + " .zcsb-part{display:inline-flex;align-items:center;gap:.27em;flex:none;}",
       "#" + BAR_ID + " .zcsb-seg{gap:.45em;padding:4px .48em;border-radius:999px;transition:background-color .12s ease;}",
       "#" + BAR_ID + " .zcsb-seg:hover{background:var(--zcsb-hover);}",
       "#" + BAR_ID + " [data-panel]{cursor:pointer;}",
       "#" + BAR_ID + ":is([data-density=compact],[data-density=essential]){gap:2px;letter-spacing:0;}",
       "#" + BAR_ID + ":is([data-density=compact],[data-density=essential]) .zcsb-seg{gap:.25em;padding-inline:.28em;}",
       "#" + BAR_ID + ":is([data-density=compact],[data-density=essential]) .zcsb-cache-icon,#" + BAR_ID + ":is([data-density=compact],[data-density=essential]) .zcsb-cache-icon svg{width:12px;height:12px;}",
       "#" + BAR_ID + "[data-density=essential]{font-size:10px!important;gap:1px;}",
       "#" + BAR_ID + "[data-density=essential] .zcsb-seg{gap:.18em;padding-inline:.16em;}",
       "#" + BAR_ID + "[data-density=minimal] [data-panel=speed] > :not(.cxsb-icon){display:none;}",
       "#" + BAR_ID + "[data-density=minimal] :is([data-panel=pricing],[data-panel=context]){display:none;}",
       "#" + BAR_ID + " .zcsb-dot{opacity:.55;}",
      // 图标用 em：字号被收小时会跟着缩，不会把行撑歪
      "#" + BAR_ID + " .zcsb-ico{display:block; width:1em; height:1em; flex:0 0 auto; opacity:.8;}",
      "#" + BAR_ID + " .zcsb-num{font-weight:600;}",
      "#" + BAR_ID + " .zcsb-mut{opacity:.78; font-weight:400;}",
      "#" + BAR_ID + " .zcsb-off{opacity:.45;}",
      "#" + BAR_ID + ".zcsb-idle{opacity:.5;}",
      /* 注入器长时间没消息（被杀掉 / 崩了）就把自己藏起来，别留一串过期数字 */
      "#" + BAR_ID + ".zcsb-stale{display:none !important;}",
      /* 只在工作区显示：设置页（盖满整屏的那层）里不显示 */
      "#" + BAR_ID + ".zcsb-hidden{display:none !important;}",
      /* 上下文占用分档配色：WARN 琥珀、CRIT 红；亮暗主题各给一档可读的色值 */
      "#" + BAR_ID + " .zcsb-warn{color:#b45309;}",
      "#" + BAR_ID + " .zcsb-crit{color:#b91c1c;}",
      "html.zcsb-dark #" + BAR_ID + " .zcsb-warn{color:#f0b429;}",
      "html.zcsb-dark #" + BAR_ID + " .zcsb-crit{color:#ff7b72;}",
      "#" + BAR_ID + " .zcsb-spin{animation:zcsb-rot 2.4s linear infinite; transform-origin:50% 50%;}",
      "@keyframes zcsb-rot{to{transform:rotate(360deg);}}",
      "@media (prefers-reduced-motion: reduce){#" + BAR_ID + " .zcsb-spin{animation:none;}}",
      /* 亮色主题 */
       "#" + BAR_ID + "{--zcsb-fg:rgba(32,32,38,.88); --zcsb-shadow:rgba(255,255,255,.95);--zcsb-hover:rgba(0,0,0,.08);}",
      /* 暗色主题：按 ZCode 实际背景判定 */
       "html.zcsb-dark #" + BAR_ID + "{--zcsb-fg:rgba(242,242,247,.92); --zcsb-shadow:rgba(0,0,0,.85);--zcsb-hover:rgba(255,255,255,.13);}",
      /* 悬浮说明卡片：条本身鼠标穿透（title 弹不出来），这张卡片由 mousemove 驱动，
         同样 pointer-events:none —— 只显示，不拦截任何点击。 */
      "#" + TIP_ID + "{position:fixed; z-index:2147483647; display:none; max-width:460px;",
      "  width:min(304px,calc(100vw - 12px)); box-sizing:border-box; padding:12px; border:1px solid var(--zcsb-tip-line); border-radius:14px; text-align:left; overflow:auto;",
      "  font:400 12px/1.4 'Segoe UI','Microsoft YaHei UI',sans-serif; font-variant-numeric:tabular-nums;",
      "  pointer-events:auto; user-select:text;",
      "  background:var(--zcsb-tip-bg); color:var(--zcsb-tip-fg);",
      "  box-shadow:0 10px 28px rgba(0,0,0,.28);}",
      ":root{--zcsb-tip-bg:#fafafc; --zcsb-tip-fg:#282832; --cxsb-muted:#575862; --cxsb-speed:#1866d8; --cxsb-cache:#397221;}",
      "html.zcsb-dark{--zcsb-tip-bg:#18181c; --zcsb-tip-fg:#ededf2; --cxsb-muted:#afb0bb; --cxsb-speed:#63a5ff; --cxsb-cache:#9bc67e;}",
      /* v23：「会话统计」面板的内部排版。标题 + 两列网格（标签左、数值右且等宽对齐），
         附注之间用一条极淡的分隔线和上面的指标区分开。 */
      "#" + TIP_ID + " .zcsb-tip-h{font-weight:600; margin-bottom:5px; opacity:.95;}",
      "#" + TIP_ID + " .cxsb-sub{color:#999aa5;font-size:11px;margin-bottom:8px}",
      "#" + TIP_ID + " .cxsb-progress{height:5px;background:rgba(128,128,145,.25);border-radius:4px;overflow:hidden;margin:8px 0 12px}",
      "#" + TIP_ID + " .cxsb-progress span{display:block;height:100%;background:#5b9cff;border-radius:4px}",
      "#" + TIP_ID + " .cxsb-chart{background:rgba(130,130,145,.09);border:1px solid var(--zcsb-tip-line);border-radius:10px;padding:8px 9px;margin:9px 0 0}",
      "#" + TIP_ID + " .cxsb-chart canvas{display:block;width:100%;height:52px;margin:4px 0}",
      "#" + TIP_ID + " .cxsb-legend,#" + TIP_ID + " .cxsb-chart-head,#" + TIP_ID + " .cxsb-footer{display:flex;align-items:center;justify-content:space-between;gap:5px;font-size:11px;white-space:nowrap;color:var(--cxsb-muted)}",
      "#" + TIP_ID + " .cxsb-legend i{display:inline-block;width:9px;height:2px;border-radius:2px;margin-right:4px;vertical-align:middle;background:var(--cxsb-speed)}",
      "#" + TIP_ID + " .cxsb-legend span+span i{background:var(--cxsb-cache)}",
      "#" + TIP_ID + " .cxsb-footer{margin-top:8px}",
      "#" + TIP_ID + " .cxsb-footer kbd{font:inherit}",
      "#" + TIP_ID + " [data-cxsb-diagnostic]{appearance:auto;width:14px;height:14px;accent-color:#63a5ff;cursor:pointer;margin:0;}",
      "#" + BAR_ID + " .cxsb-waiting{font:inherit;color:inherit;border:0;padding:0;background:none;cursor:pointer;display:inline-flex;align-items:center;gap:5px;}",
      "#" + TIP_ID + " .cxsb-price-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:5px}",
      "#" + TIP_ID + " input:not([type=checkbox]){width:75px;box-sizing:border-box;color:inherit;background:rgba(130,130,145,.12);border:1px solid rgba(130,130,145,.3);border-radius:5px;padding:3px 5px;text-align:right;font:inherit}",
      "#" + TIP_ID + " select,#" + TIP_ID + " input[data-model-name]{width:100%;box-sizing:border-box;color:inherit;background:var(--zcsb-tip-bg);border:1px solid rgba(130,130,145,.45);border-radius:6px;padding:5px;text-align:left;font:inherit;margin-top:5px}",
      "#" + TIP_ID + " button{color:inherit;background:rgba(100,150,235,.25);border:1px solid rgba(130,160,220,.4);border-radius:6px;padding:3px 10px;font:inherit;cursor:pointer}",
      "#" + TIP_ID + " .cxsb-price-mode-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px}",
      "#" + TIP_ID + " select[data-price-mode],#" + TIP_ID + " select[data-billing-display]{width:auto;max-width:178px;margin-top:0;padding:3px 6px}",
      "#" + TIP_ID + " .cxsb-price-section{margin-top:8px;padding-top:7px;border-top:1px solid var(--zcsb-tip-line)}",
      "#" + TIP_ID + " .cxsb-quota-controls{display:flex;gap:6px;margin:8px 0 0}",
      "#" + TIP_ID + " .cxsb-quota-controls button{width:auto;padding:4px 7px;font:inherit;color:inherit;background:transparent;border:1px solid var(--zcsb-tip-line);border-radius:6px;cursor:pointer}",
      "#" + TIP_ID + " .cxsb-quota-controls button:hover{background:rgba(130,130,145,.12)}",
      "#" + TIP_ID + " .cxsb-price-section-title{font-weight:600;margin-bottom:2px}",
      "#" + TIP_ID + " .cxsb-price-msg{font-size:11px;color:#a8aab7;margin-top:6px;line-height:1.45}",
      "#" + TIP_ID + " .zcsb-tip-g{display:grid; grid-template-columns:max-content minmax(0,1fr); column-gap:12px; row-gap:4px; align-items:baseline;}",
       "#" + TIP_ID + " .cxsb-timings{margin-top:9px;}",
      "#" + TIP_ID + " .zcsb-tip-l{opacity:.72; white-space:nowrap;}",
      "#" + TIP_ID + " .zcsb-tip-v{font-weight:600; text-align:right; white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
      "#" + TIP_ID + " .zcsb-tip-n{margin-top:6px; padding-top:5px; border-top:1px solid var(--zcsb-tip-line); opacity:.78; font-size:11px; line-height:1.5;}",
      "#" + TIP_ID + " .zcsb-tip-n ~ .zcsb-tip-n{margin-top:2px; padding-top:0; border-top:0;}",
      ":root{--zcsb-tip-line:rgba(0,0,0,.12);}",
      "html.zcsb-dark{--zcsb-tip-line:rgba(255,255,255,.16);}",
    ].join("\n");
    if (st) {
      // 旧版本可能已经插过样式：直接覆盖，别让上一版的胶囊背景留在页面上
      if (st.textContent !== css) st.textContent = css;
      return;
    }
    st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ---------- 主题探测（不依赖 ZCode 的类名） ---------- */
  function isDark() {
    // 1) 显式属性
    var de = document.documentElement;
    var attr = (de.getAttribute("data-theme") || de.getAttribute("data-color-scheme") || "").toLowerCase();
    if (attr.indexOf("dark") !== -1) return true;
    if (attr.indexOf("light") !== -1) return false;
    if (de.classList && (de.classList.contains("dark") || de.classList.contains("theme-dark"))) return true;
    if (de.classList && (de.classList.contains("light") || de.classList.contains("theme-light"))) return false;
    // 2) 实测 body 背景亮度 —— 对 ZCode 改主题实现免疫
    try {
      var b = document.body;
      if (b) {
        var bg = getComputedStyle(b).backgroundColor;
        var m = bg && bg.match(/rgba?\(([^)]+)\)/);
        if (m) {
          var p = m[1].split(",").map(function (x) { return parseFloat(x); });
          var a = p.length > 3 ? p[3] : 1;
          if (a > 0.4) return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) < 128;
        }
      }
    } catch (e) { /* ignore */ }
    // 3) 系统偏好
    try { return !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches); } catch (e) { return false; }
  }

  function syncTheme() {
    var dark = isDark();
    document.documentElement.classList.toggle("zcsb-dark", dark);
  }

  /* ---------- 找输入框卡片的底边（不依赖类名） ---------- */
  /* 从「可编辑元素」往上走，走到那个还没有贴到窗口底部的面板为止。
     ZCode 的输入框卡片底边 = 919，它的包裹层底边 = 935（刚好是窗口底），
     所以「最后一个 bottom < 窗口高」的祖先就是卡片本身。返回 null 表示没找到。 */
  function composerBottom() {
    var b = composerBox();
    return b ? b.bottom : null;
  }

  /* 找不到输入框就返回 null；否则给出「输入框卡片」的下边界和右边界。
     right 用来把条对到输入框右端，这样它是在输入框正下方，而不是跑到窗口右下角。 */
  /* 「输入框卡片」＝编辑器外面那层**画了底/圆角**的盒子。这是 ZCode 真正用来包输入框的容器，
     不靠内部类名、不靠几何巧合，只看计算出来的漆：有实底背景，或者有圆角，而且高度是
     「一行输入框那一块」（<400px），不是整页容器。3.11.2 / 3.14.3 实测都只有一个这样的祖先，
     并且两版的位置、圆角、底色完全一致（README v21 段有实测数据）。 */
  function isPaintedCard(el, h) {
    if (!el || !h || h > 400) return false;
    var cs;
    try { cs = window.getComputedStyle(el); } catch (e) { return false; }
    if (!cs) return false;
    var rad = parseFloat(cs.borderTopLeftRadius || "0");
    if (rad > 0) return true;
    var m = /^rgba?\(([^)]+)\)$/.exec(cs.backgroundColor || "");
    if (!m) return false;
    var parts = m[1].split(",");
    var a = parts.length > 3 ? parseFloat(parts[3]) : 1;
    return !(a === 0);
  }

  function composerBox() {
    var eds, best = null, i;
    try {
      var surfaces = document.querySelectorAll('[data-composer-surface-variant]');
      for (var s = 0; s < surfaces.length; s++) {
        var surfaceRect = surfaces[s].getBoundingClientRect();
        if (surfaceRect.width >= 60 && surfaceRect.height >= 6 && surfaceRect.top < window.innerHeight && surfaceRect.bottom > 0 && getComputedStyle(surfaces[s]).visibility !== 'hidden' && (!best || surfaceRect.bottom > best.bottom)) {
          best = { bottom: surfaceRect.bottom, right: surfaceRect.right };
        }
      }
      if (best) return best;
    } catch (e) { }
    try {
      eds = document.querySelectorAll('textarea,[contenteditable="true"],[contenteditable=""],[data-composer-surface-variant]');
    } catch (e) { return null; }
    for (i = 0; i < eds.length; i++) {
      var e = eds[i], r, vh;
      try { r = e.getBoundingClientRect(); } catch (err) { continue; }
      vh = window.innerHeight || 0;
      if (!r || !vh) continue;
      if (r.width < 60 || r.height < 6) continue;
      if (r.bottom <= 0 || r.top >= vh) continue;   // 不可见
      var b = r.bottom, right = r.right, p = e.parentElement, n = 0, pinBottom = 0, edge = false, cardB = 0;
      while (p && p !== document.body && p !== document.documentElement && n < 14) {
        var pr;
        try { pr = p.getBoundingClientRect(); } catch (err2) { break; }
        /* v24：高度为 0 的层（新版输入框的过渡占位，实测 v4-composer 在输入行和卡片
           之间垫了一层）不可能是「跨到别块面板」，跳过继续往上，别把祖先链走断。 */
        if (!pr.height) { p = p.parentElement; n++; continue; }
        if (pr.width < r.width * 0.5) break;   // 已经跨到别块面板了
        if (pr.bottom >= vh - PIN_SLACK) { pinBottom = pr.bottom; break; }   // 到了贴底的包裹层，停
        /* Codex：输入框卡片没有画底（壁纸工具把它调成了透明），isPaintedCard 认不出，
           走链会继续往上把「垫内边距的贴底包裹层」自己的底边当成卡片底边 —— 那层钉死
           在窗口底，垫完内边距也不动，layout() 的空隙判断就永远卡在旧的 3.4px 上
           （Codex 实测踩坑）。所以贴底容差放到 PIN_TOL 命中包裹层时，直接取它的
           最后一个子元素的底边 —— 那就是输入框卡片真实落到的位置，垫多高跟多高。 */
        if (pr.bottom >= vh - PIN_TOL && !isPaintedCard(p, pr.height)) {
          var lastEl = p.lastElementChild, lr = null;
          try { lr = lastEl ? lastEl.getBoundingClientRect() : null; } catch (err3) { lr = null; }
          if (lr && lr.height && lr.width >= r.width * 0.5) {
            cardB = lr.bottom;
            if (lr.bottom > b) { b = lr.bottom; right = lr.right; }
            edge = true;
          } else {
            pinBottom = pr.bottom;
          }
          break;
        }
        /* v21：撞上画了底的输入框卡片，就**到此为止**。
           卡片底边就是权威答案，再往上走的每一层都是布局脚手架，它们的底边不属于输入框。
           3.11.2 里走上去正好撞到「贴住窗口底」的包裹层、提前 break，所以老代码没错；
           3.14.3 把会话栏往下垫了 4.1px，那层停在 930.9（窗口 935），贴底判定不再成立，
           于是老代码继续往上走、把 930.9 当成了卡片底边 —— 凭空多出 16px，条就被算成没地方放。
           改成认卡片之后，两版都返回卡片自己的底边（904.57 / 914.91）。 */
        if (isPaintedCard(p, pr.height)) {
          cardB = pr.bottom;
          if (pr.bottom > b) { b = pr.bottom; right = pr.right; }
          break;
        }
        // 再上一道保险：如果某一层已经比输入框本身高得多，那它是整块面板而不是卡片
        // （实测窄窗口下会走到一个高 15090px 的整页容器，它的底边绝不是卡片底边）。
        if (pr.height > Math.max(r.height * 8, 260)) break;
        // 「找到了卡片下沿」＝某一层的底边比输入框自己的底边明显更靠下（卡片留白/底部按钮排）。
        if (pr.bottom > r.bottom + 4) edge = true;
        if (pr.bottom > b) { b = pr.bottom; right = pr.right; }
        p = p.parentElement; n++;
      }
      /* v20：一层都没找到「比输入框更靠下的下沿」，说明输入框就坐在一个贴底的容器里，
         那个容器本身就是卡片（底边 935.6 = 窗口底）。这时绝不能拿输入框自己的底边
         冒充卡片底边 —— 那会凭空算出 71px 空地，把条摆进卡片内部、盖住底部按钮排。
         按那个贴底容器的底边算，空间为 0，layout() 会老实把整条藏起来。 */
      if (!edge && !cardB && pinBottom) b = pinBottom;
      if (best === null || b > best.bottom) best = { bottom: b, right: right };
    }
    return best;
  }

  /* ---------- 把输入框抬上去一点，给条腾出舒服的空隙 ---------- */
  /* ZCode 的输入框卡片底下只有 16px，塞一条 13px 的字进去太挤。
     所以找到「贴住窗口底、靠内边距留白」的那个包裹层，把它的 padding-bottom
     加厚，输入框就整体上移，底下自然出现一条宽松的空隙。
     这是页面内的运行时样式，可逆，也不改 ZCode 的任何文件。 */
  var hostEl = null;        // 被我们调过内边距的包裹层
  var hostBasePad = null;   // 它原本的 padding-bottom
  var hostTouched = false;  // 是否真的写过内联样式
  var rejectedEl = null;    // 加过内边距但卡片没动 → 这层选错了，别再选它
  var rejectedAt = null;    // 否决时的卡片底边（布局一动就自动解除否决）

  /* cb 是当前输入框卡片的底边。wrap 必须是「贴着窗口底、又只包住输入框那一小块」的
     容器。ZCode 在设置页 / 开着终端时，输入框并不在窗口底部（比如底边 618 / 窗口 935），
     这时从它往上走第一个贴底祖先会是整页容器（高 935），给整页加内边距毫无意义还会挤压内容。
     所以要额外满足：容器高度不能比「窗口底 - 输入框底」大太多。 */
  /* 「贴住窗口底」的容差必须小（PIN_SLACK=2），这里有个真实踩过的坑：
     只有底边真的落在窗口底上的那一层，给它加 padding-bottom 才会把输入框卡片**
     整体抬起来**。底边悬在窗口中间（比如卡片自己，底边 919 / 窗口 935）的那一层，
     加内边距只是把它自己往上撑高，卡片下沿纹丝不动 —— 于是 padded 显示 1，
     看上去「腾到了地方」，实际底下还是只有 16px，条照样压住输入框。
     v18 的第一版就是把容差放到 40px「防抖动」，正好选到了卡片自己，踩了这个坑。
     所以：容差保持 2px；选错了靠 reserveRoom 里的自检兜底。 */
  /* v21：「贴住窗口底」的容差分两个用途，别再共用一个常量。
     - 探测卡片底边（composerBox）：仍然认 PIN_SLACK=2，越紧越好；
     - 挑「加内边距的那一层」（这里）：要容得下 ZCode 自己把会话栏往下垫的那点余量。
       3.14.3 实测那层停在 930.9（窗口 935）＝差 4.1px，PIN_SLACK=2 挑不到它，
       于是 padded 一直是 0；把它放到 PIN_TOL=8 就够了，而卡片底边在 3.14.3 是 914.91
       （差 20.09）、在 3.11.2 是 904.57（差 30.4），都远在 8px 之外 ——
       所以放宽到 8 仍然不会误选卡片本身，另外还显式排掉「画了底的卡片」。
     选错的代价由 reserveRoom 里的 space2 自检兜底（量的是真空隙，不是代理量）。 */
  var PIN_TOL = 8;
  function findComposerWrap(cb) {
    var eds, i, vh = window.innerHeight || 0;
    var budget = (cb === null || cb === undefined) ? 0 : (vh - cb) + 220;
    try {
      eds = document.querySelectorAll('textarea,[contenteditable="true"],[contenteditable=""],[data-composer-surface-variant]');
    } catch (e) { return null; }
    for (i = 0; i < eds.length; i++) {
      var e = eds[i], r;
      try { r = e.getBoundingClientRect(); } catch (err) { continue; }
      if (!r || !vh || r.width < 60 || r.height < 6) continue;
      if (r.bottom <= 0 || r.top >= vh) continue;   // 不可见
      var p = e.parentElement, n = 0;
      while (p && p !== document.body && p !== document.documentElement && n < 16) {
        var pr;
        try { pr = p.getBoundingClientRect(); } catch (err2) { break; }
        if (!pr.height) { p = p.parentElement; n++; continue; }   // v24：零高度过渡层跳过，别走断
        if (pr.width < r.width * 0.5) break;      // 跨到别块面板了
        if (pr.bottom >= vh - PIN_TOL && !isPaintedCard(p, pr.height)) {   // 贴住窗口底、且不是卡片自己
          if (!budget || pr.height > budget) break;              // 是整页容器，不是输入框包裹层
          return p;
        }
        p = p.parentElement; n++;
      }
    }
    return null;
  }

  function reserveRoom(el, cb) {
    // Codex 保留切换前的聊天 DOM；旧包裹层仍 connected，但已经没有可见布局。
    // 先归还旧层的内边距，再为当前可见的输入框重新选层，避免统计条永久隐藏。
    if (hostEl) {
      var hostRect = hostEl.getBoundingClientRect();
      if (!document.body.contains(hostEl) || !hostRect.width || !hostRect.height) releaseRoom();
    }
    // 输入框不在窗口底部（设置页、终端面板展开、分栏）→ 没有可腾的空隙，一律还原
    var vh = vhNow();
    if (cb === null || cb === undefined || !vh || (vh - cb) > BOTTOM_ZONE) {
      releaseRoom();
      return;
    }
    // 否决是有时效的：布局一动（卡片底边挪了）就当没否决过，重新试一次，
    // 否则窗口从「坏状态」恢复之后条会永远不回来。
    if (rejectedEl && (rejectedAt === null || Math.abs(cb - rejectedAt) > 4)) {
      rejectedEl = null; rejectedAt = null;
    }
    if (!hostEl) {
      var w = findComposerWrap(cb);
      if (!w) return;                       // 没找到就别乱改，layout() 会走收字号那条路
      if (w === rejectedEl) return;         // 这层试过、没用 → 交给 layout() 走「藏起来」
      hostEl = w;
      // 守护进程重启 / 覆盖层重装时，页面上可能已经有我们上一版写下的内联值。
      // 所以把「原始内边距」记在 dataset 上，之后再读就以它为准，避免越加越厚。
      var kept = null;
      try { kept = w.dataset ? w.dataset.zcsbBasePad : null; } catch (e) { kept = null; }
      if (kept !== null && kept !== undefined && isFinite(parseFloat(kept))) {
        hostBasePad = parseFloat(kept);
      } else {
        hostBasePad = parseFloat(getComputedStyle(w).paddingBottom) || 0;
        try { if (w.dataset) w.dataset.zcsbBasePad = String(hostBasePad); } catch (e) { /* ignore */ }
      }
    }
    // 想要的空隙总高 = 间隙 + 条高 + 离窗口底的余量（再留 2px 余量：
    // 卡片底边常带小数，卡着整数要地方会让字号被舍掉一整级）。
    // 这里固定用 BASE_FS 算，不看 el 当前字号：否则「收字号 → 少腾地方 → 更挤」会互相追着跑。
    var h = Math.ceil(BASE_FS * 1.15);
    var want = GAP + h + TAIL + 2;
    // Codex 的输入框离窗口底可能只有几像素（实测 3.4px，ZCode 是 16px）——只按
    // 「条本身要多高」算 want，补不出自检要的空隙，条就永远出不来。把「当前已有的
    // 空隙」也算进：目标内边距 = 原始内边距 +（自检需要的空隙 − 现在已有的空隙）+ 2px。
    var needSpace = GAP + h + MIN_BOTTOM;
    var curSpace = (cb === null || cb === undefined) ? 0 : (vhNow() - cb);
    if (curSpace < needSpace) want += needSpace - curSpace + 2;
    // 只加不减：app 自己留得比我们想要的还宽，就听它的
    var target = Math.max(hostBasePad, Math.min(hostBasePad + MAX_LIFT, want));
    var now = parseFloat(getComputedStyle(hostEl).paddingBottom) || 0;
    if (Math.abs(now - target) > 0.5) {
      hostEl.style.paddingBottom = target + "px";
      hostTouched = true;
      /* 自检（v18 加、v20 改成量空隙）：写完内边距，底下必须真的多出一块放得下条的空隙。
         Codex 页面里有两个可编辑元素（主 composer + 它内部的次级输入框），composerBox()
         跨编辑器取最大底边 —— 次级输入框的祖先链不走我们垫的这一层，会把量出来的空隙
         拉回原值，自检被它骗过去 → 好好的垫层被否决，条永远出不来（Codex 实测踩坑）。
         所以这里只量「被垫这一层的最后一个子元素」的底边 —— 那就是输入框卡片真实落到的
         地方，window 底减它就是真实空隙，别的编辑器污染不到。 */
      var b2el = hostEl.lastElementChild;
      var b2r = null;
      try { b2r = b2el ? b2el.getBoundingClientRect() : null; } catch (e) { b2r = null; }
      var need = GAP + Math.ceil(BASE_FS * 1.15) + MIN_BOTTOM;
      var space2 = (b2r && isFinite(b2r.bottom)) ? (vhNow() - b2r.bottom) : -1;
      if (space2 + 0.5 < need) {
        try { hostEl.style.paddingBottom = ""; } catch (e) { /* ignore */ }
        try { if (hostEl.dataset) delete hostEl.dataset.zcsbBasePad; } catch (e) { /* ignore */ }
        rejectedEl = hostEl; rejectedAt = cb;
        hostEl = null; hostBasePad = null; hostTouched = false;
      }
    }
  }

  function releaseRoom() {
    if (hostEl) {
      try { hostEl.style.paddingBottom = ""; } catch (e) { /* ignore */ }
      try { if (hostEl.dataset) delete hostEl.dataset.zcsbBasePad; } catch (e) { /* ignore */ }
    }
    hostEl = null; hostBasePad = null; hostTouched = false;
  }

  /* ---------- 摆放：塞进输入框正下方那条空隙 ---------- */
  var BASE_FS = 13;      // 目标字号（比之前大 2px，远看也认得出）
  var MIN_FS = 11;       // 空隙实在不够时才收字号，但不再缩到看不清
  var GAP = 6;           // 条顶边离输入框卡片的底边
  var TAIL = 8;          // 条底边距离窗口底要留的余量（腾空隙时按这个算）
  var MIN_BOTTOM = 3;    // 条底边至少离窗口底这么远
  var MIN_RIGHT = 5;     // 贴右时至少留这么宽
  var BAR_BOTTOM = 8;    // 极端时序下（两次探测之间输入框刚好挪走）才用到的兜底位置
  var MAX_LIFT = 28;     // 最多把输入框抬高多少（防止在陌生布局上乱改）
  var BOTTOM_ZONE = 160; // 输入框卡片底边离窗口底超过这个距离，就认为它不在底部（设置页/终端页），不腾空隙
  // 「往上走时怎么算『贴住窗口底了』」的容差。本来写的是 0.5px，实测会把条摆歪（见 README v14）：
  // 窗口拖窄后包裹层底边是 934.385 / 视口 935，差 0.615px —— 差一点点就判不出「贴底」，
  // 于是往上多走一层，把包裹层的底边/右端当成了输入框卡片的（右端差 16px、底边差 30px）。
  // 而且这个小数每次量都可能变，判定就来回翻：条一会儿对一会儿歪、内边距一会儿有一会儿没。
  var PIN_SLACK = 2;     // 2px 足够覆盖亚像素抖动，又不会把「真的没贴底」误判成贴底

  function vhNow() { return window.innerHeight || 0; }

  /* 「现在是不是在工作区里对着输入框」的唯一判据：输入框贴不贴窗口底。
     欢迎页 / 项目列表 / 新建任务页的输入框在窗口中间（实测卡片底边 632、窗口 935，
     差 303px），终端面板展开、设置页盖层也一样不贴底。条的全部意义就是贴在输入框
     正下方，没有贴底的输入框时它只能缩在窗口角上挡东西 —— 那就整条不显示（v11）。 */
  function composerAnchored() {
    var b = composerBox(), vh = vhNow();
    return !!(b && vh && (vh - b.bottom) <= BOTTOM_ZONE);
  }

  /* 距离上一次推送多久算「注入器没了」。lastSeen 在脚本末尾才赋值，
     这里用 NaN 比较得 false 兜住「还没赋上」的瞬间。 */
  function staleNow() { return Date.now() - lastSeen > STALE_MS; }

  /* 条的右端 = 窗口宽 - 输入框卡片右端。这样条压在输入框正下方，而不是窗口右下角。
     box 为 null（没探到输入框）时退回右贴边。
     这里**故意允许算出负数**：窗口比 ZCode 自己的布局还窄时，输入框右端本来就在
     视口外面（实测 520px 窗口里输入框右端在 550），条跟着它对、跟着它一起被切，
     好过滑到屏幕左边去 —— 那会让「本问」那段先被吃掉（v16 之前就是这样）。 */
  function alignRight(box, vw) {
    if (!box || !vw) return MIN_RIGHT;
    var r = vw - box.right;
    if (!isFinite(r)) return MIN_RIGHT;
    return Math.round(r);
  }

  /* ---------- 判断「现在不在工作区」 ---------- */
  /* 设置页不是「另一个页面」，而是一层盖满窗口的浮层：工作区的 DOM 还在底下活着，
     连输入框元素都还在（实测设置页里的 contenteditable 依然有 rect），所以
     「探不到输入框」这种信号根本判不出来。ZCode 给设置页留了 data-testid ——
     这是人写的稳定钩子，不是 hash 过的类名。三个信号任一成立即视为在设置里；
     万一以后 ZCode 把它们改名了，退化结果只是「设置页里又会显示出来」，
     不会影响工作区，也不会碰坏任何别的东西。 */
  function isShown(el) {
    if (!el) return false;
    try {
      if (el.hasAttribute && el.hasAttribute("hidden")) return false;
      var r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      var s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) === 0) return false;
      // 设置页是满屏盖层：占不到大半个窗口就不算（避免动画、过渡态误判）
      var vw = window.innerWidth || 0, vh = window.innerHeight || 0;
      return r.width >= vw * 0.5 && r.height >= vh * 0.5;
    } catch (e) { return false; }
  }

  function settingsOpen() {
    /* Codex app 里没有 ZCode 那几个 data-testid 钩子；设置页这类满屏盖层出现时
       输入框通常不贴底，composerAnchored() 已经会把条藏起来，这里恒返回 false。 */
    return false;
  }

  /* 藏 / 显示。统一走 class，这样 ensure() 重建节点、看门狗、心跳三条路径
     都以 layout() 的判定为准，不会各说各话（v9 前就是栽在「只有一条路径会加
     class」上）。 */
  function setHidden(el, on) {
    if (on && tipOn) { tipOn = false; hideTip(); }   // 条藏起来的同时把悬浮卡片收掉
    if (!el || !el.classList) return;
    if (on) { if (!el.classList.contains("zcsb-hidden")) el.classList.add("zcsb-hidden"); }
    else if (el.classList.contains("zcsb-hidden")) el.classList.remove("zcsb-hidden");
  }

  function visibleComposerSurface() {
    return Array.from(document.querySelectorAll('[data-composer-surface-variant]')).filter(function (surface) {
      var rect = surface.getBoundingClientRect();
      var style = getComputedStyle(surface);
      return rect.width > 60 && rect.height > 6 && rect.bottom > 0 && rect.top < window.innerHeight && style.visibility !== 'hidden' && style.display !== 'none';
    }).sort(function (first, second) {
      return second.getBoundingClientRect().bottom - first.getBoundingClientRect().bottom;
    })[0] || null;
  }

  function contextRing(surface) {
    return surface && Array.from(surface.querySelectorAll('[role="img"][aria-label]')).find(function (element) {
      return /context usage|上下文用量/i.test(element.getAttribute('aria-label') || '') && element.getBoundingClientRect().width > 0;
    });
  }
  function selectedLocalThread() {
    var surface = visibleComposerSurface();
    var root = surface && surface.closest('[data-codex-composer-root]');
    var markers = root ? root.querySelectorAll('[data-above-composer-conversation-id]') : [];
    if (markers.length) {
      var id = markers.length === 1 && markers[0].getAttribute('data-above-composer-conversation-id');
      if (id) return /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(id) ? { id:id.toLowerCase(), pending:false } : null;
      if (markers.length > 1) return null;
    }
    var rows = Array.from(document.querySelectorAll('[data-app-action-sidebar-thread-selected="true"][data-app-action-sidebar-thread-id]')).filter(function (row) { var rect = row.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && getComputedStyle(row).visibility !== 'hidden'; });
    var match = rows.length === 1 && /^local:(?:(client-new-thread):)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(rows[0].getAttribute('data-app-action-sidebar-thread-id') || '');
    return match ? { id:match[2].toLowerCase(), pending:!!match[1] } : null;
  }
  function layout(el) {
    if (!el) return;
    if (userHidden) { setHidden(el, true); releaseRoom(); return; }
    var active = selectedLocalThread();
    var matched = active && !active.pending && last && last.sessionId && active.id === String(last.sessionId).toLowerCase();
    var pending = active && el.classList.contains('zcsb-idle');
    if (!matched && !pending) { setHidden(el, true); releaseRoom(); return; }
    var surface = visibleComposerSurface();
    if (surface) {
      var sr = surface.getBoundingClientRect();
      if (sr.width > 60 && sr.height > 6 && !settingsOpen()) {
        releaseRoom();
        var controls = Array.from(surface.querySelectorAll('button,[role="button"],[role="img"][aria-label]')).map(function (button) { return button.getBoundingClientRect(); }).filter(function (r) { return r.width > 0 && r.height > 0 && r.bottom > sr.bottom - 45 && r.top < sr.bottom; }).sort(function (a,b) { return a.left-b.left; });
        var gapLeft = sr.left + 8, gapRight = sr.right - 8, maxGap = 0;
        for (var k = 0; k <= controls.length; k++) {
          var edge = k < controls.length ? controls[k].left : sr.right - 8;
          if (edge - gapLeft > maxGap) { maxGap = edge - gapLeft; gapRight = edge; }
          if (k < controls.length) gapLeft = Math.max(gapLeft, controls[k].right);
        }
        var ring = contextRing(surface);
        if (ring) {
          gapRight = ring.getBoundingClientRect().left;
          maxGap = gapRight - controls.reduce(function (left, control) {
            return control.left < gapRight ? Math.max(left, control.right) : left;
          }, sr.left + 8);
        }
        var available = Math.floor(maxGap - 12);
        el.style.fontSize = available < 288 ? '11px' : '12px';
        el.style.right = Math.round(window.innerWidth - gapRight + 6) + 'px';
        el.style.maxWidth = 'none';
        el.style.overflow = 'hidden';
        // Measure synchronously without closing an open panel; the model picker
        // can leave too little room for the full bar even in a maximized window.
        el.classList.remove('zcsb-hidden');
        var densities = ['full', 'compact', 'essential', 'minimal'];
        var fits = densities.some(function (density) {
          el.dataset.density = density;
          return available > 0 && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().width <= available;
        });
        setHidden(el, !fits);
        var row = controls.find(function (r) { return r.height >= 20; });
        var rowCenter = row ? (row.top + row.bottom) / 2 : sr.bottom - 22;
        el.style.bottom = Math.round(window.innerHeight - rowCenter - el.getBoundingClientRect().height / 2) + 'px';
        return;
      }
    }
    setHidden(el, true);
    releaseRoom();
    return;
  }

  /* ---------- 图标（内联 SVG，无外部资源） ---------- */
  function svg(inner, cls) {
    return '<svg class="zcsb-ico' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true">' + inner + "</svg>";
  }
  var ICO_GAUGE_INNER = '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>';
  var ICO_GAUGE = svg(ICO_GAUGE_INNER);
  /* 本问正在跑的时候让它转起来：说明这一轮还没结束，数字还会往上长 */
  var ICO_GAUGE_SPIN = svg(ICO_GAUGE_INNER, "zcsb-spin");
  var ICO_DB = svg('<ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v13c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-13"/><path d="M19.5 12c0 1.66-3.36 3-7.5 3s-7.5-1.34-7.5-3"/>');

  /* ---------- 数字格式化 ---------- */
  function fmtTokens(n) {
    if (!isFinite(n) || n <= 0) return "0";
    if (n >= 1e9) return (n / 1e9).toFixed(n / 1e9 >= 10 ? 0 : 1) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(n / 1e6 >= 10 ? 0 : 1) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(n / 1e3 >= 10 ? 0 : 1) + "k";
    return String(Math.round(n));
  }
  function fmtTotalTokens(n) {
    if (!Number.isFinite(n) || n < 0) return "--";
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(2) + "k";
    return n.toFixed(2);
  }
  function fmtInt(n) {
    if (!isFinite(n) || n < 0) return "0";
    return String(Math.round(n));
  }
  /* 时长（悬浮卡片用）：<10s 给一位小数，<60s 取整秒，再往上给「N 分 M 秒」/「N 小时 M 分」。
     语义和 fmtTokens 一致——短的时候要精确，长的时候要一眼能读。 */
  function fmtDur(ms) {
    var s = (typeof ms === "number" && isFinite(ms) ? ms : 0) / 1000;
    if (!(s > 0)) return "0s";
    if (s < 10) return (Math.round(s * 10) / 10).toFixed(1) + "s";
    if (s < 60) return Math.round(s) + "s";
    if (s < 3600) { var mi = Math.floor(s / 60); return mi + " 分 " + Math.round(s - mi * 60) + " 秒"; }
    var h = Math.floor(s / 3600), m2 = Math.round((s - h * 3600) / 60);
    return h + " 小时 " + m2 + " 分";
  }
  /* 附注里的耗时沿用 v22 的老格式（一位小数秒），不随上面那套档位变，
     免得同一张卡片上出现「15.2s」和「15s」两种写法。 */
  function fmtSec1(ms) {
    return (Math.round((typeof ms === "number" && isFinite(ms) ? ms : 0) / 100) / 10).toFixed(1) + "s";
  }
  /* 新字段缺失（刷新后先按 localStorage 里的旧 payload 画）时显示 --，不拿 0 冒充 */
  function fmtMaybe(ms) {
    return typeof ms === "number" && isFinite(ms) ? fmtDur(ms) : "--";
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  var PRICE_KEY = "cxsb:prices:v1";
  var pricingModel = null;
  function readPrices(model) {
    try { return JSON.parse(localStorage.getItem(PRICE_KEY) || '{}')[model] || {}; } catch (e) { return {}; }
  }

  function refreshSidebar() {
    var anchor = document.querySelector('[data-sidebar-nav-list] [data-sidebar-destination="builtin:skills"]');
    if (!anchor || !anchor.getClientRects().length || getComputedStyle(anchor).visibility === 'hidden') {
      sidebarCard?.remove();
      return;
    }
    if (!sidebarCard) {
      sidebarCard = document.createElement('section');
      sidebarCard.id = SIDEBAR_ID;
      sidebarCard.setAttribute('aria-labelledby', 'cxsb-sidebar-title');
      function tile(section, label) {
        var context = section === 'context';
        return '<button type="button" data-cxsb-side="' + section + '" aria-controls="' + SIDEBAR_PANEL_ID + '" aria-expanded="false"' +
          (context ? ' class="cxsb-side-context"' : '') + '><span class="cxsb-side-label"><span>' + label + '</span>' +
          '<i aria-hidden="true" class="cxsb-side-chevron"></i></span>' +
          (context ? '<span class="cxsb-side-meter" aria-hidden="true"><i></i></span>' : '') +
          '<span class="cxsb-side-value">—</span></button>';
      }
      sidebarCard.innerHTML = '<h2><button type="button" id="cxsb-sidebar-title" class="cxsb-side-toggle" aria-controls="cxsb-sidebar-content"><span>会话用量</span>' +
        '<i aria-hidden="true" class="cxsb-side-chevron"></i></button></h2><div id="cxsb-sidebar-content"><div class="cxsb-side-grid">' +
        tile('usage', '累计 Token') + tile('speed', '输出速度') + tile('cache', '缓存命中') + tile('cost', '预估费用') +
        '</div>' + tile('context', '上下文') + '<div id="' + SIDEBAR_PANEL_ID + '" hidden></div></div>';
      var header = sidebarCard.querySelector('.cxsb-side-toggle');
      var content = sidebarCard.querySelector('#cxsb-sidebar-content');
      function syncCollapse() {
        header.setAttribute('aria-expanded', String(!sidebarCollapsed));
        content.hidden = sidebarCollapsed;
      }
      syncCollapse();
      header.addEventListener('click', function () {
        sidebarCollapsed = !sidebarCollapsed;
        syncCollapse();
        try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? '1' : '0'); } catch (e) {}
      });
      sidebarCard.addEventListener('click', function (event) {
        var quotaToggle = event.target.closest('[data-quota-window-toggle]');
        if (quotaToggle && sidebarData?.quota) {
          setQuotaWindow(sidebarData.quota.selected.minutes === 300 ? 'week' : '5h');
          return;
        }
        var quotaAuto = event.target.closest('[data-quota-window-auto]');
        if (quotaAuto) {
          setQuotaWindow('auto');
          return;
        }
        var prices = event.target.closest('[data-cxsb-open-prices]');
        if (prices) {
          sidebarPricingButton = prices;
          panelKind = 'pricing';
          tipOn = true;
          showTip();
          return;
        }
        var section = event.target.closest('[data-cxsb-side]')?.dataset.cxsbSide;
        if (!section) return;
        sidebarSection = sidebarSection === section ? '' : section;
        updateSidebar();
      });
    }
    if (anchor.nextElementSibling !== sidebarCard) anchor.after(sidebarCard);
    updateSidebar();
  }

  function currentSidebarData() {
    var selected = selectedLocalThread();
    return !staleNow() && selected && !selected.pending && selected.id === sidebarData?.id ? sidebarData : null;
  }

  function updateSidebar() {
    var data = currentSidebarData();
    sidebarCard.querySelectorAll('[data-cxsb-side]').forEach(function (button) {
      var section = button.dataset.cxsbSide;
      button.setAttribute('aria-expanded', String(section === sidebarSection));
      var value = data?.summary[section] ?? '—';
      var display = button.querySelector('.cxsb-side-value');
      if (display.textContent !== value) display.textContent = value;
      if (section === 'cost') {
        var label = button.querySelector('.cxsb-side-label span');
        var text = data?.quota ? '订阅额度' : '预估费用';
        if (label.textContent !== text) label.textContent = text;
      }
    });
    var meter = sidebarCard.querySelector('.cxsb-side-meter i');
    var percent = Math.max(0, Math.min(100, data?.used ?? 0));
    meter.style.width = percent + '%';
    meter.dataset.level = percent > 85 ? 'critical' : percent > 70 ? 'warning' : 'good';
    var panel = sidebarCard.querySelector('#' + SIDEBAR_PANEL_ID);
    panel.hidden = !sidebarSection;
    var details = data?.details[sidebarSection];
    var markup = details
      ? '<dl>' + details.map(function (row) { return '<dt>' + esc(row[0]) + '</dt><dd>' + esc(row[1]) + '</dd>'; }).join('') + '</dl>'
      : '等待当前会话的用量数据';
    if (sidebarSection === 'cost' && data && data.quota) markup += quotaControlsMarkup(data.quota);
    if (sidebarSection === 'cost' && data) {
      markup += '<button type="button" data-cxsb-open-prices>' + (data.quota ? '展示设置' : '计价设置') + '</button>';
    }
    if (sidebarSection && panel._cxsbMarkup !== markup) {
      panel.innerHTML = markup;
      panel._cxsbMarkup = markup;
    }
  }

  function quotaWindowLabel(minutes) {
    return minutes === 300 ? '5 小时' : minutes === 10080 ? '每周' : minutes + ' 分钟';
  }
  function quotaWindowShort(minutes) {
    return minutes === 300 ? '5h' : minutes === 10080 ? '周' : minutes + 'm';
  }
  function quotaWindowText(window) {
    if (!window) return '—';
    var expired = window.resetsAt && window.resetsAt <= Date.now();
    return expired ? '待更新' : Number(window.remaining.toFixed(1)) + '%';
  }
  function quotaWindowRows(window) {
    if (!window) return [];
    var label = quotaWindowLabel(window.minutes);
    var rows = [[label + '剩余', quotaWindowText(window)]];
    if (window.resetsAt) rows.push([label + '重置', new Date(window.resetsAt).toLocaleString('zh-CN', {
      month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'
    })]);
    return rows;
  }
  function quotaDisplay(quota) {
    if (!quota?.windows.length) return null;
    var windows = quota.windows.slice().sort(function (a, b) { return a.minutes - b.minutes; });
    var fiveHour = windows.find(function (window) { return window.minutes === 300; });
    var weekly = windows.find(function (window) { return window.minutes === 10080; });
    var selected = quotaWindowMode === 'week' ? (weekly || fiveHour)
      : quotaWindowMode === '5h' ? (fiveHour || weekly)
      : (fiveHour && (!fiveHour.resetsAt || fiveHour.resetsAt > Date.now()) ? fiveHour
        : weekly && (!weekly.resetsAt || weekly.resetsAt > Date.now()) ? weekly : fiveHour || weekly);
    var other = selected === fiveHour ? weekly : fiveHour;
    var rows = quotaWindowRows(selected).concat(quotaWindowRows(other));
    if (quota.credits != null) rows.push(['Credits', quota.credits]);
    rows.push(['记录时间', new Date(quota.observedAt).toLocaleString('zh-CN', {
      month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'
    })]);
    return {
      summary: quotaWindowShort(selected.minutes) + ' ' + quotaWindowText(selected),
      selected: selected,
      other: other,
      rows: rows,
      mode: quotaWindowMode,
      nextLabel: other ? '切换到' + quotaWindowLabel(other.minutes) : '',
    };
  }
  function quotaControlsMarkup(quota) {
    if (!quota || !quota.other) return '';
    var modeText = quotaWindowMode === 'auto' ? '自动' : quotaWindowMode === '5h' ? '固定 5 小时' : '固定每周';
    return '<div class="cxsb-quota-controls"><button type="button" data-quota-window-toggle>' + esc(quota.nextLabel) + '</button>' +
      '<button type="button" data-quota-window-auto' + (quotaWindowMode === 'auto' ? ' disabled' : '') + '>自动（优先 5 小时）</button>' +
      '<span class="cxsb-price-msg">当前：' + esc(modeText) + '</span></div>';
  }
  function setQuotaWindow(mode) {
    if (mode !== 'auto' && mode !== '5h' && mode !== 'week') return;
    quotaWindowMode = mode;
    try { localStorage.setItem(QUOTA_WINDOW_KEY, mode); } catch (e) {}
    if (last) render(last);
  }

  /* ---------- 渲染 ---------- */
  function render(m) {
    var el = document.getElementById(BAR_ID);
    if (!el) return;
    var selectedMatch = selectedLocalThread();
    if (!selectedMatch || selectedMatch.pending || (m && m.sessionId && selectedMatch.id !== String(m.sessionId).toLowerCase())) m = null;
    // 重新有数据了 → 从「过期隐藏」状态恢复（并重新腾出空隙）
    if (el.classList.contains("zcsb-stale")) el.classList.remove("zcsb-stale");
    var idle = !m || !m.sessionId;
    el.classList.toggle("zcsb-idle", idle);

    if (idle) {
      sidebarData = null;
      refreshSidebar();
      el.innerHTML = '<button type="button" class="cxsb-waiting" data-panel="speed">' + ICO_GAUGE + '<span class="zcsb-mut">等待 Codex 会话…</span></button>';
      layout(el);
      if (tipOn && !el.classList.contains('zcsb-hidden')) {
        var waitingTip = tipEl();
        waitingTip.innerHTML = '<div class="zcsb-tip-h">状态栏设置</div>' + diagnosticMarkup();
        waitingTip.style.display = 'block';
        positionTip(waitingTip);
      }
      return;
    }

    /* 本问（最近一轮）排在累计前面 —— 刚发完一问你最想看的就是这一轮的成绩。
       数字还没落盘（刚发出去、第一个请求还没回来）时给 -- 并转圈，而不是
       继续挂着上一轮的数字；轮次进行中数字会一段一段往上长。 */
    var surface = visibleComposerSurface();
    var modelElement = surface && Array.from(surface.querySelectorAll('[data-model-selection-label]')).find(function (element) {
      return element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
    });
    var currentModel = modelElement && modelElement.getAttribute('data-model-selection-label') || m.model || 'unknown';
    var quota = billingDisplay === 'cost' ? null : quotaDisplay(m.subscriptionQuota);
    if (!quota && billingDisplay === 'quota') quota = {summary:'待更新', rows:[['订阅额度', '待更新']]};
    var costInfo = quota ? null : PRICING.sessionCostBreakdown(m, readPrices);
    var cost = costInfo ? costInfo.total : null;
    var speedIcon = '<span class="cxsb-icon"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8.5" r="5.5"/><path d="M8 8.5l2.4-2.4M6.4 1.5h3.2"/></svg></span>';
    var cacheIcon = '<span class="cxsb-icon zcsb-cache-icon"><svg viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v7c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 7.5c0 1.1 2.2 2 5 2s5-.9 5-2"/></svg></span>';
    var cacheClass = m.cacheHit == null ? '' : m.cacheHit < 80 ? ' cxsb-cache-low' : m.cacheHit < 90 ? ' cxsb-cache-mid' : ' cxsb-cache-high';

    /* 上下文占用优先使用当前会话日志，与弹窗一致。 */
    var ctx = "--";
    var ctxCls = "";
    var ring = contextRing(surface);
    var ringMatch = ring && /([\d.]+)\s*%/.exec(ring.getAttribute('aria-label') || '');
    var used = Number.isFinite(m.contextPct) ? m.contextPct : ringMatch ? Number(ringMatch[1]) : null;
    if (used != null && isFinite(used)) {
      var remaining = Math.max(0, Math.min(100, 100 - used));
      ctx = Math.round(used) + "%";
      ctxCls = remaining < 15 ? ' cxsb-critical' : remaining < 30 ? ' cxsb-warning' : ' cxsb-good';
    }

    var markup =
      '<span class="zcsb-seg" data-panel="pricing" aria-label="' + (quota ? '订阅额度' : '费用与计价') + '"><span class="cxsb-icon">' +
      (quota ? '额度' : '¥') + '</span><span class="zcsb-value">' + (quota ? esc(quota.summary) : cost == null ? '--' : cost.toFixed(2)) + '</span></span>' +
      '<span class="zcsb-seg" data-panel="speed" aria-label="会话统计">' + speedIcon + '<span class="zcsb-rounds">' + fmtInt(m.turns) + '轮 ' + fmtInt(m.steps) + '步</span>' +
      '<span class="zcsb-dot" aria-hidden="true">·</span><span class="zcsb-value"><span class="zcsb-num">' + (m.lastOutputTps > 0 ? fmtInt(m.lastOutputTps) : '--') + '</span> tok/s</span></span>' +
      '<span class="zcsb-seg" data-panel="context" aria-label="缓存与上下文"><span class="zcsb-part' + cacheClass + '">' + cacheIcon + '<span class="zcsb-control-cache">' + (m.cacheHit == null ? '--' : Math.round(m.cacheHit) + '%') + '</span></span>' +
      '<span class="zcsb-context-pct zcsb-num' + ctxCls + '">' + ctx + '</span></span>';
    if (el._zcsbMarkup !== markup || !el.querySelector('.zcsb-seg')) {
      el.innerHTML = markup;
      el._zcsbMarkup = markup;
    }

    /* 鼠标穿透，浏览器原生的 title 永远弹不出来；内容改由悬浮卡片展示
       （showTip，光标落进条里时出现）。之前把这段挂到 el.title 上是死代码。
       v23：卡片主体换成「会话统计」指标表，下面跟灰字附注。 */
    var speeds = (m.speedSamples || []).filter(function(s) { return Number.isFinite(s.speed) && s.speed > 0; });
    var average = speeds.length ? speeds.reduce(function(sum,s){return sum+s.tokens;},0) / speeds.reduce(function(sum,s){return sum+s.duration;},0) * 1000 : null;
    var peak = speeds.length ? Math.max.apply(null,speeds.map(function(s){return s.speed;})) : null;
    var rows = [
      ["轮次 / 步数", fmtInt(m.turns) + " / " + fmtInt(m.steps)],
      ["累计 Token", fmtTotalTokens(m.totalTokens)],
      ["上下文占用", m.contextPct == null ? "--" : m.contextPct.toFixed(1) + "% · " + fmtTokens(m.contextUsed) + " / " + fmtTokens(m.contextWindow)],
      ["最近输出速度", m.lastOutputTps > 0 ? fmtInt(m.lastOutputTps) + " tok/s" : "--"],
      ["近期平均速度", average == null ? "--" : fmtInt(average) + " tok/s"],
      ["近期峰值速度", peak == null ? "--" : fmtInt(peak) + " tok/s"],
      ["缓存命中", m.cacheHit == null ? "--" : Math.round(m.cacheHit) + "%"],
      quota ? ["订阅额度", quota.rows[0][0] + ' ' + quota.summary] : ["预估费用", cost == null ? "单价或用量未完整提供" : "¥" + cost.toFixed(2)],
    ];
    if (costInfo && costInfo.timed) rows.push(["峰 / 谷估算", "¥" + costInfo.peak.toFixed(2) + " / ¥" + costInfo.offPeak.toFixed(2)]);
    var timings = [
      ["模型用时", fmtMaybe(m.modelMs)],
      ["工具用时", fmtMaybe(m.toolMs)],
      ["首 Token 延迟", m.ttftMs == null ? "--" : fmtSec1(m.ttftMs)],
    ];
    var cache = m.contextCache;
    var input = m.contextUsed;
    var hasCache = Number.isFinite(cache) && cache >= 0 && cache <= input && input > 0;
    var attributed = m.contextUsage?.input === input ? m.contextUsage : null;
    var withinInput = attributed && attributed.model + attributed.tools <= input;
    function contextEstimate(value) {
      if (!Number.isFinite(value)) return '—';
      if (value === 0) return '未观察到';
      return '≈' + fmtTokens(value) + (withinInput && m.contextWindow > 0
        ? ' · ' + (100 * value / m.contextWindow).toFixed(1) + '%' : '');
    }
    var categoryRows = [
      ['模型文本（估算）', contextEstimate(attributed?.model)],
      ['工具调用与返回（估算）', contextEstimate(attributed?.tools)]
    ];
    if (withinInput) categoryRows.push(['未归因（估算）', contextEstimate(input - attributed.model - attributed.tools)]);
    if (attributed && !withinInput) categoryRows.push(['占窗口比例', '估算超出实测输入']);
    var contextRows = [
      ["已用", m.contextPct == null ? "--" : m.contextPct.toFixed(1) + "% · " + fmtTokens(input) + " / " + fmtTokens(m.contextWindow)],
      ["剩余空间", m.contextPct == null ? "--" : fmtTokens(Math.max(0, m.contextWindow - input))],
      ["缓存复用", hasCache ? fmtTokens(cache) + " · " + (100 * cache / input).toFixed(1) + "%" : "--"],
      ["最近请求未缓存", hasCache ? fmtTokens(input - cache) + " · " + (100 * (input-cache) / input).toFixed(1) + "%" : "--"],
    ].concat(categoryRows);
    sidebarData = {
      id: String(m.sessionId).toLowerCase(),
      rows: rows,
      used: used,
      quota: quota,
      summary: {
        usage: Number.isFinite(m.totalTokens) ? fmtTotalTokens(m.totalTokens) : '—',
        speed: m.lastOutputTps > 0 ? fmtInt(m.lastOutputTps) + ' tok/s' : '—',
        cache: m.cacheHit == null ? '—' : Math.round(m.cacheHit) + '%',
        cost: quota ? quota.summary : cost == null ? '—' : '¥' + cost.toFixed(2),
        context: ctx === '--' ? '—' : ctx
      },
      details: {
        usage: [rows[0], rows[1], ['输入 Token', fmtTotalTokens(m.inputTokens)], ['输出 Token', fmtTotalTokens(m.outputTokens)]],
        speed: [rows[3], rows[4], rows[5]].concat(timings),
        cache: [rows[6], contextRows[2], contextRows[3]],
        cost: quota ? quota.rows : rows.slice(7),
        context: contextRows.slice(0, 2).concat(categoryRows)
      }
    };
    refreshSidebar();
    var samePricingSession = lastTip?.sessionId === m.sessionId;
    lastTip = { rows: panelKind === 'context' ? contextRows : rows, timings: panelKind === 'context' ? [] : timings, model: currentModel, context: m.contextPct, trend: m.trend || [], quota:quota, sessionId:m.sessionId };
    lastTip.availableModels = Array.isArray(m.availableModels) ? m.availableModels : [];
    var historicalModels = (m.pricingUsage || []).map(function (group) { return group.model; }).concat(m.model);
    lastTip.availableModels = lastTip.availableModels.concat(historicalModels.filter(function (id, index) {
      return id && historicalModels.indexOf(id) === index && !lastTip.availableModels.some(function (model) { return (model.id || model) === id; });
    }));
    if (tipOn) {
      var tip = document.getElementById(TIP_ID);
      // Keep unsaved edits when new metrics arrive.
      if (panelKind === 'pricing' && !quota && samePricingSession && tip && tip.style.display === 'block' && tip.querySelector('[data-price-model]')) {
        positionTip(tip);
      } else {
        showTip();
      }
    }

    layout(el);
  }

  /* ---------- 悬浮统计卡片 ----------
     条是 pointer-events:none 的（永远不挡 ZCode 自己的按钮），所以浏览器原生的
     title 提示永远弹不出来。这里改由页面监听 mousemove：光标落进条的矩形时弹出
     一张自绘小卡片，移开就收起；卡片同样 pointer-events:none，只展示不拦截。

     v23：卡片内容是「会话统计」面板——标题 + 五行指标（左标签右数值）+ 灰字附注。
     数值由注入器算好推过来，这里只负责画，不自己查库。 */
  function positionTip(t) {
    var el = document.getElementById(BAR_ID);
    if (!el) return;
    var r = el.getBoundingClientRect();
    var vw = window.innerWidth || 0;
    if (panelKind === 'pricing' && sidebarPricingButton?.isConnected && sidebarPricingButton.getClientRects().length) {
      var anchor = sidebarPricingButton.getBoundingClientRect();
      var side = sidebarCard.getBoundingClientRect().right;
      t.style.left = '0px';
      t.style.maxHeight = Math.max(0, window.innerHeight - 16) + 'px';
      t.style.left = Math.max(4, Math.min(side + 8, vw - t.offsetWidth - 6)) + 'px';
      t.style.top = Math.max(4, Math.min(anchor.top, window.innerHeight - t.offsetHeight - 6)) + 'px';
      return;
    }
    // 先归零再量宽：上一次定位可能把卡片右缘顶到视口外，量出来的宽度会失真
    t.style.left = "0px";
    t.style.maxHeight = Math.max(0, Math.floor(r.top - 14)) + "px";
    t.style.left = Math.round(Math.max(4, Math.min(r.left, vw - t.offsetWidth - 6))) + "px";
    t.style.top = Math.max(4, Math.round(r.top - t.offsetHeight - 8)) + "px";
  }
  function diagnosticMarkup() {
    return '<label class="cxsb-footer"><span>记录诊断日志</span><input type="checkbox" data-cxsb-diagnostic' +
      (diagnosticEnabled() ? ' checked' : '') + '></label>';
  }
  function showTip() {
    var t = tipEl();
    if (!t || !lastTip) return;
    if (panelKind === 'pricing') {
      t.innerHTML = (lastTip.quota
        ? '<div class="zcsb-tip-h">Codex 订阅额度</div>' + billingDisplayMarkup() + grid(lastTip.quota.rows, '') + quotaControlsMarkup(lastTip.quota)
        : pricingPanelMarkup());
      t.style.display = "block";
      positionTip(t);
      return;
    }
    var html = '<div class="zcsb-tip-h">' + (panelKind === 'context' ? '上下文窗口' : esc(TIP_TITLE)) + '</div><div class="cxsb-sub">当前模型 · ' + esc(lastTip.model) + '</div>';
    if (lastTip.context != null && isFinite(lastTip.context)) html += '<div class="cxsb-progress"><span style="width:' + Math.max(0, Math.min(100,lastTip.context)) + '%"></span></div>';
    function grid(rows, extra) {
      if (!rows.length) return '';
      var markup = '<div class="zcsb-tip-g' + extra + '">';
      for (var i = 0; i < rows.length; i++) {
        markup += '<span class="zcsb-tip-l">' + esc(rows[i][0]) + "</span>" +
                '<span class="zcsb-tip-v" title="' + esc(rows[i][1]) + '">' + esc(rows[i][1]) + "</span>";
      }
      return markup + "</div>";
    }
    html += grid(lastTip.rows, '');
    if (panelKind === 'context') {
      t.innerHTML = html;
      t.style.display = "block";
      positionTip(t);
      return;
    }
    html += '<div class="cxsb-chart"><div class="cxsb-chart-head"><span>近期吞吐与缓存</span><span data-chart-time></span></div><div class="cxsb-sub" data-chart-round></div><canvas width="552" height="104" data-cxsb-chart aria-label="按轮次显示吞吐与缓存"></canvas><div class="cxsb-legend"><span><i></i><span data-chart-speed></span></span><span><i></i><span data-chart-cache></span></span></div></div>';
    html += grid(lastTip.timings, ' cxsb-timings');
    html += '<div class="cxsb-footer"><span>显示 / 隐藏</span><kbd>Ctrl + Alt + Shift + U</kbd></div>';
    html += diagnosticMarkup();
    t.innerHTML = html;
    t.style.display = "block";
    updateTrend(t);
    positionTip(t);
  }
  function billingDisplayMarkup() {
    return '<label class="cxsb-price-mode-row"><span>用量展示</span><select data-billing-display>' +
      billingOptions.map(function (option) {
        return '<option value="' + option[0] + '"' + (billingDisplay === option[0] ? ' selected' : '') + '>' + option[1] + '</option>';
      }).join('') + '</select></label>';
  }

  function pricingPanelMarkup() {
    var models = (lastTip.availableModels || []).map(function(value) { return typeof value === 'string' ? {id:value,label:value} : value; }).filter(function(value) { return value && typeof value.id === 'string'; });
    if (lastTip.model !== 'unknown' && !models.some(function (model) { return model.id === lastTip.model; })) {
      models.unshift({id:lastTip.model,label:lastTip.model});
    }
    var selected = pricingModel || lastTip.model;
    if (!models.some(function (model) { return model.id === selected; })) selected = models[0]?.id;
    var rates = selected ? readPrices(selected) : {};
    var timed = PRICING.isTimedRates(rates);
    var html = '<div class="zcsb-tip-h">计价设置</div><div class="cxsb-sub">¥ / 百万 Token</div>' + billingDisplayMarkup();
    html += '<label class="cxsb-price-msg">选择模型<select data-price-model>';
    models.forEach(function (model) {
      var label = model.label && model.label !== model.id ? model.label : model.id.replace(/^gpt-/, '').replace(/-/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
      html += '<option value="' + esc(model.id) + '"' + (selected === model.id ? ' selected' : '') + '>' + esc(label) + '</option>';
    });
    html += '</select></label>';
    html += '<label class="cxsb-price-mode-row"><span>时段计价</span><select data-price-mode><option value="flat"' + (!timed ? ' selected' : '') + '>全天统一</option><option value="peak"' + (timed ? ' selected' : '') + '>峰谷时段（DeepSeek）</option></select></label>';
    html += '<div class="cxsb-price-section-title" data-base-title' + (timed ? '' : ' hidden') + '>空闲时段（北京时间）</div>';
    var fields = [['input','输入'],['output','输出'],['cached','缓存读取'],['write','缓存创建']];
    fields.forEach(function (field) {
      var value = typeof rates[field[0]] === 'number' ? rates[field[0]] : '';
      html += '<label class="cxsb-price-row"><span>' + field[1] + '</span><input type="number" min="0" step="any" inputmode="decimal" data-price="' + field[0] + '" value="' + esc(value) + '" placeholder="未设置"></label>';
    });
    html += '<div class="cxsb-price-section" data-peak-section' + (timed ? '' : ' hidden') + '><div class="cxsb-price-section-title">高峰时段（北京时间）</div>';
    var peakRates = timed ? rates.peak || {} : {};
    fields.forEach(function (field) {
      var value = typeof peakRates[field[0]] === 'number' ? peakRates[field[0]] : '';
      html += '<label class="cxsb-price-row"><span>' + field[1] + '</span><input type="number" min="0" step="any" inputmode="decimal" data-price-peak="' + field[0] + '" value="' + esc(value) + '" placeholder="未设置"></label>';
    });
    html += '</div>';
    html += '<div class="cxsb-price-row"><span>每个模型单独保存</span><button type="button" data-save-prices>保存</button></div>';
    html += '<div class="cxsb-price-msg" data-price-note>' + pricingModeNote(timed) + '</div><div class="cxsb-price-msg">按历史请求模型估算；价格变化或上游计费口径不同会产生偏差。</div><div class="cxsb-price-msg" data-price-status></div>';
    return html;
  }
  function pricingModeNote(timed) {
    return timed
      ? '峰谷按 DeepSeek 规则：北京时间周一至周五（不含中国法定节假日）09:00–12:00、14:00–18:00 为高峰，其余为空闲；按每条用量记录时间归小时估算。'
      : '输入按总输入扣除缓存读取和创建计算；创建量为 Codex 记录值，0 不保证上游实际没有创建。';
  }
  function syncPricingMode(t) {
    var picker = t.querySelector('[data-price-mode]');
    var peak = !!picker && picker.value === 'peak';
    var section = t.querySelector('[data-peak-section]');
    if (section) { section.hidden = !peak; section.style.display = peak ? '' : 'none'; }
    var title = t.querySelector('[data-base-title]');
    if (title) { title.hidden = !peak; title.style.display = peak ? '' : 'none'; }
    var note = t.querySelector('[data-price-note]');
    if (note) note.textContent = pricingModeNote(peak);
  }
  function updateTrend(tip) {
    var canvas = tip.querySelector('[data-cxsb-chart]');
    if (!canvas) return;
    var samples = lastTip.trend;
    var selected = samples.findIndex(function (point) { return point.round === chartRound; });
    if (selected < 0) selected = samples.length - 1;
    var point = samples[selected];
    tip.querySelector('[data-chart-round]').textContent = point ? '#' + point.round + ' · ' + (point.model || '模型未记录') : '暂无有效样本';
    tip.querySelector('[data-chart-time]').textContent = point?.time ? new Date(point.time).toLocaleTimeString() : '';
    tip.querySelector('[data-chart-speed]').textContent = '速度 ' + (point?.speed == null ? '--' : point.speed.toFixed(1) + ' tok/s');
    tip.querySelector('[data-chart-cache]').textContent = '缓存 ' + (point?.hit == null ? '--' : point.hit.toFixed(1) + '%');
    drawChart(canvas, samples.map(p => p.speed), samples.map(p => p.hit), selected);
  }
  function drawChart(canvas, speeds, caches, selected) {
    if (!canvas) return;
    var context = canvas.getContext('2d'), width=canvas.width, height=canvas.height;
    context.clearRect(0,0,width,height);
    context.strokeStyle='rgba(150,155,170,.2)'; context.lineWidth=1;
    context.setLineDash([4, 5]);
    [0.25, 0.5, 0.75].forEach(function (fraction) {
      context.beginPath();
      context.moveTo(0, height * fraction);
      context.lineTo(width, height * fraction);
      context.stroke();
    });
    context.setLineDash([]);
    var xAt = (index, count) => count === 1 ? width - 6 : 6 + index * (width - 12) / (count - 1);
    if (selected >= 0) {
      var cursor = xAt(selected, speeds.length);
      context.beginPath();
      context.moveTo(cursor, 0);
      context.lineTo(cursor, height);
      context.stroke();
    }
    function line(values, max, color) {
      if (!values.length) return;
      var points = values.map(function (value, index) {
        return Number.isFinite(value) ? {
          x: xAt(index, values.length),
          y: height - 6 - Math.max(0, Math.min(1, value / max)) * (height - 12)
        } : null;
      });
      context.strokeStyle = color;
      context.lineWidth = 2.8;
      context.lineCap = 'round';
      context.beginPath();
      for (var index = 0; index < points.length; index++) {
        var previous = points[index - 1], point = points[index];
        if (!point) continue;
        if (!previous) { context.moveTo(point.x, point.y); continue; }
        var middle = (previous.x + point.x) / 2;
        // Keep the curve between its two measured values.
        context.bezierCurveTo(middle, previous.y, middle, point.y, point.x, point.y);
      }
      context.stroke();
      var latest = points[selected];
      if (!latest) return;
      context.fillStyle = color;
      context.beginPath();
      context.arc(latest.x, latest.y, 3.5, 0, Math.PI * 2);
      context.fill();
    }
    var style = getComputedStyle(canvas);
    line(speeds, Math.max(1, Math.max.apply(null, speeds) * 1.1), style.getPropertyValue('--cxsb-speed').trim());
    line(caches, 100, style.getPropertyValue('--cxsb-cache').trim());
  }
  function hideTip() {
    var t = document.getElementById(TIP_ID);
    if (t) t.style.display = "none";
    pricingModel = null;
    sidebarPricingButton = null;
  }
  function tipEl() {
    var t = document.getElementById(TIP_ID);
    if (!t && document.body) {
      t = document.createElement("div");
      t.id = TIP_ID;
      t.setAttribute("role", "tooltip");
      t.addEventListener('pointermove', function (event) {
        if (!event.target.matches('[data-cxsb-chart]') || !lastTip.trend.length) return;
        var rect = event.target.getBoundingClientRect();
        var index = Math.round((event.clientX - rect.left) / rect.width * (lastTip.trend.length - 1));
        index = Math.max(0, Math.min(lastTip.trend.length - 1, index));
        chartRound = lastTip.trend[index].round;
        updateTrend(t);
      });
      t.addEventListener('pointerout', function (event) {
        if (!event.target.matches('[data-cxsb-chart]')) return;
        chartRound = null;
        updateTrend(t);
      });
      t.addEventListener('change', function (event) {
        if (event.target.matches('[data-cxsb-diagnostic]')) {
          try { localStorage.setItem(DIAGNOSTIC_KEY, event.target.checked ? '1' : '0'); }
          catch (error) { event.target.checked = diagnosticEnabled(); }
          return;
        }
        if (event.target.matches('[data-billing-display]')) {
          billingDisplay = event.target.value;
          try { localStorage.setItem(BILLING_DISPLAY_KEY, billingDisplay); } catch (e) {}
          if (last) render(last);
          return;
        }
        if (event.target.matches('[data-price-mode]')) {
          syncPricingMode(t);
          return;
        }
        if (!event.target.matches('[data-price-model]')) return;
        pricingModel = event.target.value;
        showTip();
      });
      t.addEventListener('click', function (event) {
        var quotaToggle = event.target.closest('[data-quota-window-toggle]');
        if (quotaToggle && lastTip?.quota) {
          setQuotaWindow(lastTip.quota.selected.minutes === 300 ? 'week' : '5h');
          return;
        }
        var quotaAuto = event.target.closest('[data-quota-window-auto]');
        if (quotaAuto) {
          setQuotaWindow('auto');
          return;
        }
        if (!event.target.closest('[data-save-prices]')) return;
        var picker = t.querySelector('[data-price-model]');
        var model = picker && picker.value;
        var fields = ['input','cached','write','output'];
        function readRates(attribute) {
          var values = {}, valid = true;
          fields.forEach(function (field) {
            var input = t.querySelector('[' + attribute + '="' + field + '"]');
            var raw = input ? input.value.trim() : '';
            var value = Number(raw);
            if (!raw || !isFinite(value) || value < 0) { valid = false; return; }
            values[field] = value;
          });
          return valid ? values : null;
        }
        var modePicker = t.querySelector('[data-price-mode]');
        var timed = modePicker && modePicker.value === 'peak';
        var next = readRates('data-price');
        var peak = timed ? readRates('data-price-peak') : null;
        var status = t.querySelector('[data-price-status]');
        if (!next || (timed && !peak) || !model || model === '__proto__' || model === 'constructor' || model === 'prototype') { status.textContent = '请选择模型并填写所选计费模式的全部非负单价，免费请输入 0。'; return; }
        if (timed) { next.peak = peak; next.schedule = PRICING.SCHEDULE; }
        try {
          var all = JSON.parse(localStorage.getItem(PRICE_KEY) || '{}');
          all[model] = next;
          localStorage.setItem(PRICE_KEY, JSON.stringify(all));
          pricingModel = model;
          render(last);
          showTip();
          t.querySelector('[data-price-status]').textContent = '已保存；费用为估算值。';
        } catch (e) { status.textContent = '保存失败，请检查本地存储。'; }
      });
      document.body.appendChild(t);
    }
    return t;
  }
  function onPanelClick(event) {
    var bar = document.getElementById(BAR_ID), tip = document.getElementById(TIP_ID);
    if (bar && bar.contains(event.target) && !bar.classList.contains('zcsb-hidden') && !bar.classList.contains('zcsb-stale')) {
      event.preventDefault(); event.stopPropagation();
      var nextPanel = event.target.closest(':is(.zcsb-seg,.cxsb-waiting)[data-panel]')?.dataset.panel;
      if (!nextPanel) { if (tipOn) { tipOn = false; hideTip(); } return; }
      tipOn = !tipOn || nextPanel !== panelKind || !!sidebarPricingButton;
      sidebarPricingButton = null;
      panelKind = nextPanel;
      chartRound = null;
      if (tipOn) render(last); else hideTip();
    } else if (tipOn && (!tip || !tip.contains(event.target))) { tipOn = false; hideTip(); }
  }

  /* ---------- 挂载 / 自愈 ---------- */
  function ensure() {
    var host = document.body || document.documentElement;
    if (!host) return null;
    installStyle();
    syncTheme();
    var el = document.getElementById(BAR_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = BAR_ID;
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "off");
      host.appendChild(el);
      render(last);
    } else if (el.parentNode !== host) {
      // 文档刚解析完时可能先挂在了 documentElement 上，等 body 出现再挪过去
      host.appendChild(el);
    }
    return el;
  }

  ensure();

  /* 自举：Page.addScriptToEvaluateOnNewDocument 在文档还几乎空白时就执行，
     那一刻 documentElement / body 都可能还不存在，第一次 ensure() 会落空；
     而抢在解析完成前挂上的节点也可能被解析器整理掉。
     这里在页面刚起来的那几秒里补齐一次，不必等守护进程下一次推送。 */
  try {
    var bootN = 0;
    var boot = setInterval(function () {
      bootN++;
      var el = ensure();
      if (el) layout(el);
      if ((el && el.parentNode === document.body) || bootN > 100) clearInterval(boot);
    }, 40);
  } catch (e) { /* ignore */ }

  // ZCode 是 React 应用，route 切换可能替换 body 子树；把节点找回来。
  try {
    var mo = new MutationObserver(function () {
      if (!document.getElementById(BAR_ID)) ensure();
    });
    mo.observe(document.documentElement, { childList: true, subtree: false });
  } catch (e) { /* ignore */ }

  // 主题可能随时切换；窗口大小 / 输入框长高也会改变可用空隙
  try {
    if (window.matchMedia) {
      var mq = matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) mq.addEventListener("change", syncTheme);
    }
  } catch (e) { /* ignore */ }
  /* ---------- 反应速度：交互后立刻复核 ----------
     React 换页面时我们收不到任何通知，只能猜「什么时候该重新量一次」。
     实测切换动作全都由鼠标/键盘引发（返回、点会话、开设置、Ctrl+N），
     所以一有交互就开一个「连算一小会儿」的窗口：窗口期内每 40ms 重算一次，
     覆盖 React 提交、卡片高度动画、路由落地这些时间点。
     每次交互只是把窗口往后推（而不是被上一次窗口挡住）——早先写成
     「一批没跑完就丢弃新的踢脚」，结果连点两下时第二下被吞掉，
     又退回到 1~2s 的推送节奏上，手感依旧钝。 */
  var BURST_MS = 1200;      // 一次交互后持续复核多久
  var BURST_STEP = 40;      // 复核间隔（约 25 次/秒，只在窗口期内）
  var burstUntil = 0;
  var burstTimer = null;
  function burstTick() {
    burstTimer = null;
    var el = document.getElementById(BAR_ID);
    if (!el) { ensure(); }
    else if (staleNow()) { markStale(el); }
    else { layout(el); }
    if (Date.now() < burstUntil) {
      burstTimer = setTimeout(burstTick, BURST_STEP);
    }
  }
  function kick() {
    // 交互是「注意力落在窗口上」的信号，顺手也复核一下主题
    syncTheme();
    burstUntil = Date.now() + BURST_MS;
    if (burstTimer === null) {
      // 不在这里同步 layout()：capture 阶段我们的监听器跑在 React 之前，
      // 此刻 DOM 还没换，量出来的还是旧页面。延后一个任务，等 React 提交完。
      burstTimer = setTimeout(burstTick, 0);
    }
  }
  function clearKick() {
    if (burstTimer !== null) { try { clearTimeout(burstTimer); } catch (e) { /* ignore */ } }
    burstTimer = null;
    burstUntil = 0;
  }
  function onKick() { kick(); }
  function onToggleKey(event) {
    if (event.ctrlKey && event.altKey && event.shiftKey && !event.metaKey && !event.repeat && (event.code === "KeyU" || String(event.key).toLowerCase() === "u")) {
      event.preventDefault();
      event.stopPropagation();
      userHidden = !userHidden;
      try { localStorage.setItem(VISIBILITY_KEY, userHidden ? "1" : "0"); } catch (e) {}
      var el = document.getElementById(BAR_ID);
      if (el) layout(el);
    }
  }
  /* 路由变化也踢一脚。ZCode 是 SPA，多半走 history.pushState（不触发 popstate），
     所以顺手把它包一层；包装保持原样调用，出错也只吞掉我们自己的那一脚。 */
  var origPush = null, origReplace = null;
  try {
    if (window.history && typeof window.history.pushState === "function") {
      origPush = window.history.pushState;
      origReplace = window.history.replaceState;
      window.history.pushState = function () {
        var r = origPush.apply(this, arguments);
        try { kick(); } catch (e) { /* ignore */ }
        return r;
      };
      window.history.replaceState = function () {
        var r = origReplace.apply(this, arguments);
        try { kick(); } catch (e) { /* ignore */ }
        return r;
      };
    }
  } catch (e) { /* ignore */ }
  try {
    document.addEventListener("click", onKick, true);
    document.addEventListener("pointerdown", onKick, true);
    document.addEventListener("keydown", onKick, true);
    document.addEventListener("keydown", onToggleKey, true);
    document.addEventListener("click", onPanelClick, true);
    window.addEventListener("popstate", onKick);
    window.addEventListener("hashchange", onKick);
    document.addEventListener("visibilitychange", onKick);
    window.addEventListener("focus", onKick);
  } catch (e) { /* ignore */ }

  // 兜底心跳：没有交互、也没有推送时的最后一道保险（v11 是 3000ms，太钝）
  var beat = setInterval(function () {
    syncTheme();
    refreshSidebar();
    var el = document.getElementById(BAR_ID);
    if (!el) { ensure(); return; }
    // 过期判据放在这里，而不是只放在看门狗那一个定时器里 ——
    // 之前踩过：React 换掉 body 子树后 ensure() 重建了条，class 留在旧节点上，
    // 看门狗又只在「第一次发现过期」时加 class，于是条带着过期数字又冒出来。
    if (staleNow()) { markStale(el); return; }
    layout(el);
  }, 500);

  /* ---------- 过期看门狗 ----------
     注入器被杀掉 / 崩掉时不会有任何「再见」消息，条上的数字会一直停在那里骗人，
     输入框也被白白抬高。这里盯着最后一次推送的时间，超时就自己藏起来、
     顺便把输入框还原；注入器回来后 update() 会立刻把它恢复。 */
  var lastSeen = Date.now();
  var STALE_MS = 15000;
  function markStale(el) {
    if (el && !el.classList.contains("zcsb-stale")) el.classList.add("zcsb-stale");
    if (tipOn) { tipOn = false; hideTip(); }    // 过期数字的说明也一起收掉
    releaseRoom();              // 注入器都没了，输入框不该继续为我们让位
  }
  var watch = setInterval(function () {
    if (!staleNow()) return;
    markStale(document.getElementById(BAR_ID));
  }, 4000);
  try {
    window.addEventListener("resize", function () {
      var el = document.getElementById(BAR_ID);
      if (el) layout(el);
    });
  } catch (e) { /* ignore */ }
  window.__codexSB = {
    version: VERSION,
    sidebarSnapshot: function () {
      return currentSidebarData()?.rows ?? [];
    },
    selectedThread: function () {
      var selection = selectedLocalThread();
      return selection && !selection.pending ? selection.id : null;
    },
    /* 立刻按当前页面状态重算一次（交互踢脚用的就是它） */
    kick: function () { kick(); return true; },
    update: function (m, logDefault) {
      if (typeof logDefault === 'boolean' && diagnosticDefault !== logDefault) {
        diagnosticDefault = logDefault;
      }
      last = m || null;
      lastSeen = Date.now();
      saveCache(last);
      ensure();
      render(last);
      var el = document.getElementById(BAR_ID);
      if (el) layout(el);     // 从过期状态回来时，立刻把输入框重新抬上去，不用等下一次心跳
      return true;
    },
    diagnostic: function () {
      if (!diagnosticEnabled()) return { enabled:false };
      var bar = document.getElementById(BAR_ID);
      var status = bar && bar.getBoundingClientRect().width > 0
        ? (bar.classList.contains('zcsb-idle') ? 'waiting-for-thread-data' : 'visible')
        : (bar && bar.classList.contains('zcsb-stale') ? 'stale' : userHidden ? 'user-hidden' : 'layout-hidden');
      return { enabled:true, status:status };
    },
    /* 调试/自检用：当前条的位置与它下面那段空隙 */
    probe: function () {
      var el = document.getElementById(BAR_ID);
      if (!el) return null;
      var r = el.getBoundingClientRect();
      var box = composerBox();
      return {
        rect: { top: Math.round(r.top), bottom: Math.round(r.bottom), right: Math.round(r.right), width: Math.round(r.width) },
        composerBottom: composerBottom(),
        composerRight: box ? Math.round(box.right) : null,   // 条应该对到这个右边界上
        viewportH: window.innerHeight,
        viewportW: window.innerWidth,
        fontSize: el.style.fontSize || "",
        wrapPadBottom: hostEl && hostEl.isConnected ? (Math.round((parseFloat(getComputedStyle(hostEl).paddingBottom) || 0) * 10) / 10) : null,
        wrapPadBase: hostBasePad,
        // 页面上还留着我们内联内边距的元素个数（正常只能是 0 或 1）
        padded: document.querySelectorAll("[data-zcsb-base-pad]").length,
        stale: el.classList.contains("zcsb-stale"),
        hidden: el.classList.contains("zcsb-hidden"),   // 不在工作区（设置页 / 欢迎页）为 true
        userHidden: userHidden,
        inSettings: settingsOpen(),
        anchored: composerAnchored(),                   // 输入框贴底 = 在工作区
        hasLast: !!last,
        sincePushMs: Date.now() - lastSeen
      };
    },
    remove: function () {
      try { clearInterval(beat); } catch (e) { /* ignore */ }
      try { clearInterval(watch); } catch (e) { /* ignore */ }
      clearKick();
      // 监听器和被我们包过的 history 都要还回去，不然新版本会和我们抢着算
      try {
        document.removeEventListener("click", onKick, true);
        document.removeEventListener("pointerdown", onKick, true);
        document.removeEventListener("keydown", onKick, true);
        document.removeEventListener("keydown", onToggleKey, true);
        document.removeEventListener("click", onPanelClick, true);
        window.removeEventListener("popstate", onKick);
        window.removeEventListener("hashchange", onKick);
        document.removeEventListener("visibilitychange", onKick);
        window.removeEventListener("focus", onKick);
      } catch (e) { /* ignore */ }
      try {
        if (origPush) window.history.pushState = origPush;
        if (origReplace) window.history.replaceState = origReplace;
      } catch (e) { /* ignore */ }
      var el = document.getElementById(BAR_ID);
      if (el && el.parentNode) el.parentNode.removeChild(el);
      var tp = document.getElementById(TIP_ID);
      if (tp && tp.parentNode) tp.parentNode.removeChild(tp);
      sidebarCard?.remove();
      releaseRoom();          // 把输入框的内边距还原，别留下我们改过的痕迹
      var st = document.getElementById(STYLE_ID);
      if (st && st.parentNode) st.parentNode.removeChild(st);
      try { delete window.__codexSB; } catch (e) { window.__codexSB = undefined; }
      try { localStorage.removeItem(CACHE_KEY); } catch (e) { /* ignore */ }
      return true;
    }
  };
})();
