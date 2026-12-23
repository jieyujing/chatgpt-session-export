/** Isolated Shadow DOM styles for the conversation navigation rail. */
export const timelineSheet = `
.timeline-bar{
  --tl-bg:rgba(251,250,246,.86);
  --tl-border:rgba(22,37,31,.10);
  --tl-dot:#AEBAB2;
  --tl-dot-hover:#5F6F67;
  --tl-active:#17604D;
  --tl-active-ring:rgba(23,96,77,.20);
  --tl-star:#B36B10;
  --tl-focus:#0E6B57;
  --tl-tip-bg:#FFFFFF;
  --tl-tip-ink:#16251F;
  --tl-tip-line:rgba(22,37,31,.10);
  --tl-tip-shadow:0 12px 32px rgba(8,26,19,.18),0 2px 8px rgba(8,26,19,.10);
  --tl-dot-size:8px;
  --tl-hit:28px;
  --tl-hold-ms:550ms;
  --tl-pad-block:18px;
  --tl-gap:26px;
  position:fixed;
  top:72px;
  bottom:160px;
  right:calc(var(--tl-right,10px) + env(safe-area-inset-right,0px));
  width:28px;
  z-index:2147483645;
  border:1px solid var(--tl-border);
  border-radius:999px;
  background:var(--tl-bg);
  box-shadow:0 8px 24px rgba(8,26,19,.10),0 1px 3px rgba(8,26,19,.08);
  -webkit-backdrop-filter:blur(10px) saturate(1.1);
  backdrop-filter:blur(10px) saturate(1.1);
  color-scheme:light;
  font-family:var(--font-sans);
  font-size:12px;
  line-height:1.5;
  opacity:.74;
  transition:opacity 160ms var(--ease),background-color 160ms var(--ease),border-color 160ms var(--ease);
  -webkit-user-select:none;
  user-select:none;
}
.timeline-bar:hover,.timeline-bar:focus-within{opacity:1}
.timeline-bar.dark{
  --tl-bg:rgba(26,36,32,.88);
  --tl-border:rgba(255,255,255,.11);
  --tl-dot:rgba(208,222,214,.38);
  --tl-dot-hover:rgba(226,240,232,.84);
  --tl-active:#6FD0B2;
  --tl-active-ring:rgba(111,208,178,.20);
  --tl-star:#F0B65A;
  --tl-focus:#8BE0C6;
  --tl-tip-bg:#1D2A25;
  --tl-tip-ink:#ECF4F0;
  --tl-tip-line:rgba(255,255,255,.13);
  --tl-tip-shadow:0 14px 36px rgba(0,0,0,.38),0 2px 8px rgba(0,0,0,.24);
  color-scheme:dark;
  box-shadow:0 10px 28px rgba(0,0,0,.28);
}
.timeline-track{
  position:absolute;
  inset:0;
  overflow-y:auto;
  overflow-x:hidden;
  scrollbar-width:none;
  overscroll-behavior:contain;
  border-radius:999px;
}
.timeline-track::-webkit-scrollbar{display:none;width:0;height:0}
.timeline-track-content{position:relative;width:100%;min-height:100%}
.timeline-dot{
  position:absolute;
  left:50%;
  width:var(--tl-hit);
  height:var(--tl-hit);
  margin:0;
  padding:0;
  border:0;
  border-radius:50%;
  background:transparent;
  transform:translate(-50%,-50%);
  cursor:pointer;
  touch-action:manipulation;
  -webkit-touch-callout:none;
  -webkit-tap-highlight-color:transparent;
  font-size:0;
  line-height:0;
}
.timeline-dot::after{
  content:"";
  position:absolute;
  left:50%;
  top:50%;
  width:var(--tl-dot-size);
  height:var(--tl-dot-size);
  border-radius:50%;
  background:var(--tl-dot);
  transform:translate(-50%,-50%);
  transition:transform 150ms var(--ease),background-color 150ms var(--ease),box-shadow 150ms var(--ease);
}
.timeline-dot:hover::after{
  background:var(--tl-dot-hover);
  transform:translate(-50%,-50%) scale(1.25);
}
.timeline-dot:focus-visible{outline:2px solid var(--tl-focus);outline-offset:-4px}
.timeline-dot.active::after{
  background:var(--tl-bg);
  box-shadow:0 0 0 2px var(--tl-active),0 0 0 5px var(--tl-active-ring);
}
.timeline-dot.starred::after{background:var(--tl-star)}
.timeline-dot.starred.active::after{
  background:var(--tl-star);
  box-shadow:0 0 0 2px var(--tl-active),0 0 0 5px var(--tl-active-ring);
}
.timeline-dot.holding::before{
  content:"";
  position:absolute;
  left:50%;
  top:50%;
  width:calc(var(--tl-dot-size) + 10px);
  height:calc(var(--tl-dot-size) + 10px);
  border:2px solid var(--tl-active);
  border-radius:50%;
  transform:translate(-50%,-50%) scale(.72);
  opacity:.15;
  pointer-events:none;
  animation:tl-hold var(--tl-hold-ms) linear forwards;
}
@keyframes tl-hold{
  from{opacity:.15;transform:translate(-50%,-50%) scale(.72)}
  to{opacity:.72;transform:translate(-50%,-50%) scale(1)}
}
.timeline-tooltip{
  position:absolute;
  right:calc(100% + 11px);
  top:clamp(44px,var(--tl-tip-y,50%),calc(100% - 44px));
  width:max-content;
  min-width:64px;
  max-width:min(288px,calc(100vw - 72px));
  padding:9px 12px;
  border:1px solid var(--tl-tip-line);
  border-radius:12px;
  background:var(--tl-tip-bg);
  color:var(--tl-tip-ink);
  box-shadow:var(--tl-tip-shadow);
  font:500 12px/18px var(--font-sans);
  letter-spacing:0;
  text-align:left;
  opacity:0;
  visibility:hidden;
  pointer-events:none;
  transform:translateY(-50%) scale(.96);
  transform-origin:right center;
  transition:opacity 120ms var(--ease),transform 120ms var(--ease),visibility 120ms;
  z-index:1;
}
.timeline-tooltip.visible{
  opacity:1;
  visibility:visible;
  transform:translateY(-50%) scale(1);
}
.timeline-tooltip::after{
  content:"";
  position:absolute;
  top:50%;
  right:-5px;
  width:9px;
  height:9px;
  border-top:1px solid var(--tl-tip-line);
  border-right:1px solid var(--tl-tip-line);
  background:var(--tl-tip-bg);
  transform:translateY(-50%) rotate(45deg);
}
.timeline-tooltip-text{
  display:-webkit-box;
  -webkit-box-orient:vertical;
  -webkit-line-clamp:3;
  overflow:hidden;
  white-space:normal;
  overflow-wrap:anywhere;
  word-break:break-word;
}
.timeline-sr{
  position:absolute!important;
  width:1px!important;
  height:1px!important;
  margin:-1px!important;
  padding:0!important;
  border:0!important;
  overflow:hidden!important;
  clip:rect(0 0 0 0)!important;
  white-space:nowrap!important;
}
@media (max-width:700px){
  .timeline-bar{
    top:64px;
    bottom:146px;
    right:calc(var(--tl-right,6px) + env(safe-area-inset-right,0px));
    width:26px;
    opacity:.80;
  }
  .timeline-tooltip{max-width:min(264px,calc(100vw - 62px))}
}
@media (prefers-reduced-motion:reduce){
  .timeline-bar,.timeline-dot::after,.timeline-tooltip{transition-duration:.01ms!important}
  .timeline-dot.holding::before{animation:none!important;opacity:.6}
}
`;
