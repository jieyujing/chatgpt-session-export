/** Product-only, isolated Shadow DOM styles migrated from the approved prototype. */
export const sheet = `
:host{
  --font-sans:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC","Helvetica Neue",Arial,sans-serif;
  --font-mono:ui-monospace,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;

  /* 表面与文字 */
  --paper:#FBFAF6;
  --surface:#FFFFFF;
  --surface-2:#F4F2EC;
  --surface-3:#ECEAE2;
  --ink:#16251F;
  --ink-2:#46574F;
  --ink-3:#5F6F67;
  --line:#E4E1D7;
  --line-2:#D3D8D1;
  --line-strong:#AEBAB2;

  /* 品牌与状态 */
  --brand:#17604D;
  --brand-hover:#114C3D;
  --brand-active:#0D3D31;
  --brand-soft:#E8F2ED;
  --brand-soft-2:#CFE4DA;
  --on-brand:#FFFFFF;

  --amber-ink:#7A4207;
  --amber-bg:#FFF6E6;
  --amber-line:#EBCB93;
  --amber-solid:#9A4D08;
  --amber-solid-hover:#7C3E06;

  --danger-ink:#9B2C22;
  --danger-bg:#FDF0EE;
  --danger-line:#EFC4BD;

  --info-ink:#1E4E79;
  --info-bg:#EEF5FB;
  --info-line:#C4D8EA;

  --disabled-bg:#DEE3DE;
  --disabled-ink:#4D5D55;

  --focus:#0E6B57;
  --focus-ring:0 0 0 3px rgba(23,96,77,.30);

  /* 间距：4px 基准，8px 节奏 */
  --space-1:4px;
  --space-2:8px;
  --space-3:12px;
  --space-4:16px;
  --space-5:20px;
  --space-6:24px;
  --space-7:28px;
  --space-8:32px;
  --space-10:40px;

  /* 圆角 */
  --radius-xs:6px;
  --radius-sm:8px;
  --radius-md:10px;
  --radius-lg:12px;
  --radius-xl:16px;
  --radius-2xl:22px;
  --radius-full:999px;

  /* 字号 */
  --text-display:24px;
  --text-title:15px;
  --text-section:13.5px;
  --text-body:13px;
  --text-meta:12px;
  --text-micro:11.5px;

  /* 阴影与动效 */
  --shadow-dialog:0 32px 80px -16px rgba(8,26,19,.45),0 8px 24px rgba(8,26,19,.16);
  --shadow-card:0 1px 2px rgba(16,38,29,.05);
  --shadow-fab:0 6px 18px rgba(8,26,19,.22),0 1px 3px rgba(8,26,19,.16);
  --ease:cubic-bezier(.2,.7,.2,1);
  --dur-fast:120ms;
  --dur:180ms;
  --dur-slow:280ms;
}

:host {
  all: initial;
  display: block;
  position: relative;
  z-index: 2147483647;
  font-family: var(--font-sans);
  font-size: var(--text-body);
  font-weight: 400;
  line-height: 1.55;
  color: var(--ink);
  color-scheme: light;
  isolation: isolate;
  direction: ltr;
  text-align: left;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
*, *::before, *::after { box-sizing: border-box; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
button:disabled { cursor: not-allowed; }
[hidden] { display: none !important; }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}
.icon { width: 1em; height: 1em; display: inline-block; vertical-align: -.14em; flex: none; fill: currentColor; }

/* 入口按钮：保留宿主页右下角位置，降低存在感、强化可识别性 */
.launch-fab{
  position:fixed;right:24px;bottom:104px;z-index:2147483646;
  display:inline-flex;align-items:center;gap:8px;
  height:42px;padding:0 16px 0 14px;
  border:1px solid rgba(255,255,255,.16);border-radius:var(--radius-full);
  background:var(--brand);color:var(--on-brand);
  font-size:13.5px;font-weight:650;letter-spacing:.01em;
  box-shadow:var(--shadow-fab);
  transition:background var(--dur-fast),box-shadow var(--dur),transform var(--dur-fast);
}
.launch-fab:hover{background:var(--brand-hover);box-shadow:0 10px 24px rgba(8,26,19,.26)}
.launch-fab:active{transform:translateY(1px);background:var(--brand-active)}
.launch-fab:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
.launch-fab .icon{font-size:17px}

/* ============================================================
   对话框外壳
   ============================================================ */
.back{
  position:fixed;inset:0;z-index:2147483647;
  display:flex;align-items:center;justify-content:center;
  padding:16px;background:rgba(9,20,16,.56);
  -webkit-backdrop-filter:blur(2.5px);backdrop-filter:blur(2.5px);
}
.dialog{
  width:min(960px,100%);height:min(800px,100%);
  display:flex;flex-direction:column;overflow:hidden;
  background:var(--paper);border:1px solid rgba(255,255,255,.6);
  border-radius:var(--radius-2xl);box-shadow:var(--shadow-dialog);
  animation:dialog-in var(--dur-slow) var(--ease);
}
@keyframes dialog-in{from{opacity:0;transform:translateY(10px) scale(.992)}to{opacity:1;transform:none}}
.dialog-head{
  display:flex;align-items:flex-start;justify-content:space-between;gap:16px;
  padding:22px 28px 18px;border-bottom:1px solid var(--line);
  background:linear-gradient(180deg,#FCFBF8 0%,var(--paper) 100%);
}
.head-copy{min-width:0}
.eyebrow{
  display:inline-flex;align-items:center;gap:6px;
  font-size:var(--text-micro);font-weight:650;letter-spacing:.05em;color:var(--brand);
}
.eyebrow .icon{font-size:14px}
.dialog h2{
  margin:6px 0 4px;font-size:var(--text-display);line-height:1.3;
  font-weight:680;letter-spacing:-.015em;color:var(--ink);
}
.session-title{
  margin:0;display:flex;align-items:center;gap:8px;min-width:0;
  font-size:12.5px;line-height:20px;color:var(--ink-2);
}
.session-label{
  flex:none;font-size:11px;font-weight:600;color:var(--ink-3);
  padding:0 6px;height:20px;display:inline-flex;align-items:center;
  border:1px solid var(--line-2);border-radius:5px;background:var(--surface);
}
.session-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dialog-body{flex:1;min-height:0;padding:18px 28px 24px}
.workspace{
  display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:24px;
  height:100%;min-height:0;
}
.main{display:flex;flex-direction:column;gap:10px;min-width:0;min-height:0}

/* ============================================================
   范围切换（分段单选）
   ============================================================ */
.scope-fieldset{border:0;padding:0;margin:0;min-width:0}
.segmented{
  display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;
  padding:4px;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--radius-lg);
}
.seg{position:relative;display:block;cursor:pointer}
.seg input{
  position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;
}
.seg > span{
  display:flex;align-items:center;justify-content:center;gap:6px;
  height:36px;padding:0 6px;border-radius:9px;
  font-size:var(--text-section);font-weight:620;color:var(--ink-2);white-space:nowrap;
  transition:background var(--dur-fast),color var(--dur-fast),box-shadow var(--dur-fast);
}
.seg > span .icon{font-size:15px;opacity:.8}
.seg:hover input:not(:disabled) + span{background:rgba(255,255,255,.6);color:var(--ink)}
.seg input:checked + span{
  background:var(--surface);color:var(--brand);
  box-shadow:0 1px 2px rgba(16,38,29,.10),0 0 0 1px rgba(16,38,29,.05);
}
.seg input:focus-visible + span{outline:2px solid var(--focus);outline-offset:2px}
.seg input:disabled{cursor:not-allowed}
.seg input:disabled + span{opacity:.55}
.scope-hint{margin:7px 2px 0;font-size:12.5px;line-height:19px;color:var(--ink-3);min-height:19px}

/* ============================================================
   提示条 / 状态卡（历史加载、导出反馈）
   ============================================================ */
.history-region{display:flex;flex-direction:column;gap:8px;outline:none}
.notice{
  display:flex;align-items:flex-start;gap:10px;
  padding:10px 12px;border:1px solid var(--line);border-radius:var(--radius-md);
  background:var(--surface);font-size:12.5px;line-height:19px;
}
.notice > .icon,.notice > .spinner{margin-top:2px;font-size:16px}
.notice-body{min-width:0;flex:1}
.notice-title{font-size:13px;font-weight:650;line-height:20px;color:var(--ink);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.notice-desc{color:var(--ink-2);margin-top:1px}
.notice-desc strong{font-weight:650;color:inherit}
.notice-hint{color:var(--ink-3);font-size:12px;margin-top:3px}
.notice-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:7px}
.notice--loading{background:var(--surface);border-color:var(--line)}
.notice--success{background:var(--brand-soft);border-color:var(--brand-soft-2)}
.notice--success .notice-title{color:#104535}
.notice--success .notice-desc{color:#2C5547}
.notice--warn{background:var(--amber-bg);border-color:var(--amber-line)}
.notice--warn .notice-title,.notice--warn > .icon{color:var(--amber-ink)}
.notice--warn .notice-desc{color:#6A4317}
.notice--error{background:var(--danger-bg);border-color:var(--danger-line)}
.notice--error .notice-title,.notice--error > .icon{color:var(--danger-ink)}
.notice--error .notice-desc{color:#78312A}
.notice--info{background:var(--info-bg);border-color:var(--info-line)}
.notice--info .notice-title,.notice--info > .icon{color:var(--info-ink)}
.notice--info .notice-desc{color:#2E4C68}
.lost-note{
  display:flex;align-items:flex-start;gap:6px;margin-top:6px;padding-top:6px;
  border-top:1px dashed rgba(122,66,7,.3);color:var(--amber-ink);font-weight:550;
}
.lost-note .icon{margin-top:2px;font-size:14px}

.spinner{
  display:inline-block;width:15px;height:15px;flex:none;border-radius:50%;
  border:2px solid var(--brand-soft-2);border-top-color:var(--brand);
  animation:spin .8s linear infinite;
}
.spinner--on-brand{border-color:rgba(255,255,255,.35);border-top-color:#fff}
@keyframes spin{to{transform:rotate(360deg)}}

/* ============================================================
   列表工具栏与消息列表
   ============================================================ */
.list-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:28px;padding:0 2px}
.toolbar-left{display:flex;align-items:baseline;gap:8px;min-width:0}
.list-title{font-size:13px;font-weight:650;color:var(--ink);white-space:nowrap}
.list-count{font-size:12px;color:var(--ink-3);white-space:nowrap}
.toolbar-right{display:flex;align-items:center;gap:2px;flex-wrap:wrap;justify-content:flex-end}
.toolbar-hint{font-size:12px;color:var(--ink-3)}
.link-btn{
  display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 8px;
  border:1px solid transparent;border-radius:7px;background:transparent;
  font-size:12.5px;font-weight:620;color:var(--brand);white-space:nowrap;
  transition:background var(--dur-fast),color var(--dur-fast);
}
.link-btn .icon{font-size:15px}
.link-btn:hover:not(:disabled){background:var(--brand-soft)}
.link-btn:active:not(:disabled){background:var(--brand-soft-2)}
.link-btn:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.link-btn:disabled{color:#66776D;opacity:.8}

.message-scroll{
  flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;
  margin:0 -8px;padding:2px 8px 6px;scrollbar-gutter:stable;
  outline:none;scrollbar-width:thin;scrollbar-color:#C9D2CB transparent;
}
.message-scroll::-webkit-scrollbar{width:8px}
.message-scroll::-webkit-scrollbar-thumb{background:#C9D2CB;border-radius:8px;border:2px solid transparent;background-clip:padding-box}
.message-list{display:flex;flex-direction:column;gap:8px}

.round{
  background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-lg);
  padding:8px 8px 4px;box-shadow:var(--shadow-card);
  transition:border-color var(--dur-fast),box-shadow var(--dur-fast);
}
.round:hover{border-color:var(--line-2)}
.round.has-selection{border-color:var(--brand-soft-2)}
.round-head{display:flex;align-items:center;gap:4px;padding:0 4px 4px;min-height:26px}
.round-check{margin-left:-2px}
.round-index{font-size:12px;font-weight:650;color:var(--ink-2);letter-spacing:.01em}
.round-rule{flex:1;height:1px;background:var(--line);margin:0 4px}
.round-count{font-size:11.5px;color:var(--ink-3);white-space:nowrap;font-variant-numeric:tabular-nums}
.round-body{display:flex;flex-direction:column}
.msg-row{
  display:flex;align-items:flex-start;gap:8px;
  min-height:44px;padding:7px 6px;border-radius:var(--radius-sm);
  transition:background var(--dur-fast);
}
.msg-row + .msg-row{box-shadow:inset 0 1px 0 #F0EEE6}
label.msg-row{cursor:pointer}
label.msg-row:hover{background:#F7F6F1}
label.msg-row.is-selected{background:#F1F7F3}
label.msg-row:active{background:var(--brand-soft)}
.msg-row .role{
  flex:none;display:inline-flex;align-items:center;justify-content:center;
  height:22px;min-width:38px;padding:0 7px;margin-top:0;
  border-radius:6px;font-size:11.5px;font-weight:650;line-height:1;
}
.role--user{background:#F1EEE6;color:#5A5341;border:1px solid #E6E1D3}
.role--assistant{background:var(--brand-soft);color:#15513F;border:1px solid var(--brand-soft-2)}
.snippet{
  flex:1;min-width:0;margin:0;font-size:13px;line-height:20px;color:var(--ink-2);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;
  overflow-wrap:anywhere;
}
.msg-row.is-selected .snippet{color:var(--ink)}

/* 自定义复选框：视觉 18px，命中区 28px，整行可点 */
.check{
  position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;
  width:28px;height:28px;margin:-4px -3px -4px -4px;cursor:pointer;
}
.check input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.check .box{
  width:18px;height:18px;border:1.5px solid #8FA198;border-radius:5px;background:var(--surface);
  display:grid;place-items:center;color:#fff;
  transition:background var(--dur-fast),border-color var(--dur-fast),box-shadow var(--dur-fast);
}
.check:hover input:not(:disabled) + .box{border-color:var(--brand);box-shadow:0 0 0 3px rgba(23,96,77,.10)}
.check input:checked + .box,.check input:indeterminate + .box{background:var(--brand);border-color:var(--brand)}
.check input:checked + .box::after{
  content:"";width:9px;height:5px;border-left:2px solid #fff;border-bottom:2px solid #fff;
  transform:rotate(-45deg) translate(1px,-1px);
}
.check input:indeterminate + .box::after{content:"";width:9px;height:2px;border-radius:2px;background:#fff}
.check input:focus-visible + .box{outline:2px solid var(--focus);outline-offset:2px}
.check input:disabled + .box{opacity:.5;background:var(--surface-2)}
.check input:disabled:checked + .box,.check input:disabled:indeterminate + .box{background:#6F8E80;border-color:#6F8E80;opacity:.8}
.check input:disabled ~ *{cursor:not-allowed}

/* 空状态 */
.empty-state{
  min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;
  text-align:center;padding:28px 20px 36px;gap:6px;
}
.empty-icon{
  width:56px;height:56px;border-radius:18px;display:grid;place-items:center;
  background:var(--brand-soft);color:var(--brand);font-size:28px;margin-bottom:6px;
  box-shadow:inset 0 0 0 1px var(--brand-soft-2);
}
.empty-state h3{margin:0;font-size:15px;font-weight:650;color:var(--ink)}
.empty-state p{margin:0;max-width:280px;font-size:12.5px;line-height:20px;color:var(--ink-2)}
.empty-state .btn{margin-top:10px}

/* ============================================================
   右侧：摘要、格式、反馈与主操作
   ============================================================ */
.rail{
  display:flex;flex-direction:column;gap:16px;min-height:0;height:100%;
  padding:16px;overflow-y:auto;overscroll-behavior:contain;
  background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-xl);
  box-shadow:var(--shadow-card);scrollbar-width:thin;scrollbar-color:#C9D2CB transparent;
}
.rail > *{flex:none}
.rail-label{
  font-size:11.5px;font-weight:680;letter-spacing:.06em;color:var(--ink-3);
  display:block;padding:0;
}
.summary-top{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:24px}
.badge{
  display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;
  border-radius:var(--radius-full);font-size:11.5px;font-weight:650;line-height:1;white-space:nowrap;
  border:1px solid transparent;
}
.badge .icon{font-size:12px}
.badge--partial{background:var(--amber-bg);border-color:var(--amber-line);color:var(--amber-ink)}
.badge--visible{background:var(--brand-soft);border-color:var(--brand-soft-2);color:#15513F}
.badge--muted{background:var(--surface-2);border-color:var(--line);color:var(--ink-3)}
.counts{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0 10px}
.count{
  display:flex;align-items:baseline;gap:5px;padding:9px 11px;
  background:var(--surface-2);border-radius:var(--radius-md);min-width:0;
}
.count-num{
  font-size:26px;line-height:32px;font-weight:680;letter-spacing:-.03em;color:var(--ink);
  font-variant-numeric:tabular-nums;
}
.count-label{font-size:12px;color:var(--ink-2);white-space:nowrap}
.summary-note{margin:0;font-size:12.5px;line-height:19px;color:var(--ink-2)}
.filename-row{
  display:flex;flex-direction:column;gap:3px;margin-top:10px;padding-top:10px;
  border-top:1px dashed var(--line);
}
.filename-label{font-size:11px;font-weight:600;color:var(--ink-3);letter-spacing:.02em}
.filename-code{
  display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--font-mono);font-size:11px;line-height:17px;color:var(--ink-2);
}

.format-fieldset{border:0;padding:0;margin:0;min-width:0}
.format-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}
.format-card{
  position:relative;display:flex;flex-direction:column;gap:5px;min-height:76px;
  padding:10px 10px 9px;background:var(--surface);border:1px solid var(--line);
  border-radius:var(--radius-md);cursor:pointer;
  transition:border-color var(--dur-fast),background var(--dur-fast),box-shadow var(--dur-fast);
}
.format-card input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.format-card:hover{border-color:var(--line-strong);background:#FCFBF8}
.fc-top{display:flex;align-items:center;gap:6px;padding-right:16px;min-width:0}
.fc-icon{font-size:17px;color:var(--ink-2);display:inline-flex}
.fc-title{font-size:12.5px;font-weight:650;line-height:18px;color:var(--ink);white-space:nowrap}
.fc-desc{font-size:11.5px;line-height:16px;color:var(--ink-3)}
.fc-check{
  position:absolute;top:9px;right:8px;width:15px;height:15px;border-radius:50%;
  display:none;place-items:center;background:var(--brand);color:#fff;font-size:11px;
}
.format-card.is-selected{background:var(--brand-soft);border-color:var(--brand);box-shadow:inset 0 0 0 1px var(--brand)}
.format-card.is-selected .fc-icon{color:var(--brand)}
.format-card.is-selected .fc-desc{color:#2C5547}
.format-card.is-selected .fc-check{display:grid}
.format-card input:focus-visible ~ .fc-check{outline:2px solid var(--focus);outline-offset:2px}
.format-card:has(input:focus-visible){outline:2px solid var(--focus);outline-offset:2px}
.format-card:has(input:disabled){cursor:not-allowed;opacity:.55}
.format-card:has(input:disabled):hover{border-color:var(--line);background:var(--surface)}
.format-card.is-selected:has(input:disabled):hover{background:var(--brand-soft);border-color:var(--brand)}

.rail-feedback{display:flex;flex-direction:column;gap:8px}
.rail-feedback:empty{display:none}
/* 导出进行中与结果态：右栏聚焦当前状态，隐藏已完成选择的摘要细节与格式选择 */
.rail.is-result,.rail.is-error{gap:12px}
.rail.is-result .summary-note,.rail.is-result .filename-row,
.rail.is-error .summary-note,.rail.is-error .filename-row{display:none}
.rail.is-result .counts,.rail.is-error .counts{margin-bottom:0}
.rail.is-result .format-fieldset,.rail.is-error .format-fieldset{display:none}
.status-card{
  border:1px solid var(--line);border-radius:var(--radius-lg);padding:12px;
  background:var(--surface);font-size:12.5px;line-height:19px;
}
.status-head{display:flex;align-items:flex-start;gap:9px}
.status-head > .icon,.status-head > .spinner{margin-top:2px;font-size:16px}
.status-head-copy{min-width:0;flex:1}
.status-title{font-size:13px;font-weight:650;line-height:20px;color:var(--ink)}
.status-sub{font-size:11.5px;line-height:17px;color:var(--ink-3);margin-top:1px}
.status-step{margin-left:auto;font-size:12px;color:var(--ink-2);font-variant-numeric:tabular-nums;white-space:nowrap;padding-top:2px}
.status-text{margin:7px 0 0;font-size:12.5px;line-height:19px;color:var(--ink-2)}
.status-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:9px}
.status-icon{
  width:26px;height:26px;border-radius:50%;display:grid;place-items:center;flex:none;font-size:17px;
}
.status-icon--success{background:var(--brand);color:#fff}
.status-icon--info{background:var(--info-bg);color:var(--info-ink);box-shadow:inset 0 0 0 1px var(--info-line)}
.status-icon--error{background:var(--danger-bg);color:var(--danger-ink);box-shadow:inset 0 0 0 1px var(--danger-line)}

.status-card--progress{background:#F6FAF8;border-color:var(--brand-soft-2)}
.status-card--success{background:var(--brand-soft);border-color:var(--brand-soft-2)}
.status-card--success .status-title{color:#104535}
.status-card--success .status-text{color:#2C5547}
.status-card--info{background:var(--info-bg);border-color:var(--info-line)}
.status-card--info .status-title{color:var(--info-ink)}
.status-card--info .status-text{color:#2E4C68}
.status-card--error{background:var(--danger-bg);border-color:var(--danger-line)}
.status-card--error .status-title{color:var(--danger-ink)}
.status-card--error .status-text{color:#78312A}
.progress{
  height:6px;border-radius:var(--radius-full);background:#DCEAE3;overflow:hidden;margin-top:10px;
}
.progress > span{
  display:block;height:100%;border-radius:inherit;background:var(--brand);
  transition:width 420ms var(--ease);
}
.progress-meta{display:flex;justify-content:space-between;margin-top:5px;font-size:11px;color:var(--ink-3);font-variant-numeric:tabular-nums}
.file-chip{
  display:flex;align-items:center;gap:7px;margin-top:9px;padding:8px 9px;
  background:rgba(255,255,255,.72);border:1px solid rgba(23,96,77,.16);border-radius:var(--radius-sm);
  font-family:var(--font-mono);font-size:11px;line-height:16px;color:#1E4639;min-width:0;
}
.file-chip .icon{font-size:15px;flex:none}
.file-chip span{overflow-wrap:anywhere;min-width:0}
.print-steps{margin:9px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:5px}
.print-steps li{display:flex;gap:7px;font-size:12.5px;line-height:19px;color:#2E4C68}
.print-steps b{
  flex:none;width:17px;height:17px;margin-top:1px;border-radius:50%;background:#fff;
  display:inline-grid;place-items:center;font-size:10.5px;font-weight:680;color:var(--info-ink);
  box-shadow:inset 0 0 0 1px var(--info-line);
}
.status-text--warn{color:#6A4317;font-weight:550}

/* 主操作区 */
.cta-area{margin-top:auto;padding-top:2px;display:flex;flex-direction:column;gap:8px}
.cta-reason{
  display:flex;align-items:flex-start;gap:6px;margin:0;padding:8px 10px;
  border-radius:var(--radius-sm);background:var(--surface-2);color:var(--ink-2);
  font-size:12px;line-height:18px;
}
.cta-reason .icon{font-size:14px;margin-top:2px;color:var(--ink-3)}
.cta-reason--warn{background:var(--amber-bg);color:var(--amber-ink);border:1px solid var(--amber-line)}
.cta-reason--warn .icon{color:var(--amber-ink)}
.cta-helper{margin:0;text-align:center;font-size:11.5px;line-height:17px;color:var(--ink-3)}
.cta-helper strong{font-weight:650;color:var(--ink-2)}
.cta-stack{display:flex;flex-direction:column;gap:6px}

.btn{
  appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:7px;
  height:38px;padding:0 14px;border:1px solid transparent;border-radius:var(--radius-md);
  font-size:13px;font-weight:640;line-height:1;white-space:nowrap;
  transition:background var(--dur-fast),border-color var(--dur-fast),box-shadow var(--dur-fast),transform var(--dur-fast),color var(--dur-fast);
}
.btn .icon{font-size:16px}
.btn:active:not(:disabled){transform:translateY(1px)}
.btn:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.btn-primary{
  background:var(--brand);color:var(--on-brand);
  box-shadow:0 1px 2px rgba(8,40,29,.26),inset 0 1px 0 rgba(255,255,255,.12);
}
.btn-primary:hover:not(:disabled){background:var(--brand-hover)}
.btn-primary:active:not(:disabled){background:var(--brand-active)}
.btn-primary:disabled{background:var(--disabled-bg);color:var(--disabled-ink);box-shadow:none;border-color:transparent}
.btn-secondary{background:var(--surface);color:var(--ink);border-color:var(--line-2)}
.btn-secondary:hover:not(:disabled){background:var(--surface-2);border-color:var(--line-strong)}
.btn-secondary:active:not(:disabled){background:var(--surface-3)}
.btn-soft{background:var(--brand-soft);color:#114838;border-color:var(--brand-soft-2)}
.btn-soft:hover:not(:disabled){background:var(--brand-soft-2)}
.btn-amber{background:var(--amber-solid);color:#fff;box-shadow:0 1px 2px rgba(64,32,3,.2)}
.btn-amber:hover:not(:disabled){background:var(--amber-solid-hover)}
.btn-ghost{background:transparent;color:var(--brand);border-color:transparent}
.btn-ghost:hover:not(:disabled){background:var(--brand-soft)}
.btn-ghost:active:not(:disabled){background:var(--brand-soft-2)}
.btn-lg{height:46px;width:100%;font-size:14px;border-radius:var(--radius-lg)}
.btn-sm{height:31px;padding:0 10px;font-size:12px;border-radius:var(--radius-sm);gap:5px}
.btn-sm .icon{font-size:14px}
.btn:disabled{cursor:not-allowed}
.btn-secondary:disabled,.btn-soft:disabled,.btn-ghost:disabled,.btn-amber:disabled{
  background:var(--surface-2);color:#5C6C64;border-color:var(--line);box-shadow:none;opacity:.85;
}
.btn-row{display:flex;align-items:center;gap:8px}
.btn-row > .btn-primary{flex:1}
.icon-btn{
  flex:none;width:40px;height:40px;display:grid;place-items:center;padding:0;
  border:1px solid transparent;border-radius:var(--radius-md);background:transparent;color:var(--ink-2);
  transition:background var(--dur-fast),color var(--dur-fast),transform var(--dur-fast);
}
.icon-btn .icon{font-size:19px}
.icon-btn:hover{background:var(--surface-2);color:var(--ink)}
.icon-btn:active{transform:translateY(1px);background:var(--surface-3)}
.icon-btn:focus-visible{outline:2px solid var(--focus);outline-offset:2px}

/* 轻量提示（重试等） */
.toast{
  position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:100;
  background:#13261F;color:#F1F7F4;border-radius:var(--radius-full);
  padding:8px 14px;font-size:12.5px;box-shadow:0 8px 24px rgba(0,0,0,.24);
  animation:toast-in var(--dur) var(--ease);
}
@keyframes toast-in{from{opacity:0;transform:translate(-50%,6px)}to{opacity:1;transform:translate(-50%,0)}}

/* 矮视口（如 1024×768）压缩纵向节奏，保证主操作始终在右栏首屏内 */
@media (max-height:780px) and (min-width:861px){
  .dialog-head{padding:16px 28px 12px}
  .dialog h2{font-size:22px;margin:4px 0 2px}
  .dialog-body{padding:14px 28px 18px}
  .rail{gap:12px;padding:14px}
  .counts{margin:8px 0}
  .count{padding:7px 10px}
  .count-num{font-size:23px;line-height:28px}
  .summary-note{font-size:12px;line-height:18px}
  .filename-row{margin-top:8px;padding-top:8px}
  .format-grid{gap:6px;margin-top:6px}
  .format-card{min-height:70px;padding:8px 10px}
  .btn-lg{height:44px}
}
@media (max-width:860px){
  .back{padding:8px 0 0;align-items:flex-end}
  .dialog{width:100%;height:calc(100% - 8px);border-radius:20px 20px 0 0;border-bottom:0}
  .dialog-head{padding:16px 18px 12px}
  .eyebrow{font-size:11px}
  .dialog h2{font-size:21px;margin:4px 0 2px}
  .dialog-body{padding:12px 16px 0;overflow:hidden}
  .workspace{display:flex;flex-direction:column;gap:10px}
  .main{flex:1;gap:9px}
  .seg > span{height:36px;font-size:13px}
  .scope-hint{font-size:12px;margin-top:6px}
  .message-scroll{margin:0 -6px;padding:2px 6px 6px}
  .rail{
    flex:none;height:auto;margin:0 -16px;padding:10px 16px 14px;gap:8px;
    border-radius:16px 16px 0 0;border-left:0;border-right:0;border-bottom:0;
    box-shadow:0 -8px 22px rgba(8,26,19,.09);overflow:visible;
  }
  .rail .summary-card{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .summary-top{order:2;min-height:0}
  .rail .rail-label{display:none}
  .counts{order:1;display:flex;gap:6px;margin:0;flex:1}
  .count{padding:4px 10px;gap:4px;border-radius:8px;flex:1;justify-content:center}
  .count-num{font-size:19px;line-height:26px}
  .count-label{font-size:11.5px}
  .summary-note,.filename-row{display:none}
  .format-grid{grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:6px}
  .format-card{
    flex-direction:row;align-items:center;justify-content:center;gap:5px;
    min-height:38px;padding:0 4px;border-radius:9px;
  }
  .fc-top{gap:4px;padding-right:0}
  .fc-icon{font-size:15px}
  .fc-title{font-size:12px}
  .fc-desc,.fc-check{display:none!important}
  .format-fieldset .rail-label{display:block;font-size:11px}
  .status-card{padding:10px}
  .cta-helper{display:none}
  .cta-area{gap:6px}
  .btn-lg{height:44px}
  .status-card--success .status-text,.status-card--info .status-text{font-size:12px}
  .status-card--info .print-steps{display:none}
  .launch-fab{right:16px;bottom:86px}
}
@media (max-width:380px){
  .seg > span{font-size:12.5px;gap:4px}
  .seg > span .icon{display:none}
  .dialog h2{font-size:20px}
  .count{padding:4px 6px}
}

@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{
    animation-duration:.01ms!important;animation-iteration-count:1!important;
    transition-duration:.01ms!important;scroll-behavior:auto!important;
  }
  .spinner{border-color:var(--brand-soft-2);border-top-color:var(--brand);border-right-color:var(--brand)}
  .spinner--on-brand{border-color:rgba(255,255,255,.4);border-right-color:#fff;border-top-color:#fff}
}

/* Product integration: never change the host document or its scrolling. */
.back { overflow: hidden; }
.dialog { min-width: 0; min-height: 0; max-height: 100%; }
.dialog-head, .scope-fieldset, .history-region, .list-toolbar { flex-shrink: 0; }
.list-toolbar, .toolbar-left, .btn-row { flex-wrap: wrap; }
.head-copy, .dialog-body, .workspace, .rail, .summary-card, .summary-top { min-width: 0; }
.notice-body, .status-head-copy, .cta-reason { overflow-wrap: anywhere; }
.toolbar-left { row-gap: 2px; }
.message-scroll { overflow-x: hidden; }
.round, .msg-row { min-width: 0; }
.message-item { display: flex; align-items: flex-start; min-width: 0; }
.message-item > .msg-row { flex: 1; }
.message-item + .message-item { box-shadow: inset 0 1px 0 var(--surface-2); }
.snippet.is-expanded { display: block; -webkit-line-clamp: unset; }
.snippet-toggle {
  flex: none; align-self: flex-start; width: 36px; min-height: 36px; padding: 4px 2px;
  border: 0; border-radius: var(--radius-xs); background: transparent;
  color: var(--brand); font-size: var(--text-micro); cursor: pointer;
}
.snippet-toggle:hover:not(:disabled) { background: var(--brand-soft); }
.snippet-toggle:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
.snippet-toggle:disabled { color: var(--disabled-ink); cursor: not-allowed; }
@media (pointer: coarse) { .snippet-toggle { width: 44px; min-height: 44px; } }
.check input:disabled, .format-card input:disabled { cursor: not-allowed; }
.toast { max-width: calc(100% - 32px); text-align: center; overflow-wrap: anywhere; }
@media (max-width: 860px) {
  .rail { padding-bottom: max(14px, env(safe-area-inset-bottom, 0px)); }
  .launch-fab { right: max(16px, env(safe-area-inset-right, 0px)); }
}
/* Short phones: scroll the review area, not the primary action. Scope/history
   remain reachable above the list while the export rail stays in the viewport. */
@media (max-width: 860px) and (min-height: 360px) and (max-height: 740px) {
  .dialog-head { padding: 12px 16px 10px; }
  .main { overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; }
  .message-scroll { flex: none; max-height: none; overflow: visible; }
}
@media (max-width: 860px) and (min-height: 360px) and (max-height: 559px) {
  .dialog-head { padding: 8px 16px; align-items: center; }
  .dialog h2 { font-size: 19px; margin: 0; }
  .dialog-head .eyebrow, .dialog-head .session-title { display: none; }
  .dialog-body { padding-top: 8px; }
  .icon-btn { height: 32px; }
  .rail { gap: 6px; padding-top: 6px; padding-bottom: max(8px, env(safe-area-inset-bottom, 0px)); }
  .status-card { padding: 8px; }
}
/* Extremely short landscape: scroll the complete work area rather than clipping
   a pending-history warning or a success card taller than the available space. */
@media (max-height: 359px) {
  .dialog-body { overflow-y: auto; overscroll-behavior: contain; }
  .workspace { height: auto; min-height: 100%; }
  .main { flex: none; min-height: 0; }
  .message-scroll { flex: none; min-height: 120px; max-height: 24vh; max-height: 24dvh; }
  .rail { height: auto; overflow: visible; }
}
`;
