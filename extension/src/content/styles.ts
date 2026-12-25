/** Styles for in-page xr11 download buttons (inside a shadow root). */
export const VIDEO_BUTTON_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.wrap {
  position: fixed; top: 0; left: 0;
  font: 500 12.5px/1.2 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  color: #f3f5fb;
  opacity: 0; transform: translate3d(var(--x, 0px), var(--y, 0px), 0) scale(.94);
  transform-origin: top right;
  transition: opacity .16s ease, transform .16s cubic-bezier(.2,.9,.3,1.2);
  pointer-events: none;
  -webkit-font-smoothing: antialiased;
}
.wrap.show { opacity: 1; transform: translate3d(var(--x, 0px), var(--y, 0px), 0) scale(1); }
.wrap.show .pill, .wrap.show .menu { pointer-events: auto; }
.glass {
  background: rgba(16,22,30,.94);
  -webkit-backdrop-filter: blur(18px) saturate(150%);
  backdrop-filter: blur(18px) saturate(150%);
  border: 1px solid rgba(226,238,245,.14);
  box-shadow: 0 14px 38px rgba(0,0,0,.42), 0 1px 0 rgba(255,255,255,.12) inset;
}
.pill {
  display: inline-flex; align-items: center; gap: 7px;
  min-height: 38px; padding: 0 13px 0 11px; border-radius: 999px;
  border-color: rgba(91,211,194,.42);
  background: rgba(18,31,38,.96);
  cursor: grab; color: #f5f8fa; font: inherit; letter-spacing: .01em;
  outline: none; user-select: none; white-space: nowrap; touch-action: none;
  transition: background .15s ease, border-color .15s ease, box-shadow .15s ease, transform .12s ease;
}
.pill:active:not(:disabled) { transform: scale(.98); }
.wrap.dragging { transition: none; }
.wrap.dragging .pill { cursor: grabbing; }
.pill:hover, .pill[aria-expanded="true"] {
  border-color: rgba(112,232,213,.82);
  background: rgba(20,48,51,.98);
  box-shadow: 0 14px 38px rgba(0,0,0,.46), 0 0 0 3px rgba(91,211,194,.2), 0 1px 0 rgba(255,255,255,.16) inset;
}
.pill:focus-visible { outline: 2px solid #76e6d5; outline-offset: 3px; }
.pill .label { font-weight: 600; }
.pill .chev { color: #82e1d1; }
.pill:disabled { opacity: .94; cursor: progress; }
.pill .chev { opacity: .7; display: inline-flex; transition: transform .15s ease; }
.pill[aria-expanded="true"] .chev { transform: rotate(180deg); }
.pill.done { border-color: rgba(79,224,163,.55); }
.pill.err { border-color: rgba(255,107,139,.6); }
.xr11-mark { display: block; filter: drop-shadow(0 0 6px rgba(91,211,194,.26)); }
.menu {
  position: absolute; right: 0; top: 38px;
  width: min(320px, calc(100vw - 24px)); max-height: min(380px, calc(100vh - 64px)); overflow: auto;
  border-radius: 16px; padding: 7px;
  display: none;
  scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.25) transparent;
}
.menu.open { display: block; animation: pop .14s ease-out; }
.menu.up { top: auto; bottom: 38px; }
@keyframes pop { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.head { display: flex; align-items: center; gap: 8px; padding: 6px 8px 8px; border-bottom: 1px solid rgba(255,255,255,.08); margin-bottom: 4px; }
.head .t { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.head .src { font-size: 10.5px; text-transform: uppercase; letter-spacing: .08em; color: rgba(243,245,251,.5); }
.group { padding: 8px 8px 4px; font-size: 10.5px; text-transform: uppercase; letter-spacing: .08em; color: rgba(243,245,251,.48); }
.item {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 8px; border: 0; border-radius: 9px; background: transparent;
  color: inherit; font: inherit; text-align: left; cursor: pointer;
}
.item:hover, .item:focus-visible { background: rgba(255,255,255,.08); outline: none; }
.item:focus-visible { box-shadow: inset 0 0 0 1px rgba(112,232,213,.72); }
.item .ic { flex: none; display: inline-flex; color: #82e1d1; }
.item .tx { flex: 1; min-width: 0; }
.item .l { display: block; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.item .d { display: block; margin-top: 2px; font-size: 11px; color: rgba(243,245,251,.55); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.item .go { opacity: .65; color: #a8e8de; display: inline-flex; transition: opacity .12s, transform .12s; }
.item:hover .go, .item:focus-visible .go { opacity: 1; transform: translateX(-1px); }
.note { margin: 4px; padding: 8px 10px; border-radius: 9px; font-size: 11.5px; line-height: 1.4; color: #c8dcff; background: rgba(75,135,230,.14); border: 1px solid rgba(111,166,255,.24); }
.empty, .loading { padding: 14px 10px; color: rgba(243,245,251,.65); display: flex; align-items: center; gap: 10px; }
.spin { width: 16px; height: 16px; border-radius: 50%; border: 2px solid rgba(255,255,255,.18); border-top-color: #9bc5ff; animation: r .7s linear infinite; }
@keyframes r { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .wrap, .menu.open { transition: none; animation: none; } }
`;
