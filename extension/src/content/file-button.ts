/** A compact in-page action for direct document, archive and release links. */
import { api } from '../shared/api';
import { filenameFromUrl, isHandoffUrl } from '../shared/rules';
import { githubRawUrl, isDownloadAnchor, pageDownloadAction } from '../shared/file-links';
import { icons } from '../shared/icons';

const CSS = `
:host { all: initial; pointer-events: none; }
* { box-sizing: border-box; }
.button {
  position: fixed; z-index: 2147483647; display: inline-flex; align-items: center; gap: 8px;
  height: 36px; padding: 0 14px; border: 1px solid rgba(245,174,71,.72); border-radius: 999px;
  color: #fff8e9; background: linear-gradient(180deg, #49351c, #241d17);
  box-shadow: 0 8px 24px rgba(0,0,0,.36), 0 0 0 1px rgba(8,16,31,.45), inset 0 1px rgba(255,255,255,.16);
  font: 600 12px/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  white-space: nowrap; cursor: pointer; opacity: 0; transform: translateY(3px); pointer-events: none;
  transition: opacity .14s ease, transform .14s ease, background .14s ease, border-color .14s ease;
}
.button.show { opacity: 1; transform: none; pointer-events: auto; }
.button:hover, .button:focus-visible { background: linear-gradient(180deg, #60451f, #302319); border-color: #ffd083; outline: none; }
.button:focus-visible { box-shadow: 0 0 0 3px rgba(245,174,71,.55), 0 8px 24px rgba(0,0,0,.36); }
.button:disabled { cursor: progress; opacity: .96; }
.button svg { flex: none; }
@media (prefers-reduced-motion: reduce) { .button { transition: none; } }
`;

const HIDE_DELAY = 180;

export class FileDownloadButton {
  private host: HTMLDivElement | null = null;
  private button: HTMLButtonElement | null = null;
  private targetElement: Element | null = null;
  private targetUrl: string | null = null;
  private targetFilename = '';
  private pageAction: ReturnType<typeof pageDownloadAction> = null;
  private showingPageAction = false;
  private hideTimer: number | undefined;
  private busy = false;
  private lastLocation = '';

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
    window.addEventListener('popstate', this.onRouteChange);
    window.addEventListener('turbo:load', this.onRouteChange);
    window.addEventListener('pjax:end', this.onRouteChange);
    new MutationObserver(this.onMutations).observe(document.documentElement, { childList: true, subtree: true });
    this.updatePageAction();
  }

  private onPointerOver = (event: PointerEvent): void => {
    if (this.host?.contains(event.target as Node)) return;
    const target = this.targetFrom(event.target);
    if (target) this.show(target);
    else this.scheduleHide();
  };

  private onPointerOut = (event: PointerEvent): void => {
    if (this.host?.contains(event.relatedTarget as Node | null)) return;
    if (event.relatedTarget instanceof Element) {
      const next = this.targetFrom(event.relatedTarget);
      if (next) { this.show(next); return; }
    }
    this.scheduleHide();
  };

  private onFocusIn = (event: FocusEvent): void => {
    const target = this.targetFrom(event.target);
    if (target) this.show(target);
  };

  private onFocusOut = (event: FocusEvent): void => {
    if (this.host?.contains(event.relatedTarget as Node | null)) return;
    this.scheduleHide();
  };

  private targetFrom(target: EventTarget | null): { element: Element; url: string; filename: string; label: string } | null {
    if (!(target instanceof Element) || this.host?.contains(target)) return null;
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    const label = `${anchor?.textContent ?? ''} ${anchor?.getAttribute('aria-label') ?? ''} ${anchor?.getAttribute('title') ?? ''}`;
    if (anchor && !anchor.closest('video, audio') && isDownloadAnchor(anchor.href, anchor.hasAttribute('download'), label)) {
      const url = githubRawUrl(anchor.href) ?? anchor.href;
      return { element: anchor, url, filename: anchor.download || filenameFromUrl(url), label: 'Download with xr11' };
    }
    const image = target.closest<HTMLImageElement>('img');
    if (!image || image.closest('video, audio') || image.naturalWidth < 128 || image.naturalHeight < 128) return null;
    const url = image.currentSrc || image.src;
    // The element itself proves this is an image. Many CDNs use extensionless or
    // signed URLs, so don't require the URL path to end in .jpg/.png.
    if (!isHandoffUrl(url)) return null;
    return { element: image, url, filename: filenameFromUrl(url) || 'image', label: 'Download image with xr11' };
  }

  private show(target: { element: Element; url: string; filename: string; label: string }): void {
    if (!this.button || !this.host) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = undefined;
    this.targetElement = target.element;
    this.targetUrl = target.url;
    this.targetFilename = target.filename;
    this.showingPageAction = false;
    this.host?.setAttribute('data-xr11-visible', 'true');
    this.host?.setAttribute('data-xr11-target', target.element instanceof HTMLImageElement ? 'image' : 'link');
    this.button.disabled = this.busy;
    this.button.querySelector('span')!.textContent = this.busy ? 'Adding…' : target.label;
    this.button.setAttribute('aria-label', this.busy ? 'Adding to xr11' : target.label);
    this.button.title = this.targetFilename || 'Download with xr11';
    this.button.style.right = '';
    this.position();
    this.button.classList.add('show');
  }

  private position(): void {
    if (this.showingPageAction) {
      if (!this.button) return;
      this.button.style.left = 'auto';
      this.button.style.right = '18px';
      this.button.style.top = '72px';
      return;
    }
    if (!this.targetElement?.isConnected || !this.host || !this.button) return;
    const rect = this.targetElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom < 0 || rect.top > window.innerHeight) { this.scheduleHide(); return; }
    const width = Math.min(184, window.innerWidth - 16);
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
    const below = rect.bottom + 8;
    const top = below <= window.innerHeight - 42 ? below : Math.max(8, rect.top - 42);
    this.button.style.left = `${left}px`;
    this.button.style.top = `${top}px`;
  }

  private onViewportChange = (): void => { if (this.targetElement) this.position(); };

  private cancelHide = (): void => {
    clearTimeout(this.hideTimer);
    this.hideTimer = undefined;
  };

  private scheduleHide = (): void => {
    if (this.hideTimer) return;
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = undefined;
      this.targetElement = null;
      if (this.pageAction) this.showPageAction();
      else {
        this.targetUrl = null;
        this.host?.setAttribute('data-xr11-visible', 'false');
        this.button?.classList.remove('show');
      }
    }, HIDE_DELAY);
  };

  private onRouteChange = (): void => { this.updatePageAction(); };

  private onMutations = (): void => {
    if (location.href !== this.lastLocation) this.updatePageAction();
  };

  private updatePageAction(): void {
    this.lastLocation = location.href;
    const action = pageDownloadAction(location.href);
    if (!action) {
      if (this.pageAction) {
        this.pageAction = null;
        this.showingPageAction = false;
        this.targetUrl = null;
        this.host?.setAttribute('data-xr11-visible', 'false');
        this.button?.classList.remove('show');
      }
      return;
    }
    this.pageAction = action;
    this.targetElement = null;
    this.host?.setAttribute('data-xr11-visible', 'true');
    this.host?.setAttribute('data-xr11-target', 'page');
    this.showPageAction();
  }

  private showPageAction(): void {
    if (!this.pageAction) return;
    this.showingPageAction = true;
    this.targetUrl = this.pageAction.url;
    this.targetFilename = this.pageAction.filename;
    const label = this.pageAction.label;
    if (!this.button) return;
    this.button.disabled = this.busy;
    this.button.querySelector('span')!.textContent = this.busy ? 'Adding…' : `${label} with xr11`;
    this.button.setAttribute('aria-label', this.busy ? 'Adding to xr11' : `${label} with xr11`);
    this.button.title = this.targetFilename || label;
    this.button.classList.add('show');
    this.position();
  }

  private onClick = async (event: MouseEvent): Promise<void> => {
    event.preventDefault();
    event.stopPropagation();
    const url = this.targetUrl;
    if (!url || this.busy) return;
    this.busy = true;
    if (this.button) {
      this.button.disabled = true;
      this.button.querySelector('span')!.textContent = 'Adding…';
    }
    try {
      const result = await api.runtime.sendMessage({ kind: 'downloadLink', url, filename: this.targetFilename });
      if (!result?.ok) throw new Error(result?.error || 'xr11 did not accept this file');
      if (this.button) this.button.querySelector('span')!.textContent = 'Added to xr11';
    } catch (error) {
      if (this.button) this.button.querySelector('span')!.textContent = error instanceof Error ? 'xr11 unavailable' : 'Could not add';
    } finally {
      this.busy = false;
      if (this.button) this.button.disabled = false;
      if (this.pageAction) this.showPageAction();
      else window.setTimeout(() => this.scheduleHide(), 1000);
    }
  };
}
