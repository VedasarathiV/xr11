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
  background: rgba(14,22,27,.97);
  -webkit-backdrop-filter: blur(20px) saturate(145%);
  backdrop-filter: blur(20px) saturate(145%);
  border: 1px solid rgba(175,205,211,.19);
  box-shadow: 0 18px 48px rgba(0,0,0,.46), 0 1px 0 rgba(255,255,255,.08) inset;
}
.pill {
  display: inline-flex; align-items: center; gap: 7px;
  min-height: 38px; padding: 0 13px 0 11px; border-radius: 999px;
  border-color: rgba(255,180,84,.42);
  background: rgba(30,25,19,.98);
  cursor: grab; color: #f5f8fa; font: inherit; letter-spacing: .01em;
  outline: none; user-select: none; white-space: nowrap; touch-action: none;
  transition: background .15s ease, border-color .15s ease, box-shadow .15s ease, transform .12s ease;
}
.pill:active:not(:disabled) { transform: scale(.98); }
.wrap.dragging { transition: none; }
.wrap.dragging .pill { cursor: grabbing; }
.pill:hover, .pill[aria-expanded="true"] {
  border-color: rgba(255,192,100,.86);
  background: rgba(48,35,21,.98);
  box-shadow: 0 14px 38px rgba(0,0,0,.46), 0 0 0 3px rgba(255,180,84,.16), 0 1px 0 rgba(255,255,255,.12) inset;
}
.pill:focus-visible { outline: 2px solid #ffc064; outline-offset: 3px; }
.pill .label { font-weight: 600; }
.pill .chev { color: #ffc064; }
.pill:disabled { opacity: .94; cursor: progress; }
.pill .chev { opacity: .7; display: inline-flex; transition: transform .15s ease; }
.pill[aria-expanded="true"] .chev { transform: rotate(180deg); }
.pill.done { border-color: rgba(79,224,163,.55); }
.pill.err { border-color: rgba(255,107,139,.6); }
.xr11-mark { display: block; filter: drop-shadow(0 0 6px rgba(255,180,84,.20)); }
.menu {
  position: absolute; right: 0; top: 44px;
  width: min(352px, calc(100vw - 20px)); max-height: min(440px, var(--menu-max-height, calc(100vh - 68px)));
  overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable;
  border-radius: 17px; padding: 7px 8px 9px;
  display: none;
  scrollbar-width: thin; scrollbar-color: rgba(255,180,84,.42) transparent;
}
.menu::-webkit-scrollbar { width: 7px; }
.menu::-webkit-scrollbar-track { background: transparent; margin: 10px 0; }
.menu::-webkit-scrollbar-thumb { background: rgba(255,180,84,.32); border: 2px solid transparent; background-clip: padding-box; border-radius: 999px; }
.menu::-webkit-scrollbar-thumb:hover { background-color: rgba(255,180,84,.56); }
.menu.open { display: block; animation: pop .14s ease-out; }
.menu.up { top: auto; bottom: 44px; }
.menu.align-left { right: auto; left: 0; }
@keyframes pop { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.head { position: sticky; top: -7px; z-index: 1; display: flex; align-items: center; gap: 9px; padding: 10px 9px 11px; border-bottom: 1px solid rgba(172,204,210,.12); margin: -7px 0 4px; background: rgba(14,22,27,.97); }
.head .t { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.head .src { flex: none; padding: 4px 7px; border-radius: 999px; background: rgba(255,180,84,.09); color: #ffc064; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .09em; }
.group { padding: 10px 10px 5px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .12em; color: rgba(191,211,216,.58); }
.item {
  display: flex; align-items: center; gap: 10px; width: 100%;
  min-height: 54px; padding: 8px 10px; border: 1px solid transparent; border-radius: 11px; background: transparent;
  color: inherit; font: inherit; text-align: left; cursor: pointer;
  transition: background .12s ease, border-color .12s ease, transform .12s ease;
}
.item:hover, .item:focus-visible { background: rgba(255,180,84,.075); border-color: rgba(255,180,84,.16); outline: none; }
.item:active { transform: scale(.99); }
.item:focus-visible { box-shadow: inset 0 0 0 1px rgba(255,192,100,.78); }
.item .ic { flex: none; width: 30px; height: 30px; align-items: center; justify-content: center; border-radius: 9px; display: inline-flex; color: #ffc064; background: rgba(255,180,84,.09); }
.item .tx { flex: 1; min-width: 0; }
.item .l { display: block; font-size: 13px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.item .d { display: block; margin-top: 3px; font-size: 11px; color: rgba(198,211,215,.62); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.item .go { flex: none; width: 30px; height: 30px; align-items: center; justify-content: center; border-radius: 9px; opacity: .7; color: #ffc064; display: inline-flex; transition: opacity .12s, transform .12s, background .12s; }
.item:hover .go, .item:focus-visible .go { background: rgba(255,180,84,.12); }
.item:hover .go, .item:focus-visible .go { opacity: 1; transform: translateX(-1px); }
.note { display: flex; align-items: flex-start; gap: 8px; margin: 7px 3px 5px; padding: 9px 10px; border-radius: 11px; font-size: 11px; line-height: 1.4; color: #d1d0cd; background: rgba(255,255,255,.035); border: 1px solid rgba(255,255,255,.075); }
.note::before { content: "i"; flex: none; display: grid; place-items: center; width: 16px; height: 16px; margin-top: 1px; border-radius: 50%; color: #ffc064; background: rgba(255,180,84,.12); font-size: 10px; font-weight: 800; font-style: normal; }
.note.warning { color: #f2d2a8; background: rgba(179,126,62,.10); border-color: rgba(216,160,91,.20); }
.note.warning::before { content: "!"; color: #f2bf7c; background: rgba(216,160,91,.14); }
.empty, .loading { padding: 14px 10px; color: rgba(243,245,251,.65); display: flex; align-items: center; gap: 10px; }
.spin { width: 16px; height: 16px; border-radius: 50%; border: 2px solid rgba(255,255,255,.18); border-top-color: #9bc5ff; animation: r .7s linear infinite; }
@keyframes r { to { transform: rotate(360deg); } }
@media (max-width: 420px) { .menu { width: min(352px, calc(100vw - 12px)); } .item { min-height: 50px; } }
@media (prefers-reduced-motion: reduce) { .wrap, .menu.open { transition: none; animation: none; } }
`;
