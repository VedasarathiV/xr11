/** A compact in-page action for direct document, archive and release links. */
import { api } from '../shared/api';
import { filenameFromUrl } from '../shared/rules';
import { isLikelyDownloadLink } from '../shared/file-links';
import { icons } from '../shared/icons';

const CSS = `
:host { all: initial; pointer-events: none; }
* { box-sizing: border-box; }
.button {
  position: fixed; z-index: 2147483647; display: inline-flex; align-items: center; gap: 8px;
  height: 34px; padding: 0 12px; border: 1px solid rgba(110,169,255,.55); border-radius: 999px;
  color: #f5f8ff; background: linear-gradient(180deg, #2d4b78, #192c49);
  box-shadow: 0 8px 24px rgba(0,0,0,.36), 0 0 0 1px rgba(8,16,31,.45), inset 0 1px rgba(255,255,255,.16);
  font: 600 12px/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  white-space: nowrap; cursor: pointer; opacity: 0; transform: translateY(3px); pointer-events: none;
  transition: opacity .14s ease, transform .14s ease, background .14s ease, border-color .14s ease;
}
.button.show { opacity: 1; transform: none; pointer-events: auto; }
.button:hover, .button:focus-visible { background: linear-gradient(180deg, #3b639d, #203a60); border-color: #9bc5ff; outline: none; }
.button:focus-visible { box-shadow: 0 0 0 3px rgba(135,185,255,.75), 0 8px 24px rgba(0,0,0,.36); }
.button:disabled { cursor: progress; opacity: .96; }
.button svg { flex: none; }
@media (prefers-reduced-motion: reduce) { .button { transition: none; } }
`;

const HIDE_DELAY = 180;

export class FileDownloadButton {
  private host: HTMLDivElement | null = null;
  private button: HTMLButtonElement | null = null;
  private anchor: HTMLAnchorElement | null = null;
  private hideTimer: number | undefined;
  private busy = false;

  constructor() {
    if (document.documentElement) this.start();
    else document.addEventListener('DOMContentLoaded', () => this.start(), { once: true });
  }

  private start(): void {
    if (this.host || !document.documentElement) return;
    this.host = document.createElement('div');
    this.host.setAttribute('data-xr11-file-button', '');
    this.host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;overflow:visible;pointer-events:none;';
    const root = this.host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${CSS}</style><button class="button" type="button" aria-label="Download this file with xr11">${icons.download(15)}<span>Download with xr11</span></button>`;
    this.button = root.querySelector('button');
    this.button?.addEventListener('click', this.onClick);
    this.host.addEventListener('pointerenter', this.cancelHide);
    this.host.addEventListener('pointerleave', this.scheduleHide);
    document.documentElement.appendChild(this.host);
    window.addEventListener('pointerover', this.onPointerOver, true);
    window.addEventListener('pointerout', this.onPointerOut, true);
    window.addEventListener('focusin', this.onFocusIn, true);
    window.addEventListener('focusout', this.onFocusOut, true);
    window.addEventListener('scroll', this.onViewportChange, true);
    window.addEventListener('resize', this.onViewportChange);
  }

  private onPointerOver = (event: PointerEvent): void => {
    if (this.host?.contains(event.target as Node)) return;
    const anchor = this.anchorFrom(event.target);
    if (anchor) this.show(anchor);
    else this.scheduleHide();
  };

  private onPointerOut = (event: PointerEvent): void => {
    if (this.host?.contains(event.relatedTarget as Node | null)) return;
    if (event.relatedTarget instanceof Element) {
      const next = this.anchorFrom(event.relatedTarget);
      if (next) { this.show(next); return; }
    }
    this.scheduleHide();
  };

  private onFocusIn = (event: FocusEvent): void => {
    const anchor = this.anchorFrom(event.target);
    if (anchor) this.show(anchor);
  };

  private onFocusOut = (event: FocusEvent): void => {
    if (this.host?.contains(event.relatedTarget as Node | null)) return;
    this.scheduleHide();
  };

  private anchorFrom(target: EventTarget | null): HTMLAnchorElement | null {
    if (!(target instanceof Element) || this.host?.contains(target)) return null;
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    if (!anchor || anchor.closest('video, audio') || !isLikelyDownloadLink(anchor.href)) return null;
    return anchor;
  }

  private show(anchor: HTMLAnchorElement): void {
    if (!this.button || !this.host) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = undefined;
    this.anchor = anchor;
    this.button.disabled = this.busy;
    this.button.querySelector('span')!.textContent = this.busy ? 'Adding…' : 'Download with xr11';
    this.button.title = filenameFromUrl(anchor.href) || 'Download with xr11';
    this.position();
    this.button.classList.add('show');
  }

  private position(): void {
    if (!this.anchor?.isConnected || !this.host || !this.button) return;
    const rect = this.anchor.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom < 0 || rect.top > window.innerHeight) { this.scheduleHide(); return; }
    const width = Math.min(184, window.innerWidth - 16);
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
    const below = rect.bottom + 8;
    const top = below <= window.innerHeight - 42 ? below : Math.max(8, rect.top - 42);
    this.button.style.left = `${left}px`;
    this.button.style.top = `${top}px`;
  }

  private onViewportChange = (): void => { if (this.anchor) this.position(); };

  private cancelHide = (): void => {
    clearTimeout(this.hideTimer);
    this.hideTimer = undefined;
  };

  private scheduleHide = (): void => {
    if (this.hideTimer) return;
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = undefined;
      this.anchor = null;
      this.button?.classList.remove('show');
    }, HIDE_DELAY);
  };

  private onClick = async (event: MouseEvent): Promise<void> => {
    event.preventDefault();
    event.stopPropagation();
    const url = this.anchor?.href;
    if (!url || this.busy) return;
    this.busy = true;
    if (this.button) {
      this.button.disabled = true;
      this.button.querySelector('span')!.textContent = 'Adding…';
    }
    try {
      const result = await api.runtime.sendMessage({ kind: 'downloadLink', url });
      if (!result?.ok) throw new Error(result?.error || 'xr11 did not accept this file');
      if (this.button) this.button.querySelector('span')!.textContent = 'Added to xr11';
    } catch (error) {
      if (this.button) this.button.querySelector('span')!.textContent = error instanceof Error ? 'xr11 unavailable' : 'Could not add';
    } finally {
      this.busy = false;
      if (this.button) this.button.disabled = false;
      window.setTimeout(() => this.scheduleHide(), 1000);
    }
  };
}
