/**
 * Floating "Download" pill shown over videos on hover (Shadow DOM isolated).
 * Clicking it lists qualities: app-resolved formats (probeVideo) on known
 * video sites, sniffed streams elsewhere.
 */
import { sendInternal } from '../shared/api';
import { icons, xr11Mark } from '../shared/icons';
import { type ElementSource, elementSources, linkedinCommentaryPath, linkedinPostPath, postUrl } from '../shared/media';
import { siteMatches } from '../shared/rules';
import type { ActionResult, VideoOption, VideoOptionsResult } from '../shared/messages';
import { VIDEO_BUTTON_CSS } from './styles';

const MIN_W = 200;
const MIN_H = 120;
const HIDE_DELAY = 900;
const IS_YOUTUBE = /(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname);

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** The element whose box the pill attaches to (YouTube: the player, not the raw <video>). */
function targetOf(v: HTMLVideoElement): Element | null {
  if (IS_YOUTUBE) {
    // Only the main/Shorts players — not the muted hover previews on feeds.
    return v.closest('#movie_player, #shorts-player, ytd-reel-video-renderer .html5-video-player') ?? null;
  }
  return v;
}

function eligible(v: HTMLVideoElement, r: DOMRect): boolean {
  if (r.width < MIN_W || r.height < MIN_H) return false;
  // Small muted autoplay loops without controls are decorative/ads.
  if (v.muted && v.autoplay && v.loop && !v.controls && (r.width < 400 || r.height < 225)) return false;
  return true;
}

/** `closest()` that also climbs out of (open) shadow roots. */
function composedClosest(el: Element, selector: string): Element | null {
  for (let n: Element | null = el; n; ) {
    const hit = n.closest(selector);
    if (hit) return hit;
    const root = n.getRootNode();
    n = root instanceof ShadowRoot ? root.host : null;
  }
  return null;
}

/**
 * On a feed, profile or listing (X, Instagram, Facebook, Reddit, TikTok…) the post the video
 * belongs to: the first single-post link of its <article>, so the app reads that post and not the
 * page. Undefined when the page itself is the post, or the video isn't inside a post.
 */
function postUrlOf(v: HTMLVideoElement, pageUrl: string): string | undefined {
  if (postUrl(pageUrl, pageUrl)) return undefined;
  // A grid tile that links to its post (Instagram Explore, profile grids).
  const tile = postUrl((composedClosest(v, 'a[href]') as HTMLAnchorElement | null)?.href, pageUrl);
  if (tile) return tile;
  // LinkedIn: feed posts carry their id in attributes (data-urn, data-id, composite ids), not
  // a link to themselves. The nearest container with one is the post (for a reshare: the
  // original); stop before a container that holds another video (that's the feed around it).
  if (/(^|\.)linkedin\.com$/.test(location.hostname)) {
    for (let n: Element | null = v, i = 0; n && i < 30; i++) {
      if (n !== v && n.querySelectorAll('video').length > 1) break;
      const path = linkedinPostPath([...n.attributes].map((a) => a.value));
      if (path) return postUrl(path, pageUrl);
      const root = n.getRootNode();
      n = n.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    const path = linkedinCardPost(v);
    if (path) return postUrl(path, pageUrl);
  }
  const post = composedClosest(v, 'article, [role="article"], shreddit-post');
  if (!post) return undefined;
  const links = [post.getAttribute('permalink'), ...[...post.querySelectorAll<HTMLAnchorElement>('a[href]')].map((a) => a.href)];
  for (const href of links) {
    const u = postUrl(href, pageUrl);
    if (u) return u;
  }
  return undefined;
}

/**
 * LinkedIn's newer UI: no link or id around the video; the post's text block next to it (not
 * above it) carries the id in its `componentkey`. Only within the post's card (`role=listitem`):
 * the list around it holds the neighbouring posts. Several ids in the card (a repost with its
 * own text): the one closest to the video. Without a card, the nearest container with exactly
 * one id, and not past one that holds another video.
 */
function linkedinCardPost(v: HTMLVideoElement): string | undefined {
  const keyed = (scope: Element) =>
    [...scope.querySelectorAll('[componentkey*="Urn("]')]
      .map((el) => ({ el, path: linkedinCommentaryPath(el.getAttribute('componentkey')) }))
      .filter((k): k is { el: Element; path: string } => !!k.path);
  const card = composedClosest(v, '[role="listitem"]');
  if (card) {
    const keys = keyed(card);
    if (keys.length < 2) return keys[0]?.path;
    const up: Element[] = [];
    for (let n: Element | null = v; n && n !== card.parentElement; n = n.parentElement) up.push(n);
    const depth = (el: Element) => {
      for (let n: Element | null = el; n; n = n.parentElement) {
        const i = up.indexOf(n);
        if (i >= 0) return i;
      }
      return up.length;
    };
    return keys.reduce((best, k) => (depth(k.el) < depth(best.el) ? k : best)).path;
  }
  for (let n = v.parentElement, i = 0; n && i < 30; n = n.parentElement, i++) {
    if (n.querySelectorAll('video').length > 1) return undefined;
    const keys = keyed(n);
    if (keys.length) return keys.length === 1 ? keys[0]?.path : undefined;
  }
  return undefined;
}

function inside(r: DOMRect, x: number, y: number, pad = 0): boolean {
  return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
}

export class VideoButton {
  private host: HTMLDivElement | null = null;
  private wrap!: HTMLDivElement;
  private pill!: HTMLButtonElement;
  private menu!: HTMLDivElement;
  private videos = new Set<HTMLVideoElement>();
  /** Videos currently intersecting the viewport (only these are hit-tested). */
  private visible = new Set<HTMLVideoElement>();
  private io: IntersectionObserver | null = null;
  private current: HTMLVideoElement | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private rafPending = false;
  private lastX = -1;
  private lastY = -1;
  private overUi = false;
  private menuOpen = false;
  private enabled = false;
  private videoSites: string[] = [];
  /** User-dragged offset from the default corner, remembered across videos. */
  private dragOff: { dx: number; dy: number } | null = null;
  private dragStart: { x: number; y: number; dx: number; dy: number } | null = null;
  private dragging = false;
  private justDragged = false;
  private prefetchTimer: ReturnType<typeof setTimeout> | undefined;
  private restPrefetch: Promise<void> | undefined;
  private observer: MutationObserver | null = null;
  private cache = new Map<string, { at: number; res: Promise<VideoOptionsResult | undefined> }>();
  private blockedVideos = new WeakMap<HTMLVideoElement, string>();
  private scanQueued = false;
  /** The video under the last right-click (for the context menu's "Download with xr11"). */
  private contextVideo: { v: HTMLVideoElement; at: number } | null = null;

  setVideoSites(sites: string[]): void {
    this.videoSites = sites;
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) this.start();
    else this.stop();
  }

  private start(): void {
    // Where the pill was dragged last time (shared across videos and pages).
    try {
      void chrome?.storage?.local.get('videoButtonOffset').then((r: unknown) => {
        const o = (r as { videoButtonOffset?: unknown })?.videoButtonOffset as { dx?: unknown; dy?: unknown } | null | undefined;
        if (o && typeof o.dx === 'number' && typeof o.dy === 'number' && Number.isFinite(o.dx) && Number.isFinite(o.dy)) {
          this.dragOff = { dx: Math.max(-2000, Math.min(2000, o.dx)), dy: Math.max(-2000, Math.min(2000, o.dy)) };
          if (this.current) this.position();
        }
      }).catch(() => undefined);
    } catch {
      /* private mode */
    }
    this.io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const v = e.target as HTMLVideoElement;
        if (e.isIntersecting) this.visible.add(v);
        else this.visible.delete(v);
      }
    });
    this.scan(document);
    this.observer = new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (n.nodeType === 1 && ((n as Element).tagName === 'VIDEO' || (n as Element).firstElementChild)) {
            this.queueScan();
            return;
          }
        }
      }
    });
    this.observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('pointermove', this.onMove, { capture: true, passive: true });
    window.addEventListener('scroll', this.onScroll, { capture: true, passive: true });
    window.addEventListener('resize', this.onScroll, { passive: true });
    document.addEventListener('fullscreenchange', this.onFullscreen);
    document.addEventListener('pointerdown', this.onDocDown, true);
    document.addEventListener('keydown', this.onKey, true);
    document.addEventListener('contextmenu', this.onContextMenu, true);
    // SPA navigation (YouTube fires yt-navigate-finish; others: history/navigation API).
    document.addEventListener('yt-navigate-finish', this.onNavigate);
    window.addEventListener('popstate', this.onNavigate);
    const nav = (window as unknown as { navigation?: EventTarget }).navigation;
    nav?.addEventListener('navigatesuccess', this.onNavigate);
  }

  private stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.io?.disconnect();
    this.io = null;
    this.visible.clear();
    window.removeEventListener('pointermove', this.onMove, true);
    window.removeEventListener('scroll', this.onScroll, true);
    window.removeEventListener('resize', this.onScroll);
    document.removeEventListener('fullscreenchange', this.onFullscreen);
    document.removeEventListener('pointerdown', this.onDocDown, true);
    document.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('contextmenu', this.onContextMenu, true);
    document.removeEventListener('yt-navigate-finish', this.onNavigate);
    window.removeEventListener('popstate', this.onNavigate);
    this.hide(true);
    this.host?.remove();
    this.host = null;
    this.videos.clear();
  }

  private queueScan(): void {
    if (this.scanQueued) return;
    this.scanQueued = true;
    requestAnimationFrame(() => {
      this.scanQueued = false;
      this.scan(document);
    });
  }

  private scan(root: ParentNode): void {
    root.querySelectorAll('video').forEach((v) => {
      if (this.videos.has(v)) return;
      this.videos.add(v);
      this.io?.observe(v);
    });
    for (const v of this.videos) {
      if (v.isConnected) continue;
      this.videos.delete(v);
      this.visible.delete(v);
      this.io?.unobserve(v);
    }
  }

  // ---- DOM -----------------------------------------------------------------

  private ensureHost(): void {
    if (this.host) return;
    const host = document.createElement('div');
    host.setAttribute('data-prism-video-button', '');
    const st = host.style;
    st.setProperty('all', 'initial', 'important');
    st.setProperty('position', 'fixed', 'important');
    st.setProperty('top', '0', 'important');
    st.setProperty('left', '0', 'important');
    st.setProperty('width', '0', 'important');
    st.setProperty('height', '0', 'important');
    st.setProperty('z-index', '2147483647', 'important');
    st.setProperty('pointer-events', 'none', 'important');
    const root = host.attachShadow({ mode: 'open' });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(VIDEO_BUTTON_CSS);
      root.adoptedStyleSheets = [sheet];
    } catch {
      const style = document.createElement('style');
      style.textContent = VIDEO_BUTTON_CSS;
      root.append(style);
    }
    this.wrap = document.createElement('div');
    this.wrap.className = 'wrap';
    this.wrap.innerHTML = `
      <button class="pill glass" type="button" aria-haspopup="menu" aria-expanded="false" aria-live="polite" aria-label="Download this video with xr11" title="Download this video with xr11 · drag to move, double-click resets">
        ${xr11Mark(18)}<span class="label">Download</span><span class="chev">${icons.chevronDown(14)}</span>
      </button>
      <div class="menu glass" role="menu"></div>`;
    root.append(this.wrap);
    this.pill = this.wrap.querySelector('.pill')!;
    this.menu = this.wrap.querySelector('.menu')!;
    // Only the user's own clicks (isTrusted): the shadow root is open, and a page script must not
    // open the menu or start a download with the page's cookies through synthetic events.
    this.pill.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.isTrusted || this.pill.disabled) return;
      // A drag ends with a click: swallow it instead of opening the menu.
      if (this.justDragged) {
        this.justDragged = false;
        return;
      }
      void this.toggleMenu();
    });
    this.pill.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted || e.button !== 0 || this.pill.disabled) return;
      this.dragStart = { x: e.clientX, y: e.clientY, dx: this.dragOff?.dx ?? 0, dy: this.dragOff?.dy ?? 0 };
      this.pill.setPointerCapture?.(e.pointerId);
    });
    this.pill.addEventListener('pointermove', (e) => {
      if (!e.isTrusted || !this.dragStart) return;
      const moved = Math.hypot(e.clientX - this.dragStart.x, e.clientY - this.dragStart.y);
      if (!this.dragging && moved < 6) return;
      if (!this.dragging) {
        this.dragging = true;
        this.wrap.classList.add('dragging');
        if (this.menuOpen) this.closeMenu();
      }
      this.dragOff = { dx: this.dragStart.dx + e.clientX - this.dragStart.x, dy: this.dragStart.dy + e.clientY - this.dragStart.y };
      this.position();
    });
    const endDrag = (e: PointerEvent) => {
      if (!e.isTrusted || !this.dragStart) return;
      const wasDragging = this.dragging;
      this.dragStart = null;
      this.dragging = false;
      this.wrap.classList.remove('dragging');
      if (wasDragging) {
        this.justDragged = true;
        // Remember where the pill was left, on every video from now on.
        try {
          void chrome?.storage?.local.set({ videoButtonOffset: this.dragOff ?? { dx: 0, dy: 0 } });
        } catch {
          /* private mode: offset lasts for this page */
        }
      }
    };
    this.pill.addEventListener('pointerup', endDrag);
    this.pill.addEventListener('pointercancel', endDrag);
    this.pill.addEventListener('dblclick', (e) => {
      if (!e.isTrusted) return;
      this.dragOff = null;
      try {
        void chrome?.storage?.local.remove('videoButtonOffset');
      } catch {
        /* ignore */
      }
      this.position();
    });
    this.pill.addEventListener('pointerenter', (e) => {
      if (e.isTrusted) this.prefetch();
    });
    for (const el of [this.pill, this.menu]) {
      el.addEventListener('pointerenter', () => {
        this.overUi = true;
        clearTimeout(this.hideTimer);
      });
      el.addEventListener('pointerleave', () => {
        this.overUi = false;
        this.scheduleHide();
      });
    }
    this.host = host;
    this.attachHost();
  }

  private attachHost(): void {
    if (!this.host) return;
    const fs = document.fullscreenElement;
    const parent = fs && fs.tagName !== 'VIDEO' ? fs : document.documentElement;
    if (this.host.parentNode !== parent) parent.appendChild(this.host);
  }

  // ---- show / hide / position -------------------------------------------------

  private onMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      this.hitTest();
    });
  };

  private onScroll = (): void => {
    if (this.current) requestAnimationFrame(() => this.position());
  };

  private hitTest(): void {
    if (this.menuOpen || this.overUi) return;
    const x = this.lastX;
    const y = this.lastY;
    let found: HTMLVideoElement | null = null;
    // Prefer the current video while the pointer is still on it.
    const ordered = this.current ? [this.current, ...this.visible] : this.visible;
    for (const v of ordered) {
      if (!v.isConnected) continue;
      if (this.isBlocked(v)) continue;
      const t = targetOf(v);
      if (!t) continue;
      const r = t.getBoundingClientRect();
      if (!inside(r, x, y)) continue;
      if (!eligible(v, v.getBoundingClientRect())) continue;
      found = v;
      break;
    }
    if (found) {
      clearTimeout(this.hideTimer);
      this.hideTimer = undefined;
      if (found !== this.current) this.show(found);
    } else if (this.current) {
      this.scheduleHide();
    }
  }

  private show(v: HTMLVideoElement): void {
    if (this.isBlocked(v)) return;
    const fs = document.fullscreenElement;
    if (fs && fs.tagName === 'VIDEO') return; // can't overlay a fullscreen <video>
    this.ensureHost();
    this.attachHost();
    this.current = v;
    // The next video may not have a usable target. Do not carry the previous video's
    // Download button across while its own formats are still being checked.
    this.wrap.classList.remove('show');
    // Start reading the qualities while the pointer rests on the video, so the menu is ready
    // (or nearly) when it opens. A short wait skips videos merely crossed on the way; one at a
    // time, as scrolling a feed under a resting pointer would start one per video.
    clearTimeout(this.prefetchTimer);
    this.prefetchTimer = setTimeout(() => {
      if (this.current !== v) return;
      const start = () => {
        if (this.current !== v) return;
        const contextKey = this.context(v).key;
        const done = () => {
          this.restPrefetch = undefined;
        };
        this.restPrefetch = this.options().then((res) => {
          const best = this.bestTarget(this.context(v));
          const blocked = !!res && (res.drmProtected || res.protectionUnverified || (!res.options.length && !best));
          if (blocked && this.current === v && this.context(v).key === contextKey) {
            this.blockedVideos.set(v, contextKey);
            this.hide(true);
          } else if (res && (res.options.length > 0 || best) && this.current === v && this.context(v).key === contextKey) {
            this.pill.disabled = false;
            this.pill.removeAttribute('aria-busy');
            this.pill.title = 'Download this video with xr11 · drag to move, double-click resets';
            this.pill.setAttribute('aria-label', 'Download this video with xr11');
            this.pill.querySelector('.label')!.textContent = 'Download';
            this.wrap.classList.add('show');
          } else if (this.current === v && this.context(v).key === contextKey) {
            // Keep the button hidden while an unknown result is pending or the app is offline.
            // A disabled "Checking…" pill on a listing page looks like an available action.
            this.hide(true);
          }
        }).then(done, done);
      };
      if (this.restPrefetch) void this.restPrefetch.then(start);
      else start();
    }, 400);
    this.resetPill();
    this.pill.disabled = true;
    this.pill.setAttribute('aria-busy', 'true');
    this.pill.setAttribute('aria-label', 'Checking whether this video can be downloaded');
    this.pill.title = 'Checking whether this video can be downloaded';
    this.pill.querySelector('.label')!.textContent = 'Checking…';
    this.position();
  }

  private scheduleHide(): void {
    if (this.hideTimer || this.menuOpen) return;
    this.hideTimer = setTimeout(() => {
      this.hideTimer = undefined;
      if (!this.overUi && !this.menuOpen) this.hide();
    }, HIDE_DELAY);
  }

  private hide(force = false): void {
    if (!this.host) return;
    clearTimeout(this.prefetchTimer);
    if (!force && (this.menuOpen || this.overUi)) return;
    this.closeMenu();
    this.wrap.classList.remove('show');
    this.current = null;
  }

  private position(): void {
    const v = this.current;
    if (!v || !this.host) return;
    const t = targetOf(v);
    if (!v.isConnected || !t) return this.hide(true);
    const r = t.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || innerWidth;
    const vh = document.documentElement.clientHeight || innerHeight;
    if (r.bottom < 40 || r.top > vh - 40 || r.right < 60 || r.left > vw - 60) {
      if (!this.menuOpen) this.wrap.classList.remove('show');
      return;
    }
    const pw = this.pill.offsetWidth || 118;
    const ph = this.pill.offsetHeight || 32;
    const inFs = !!document.fullscreenElement;
    const ax = Math.max(8, Math.min(r.right, vw) - pw - 10);
    // Above the player's top-right edge when there is room, else just inside it.
    const ay = !inFs && r.top >= ph + 14 ? r.top - ph - 6 : Math.max(r.top, 0) + 10;
    // …plus where the user dragged it (kept on screen).
    const x = Math.max(4, Math.min(ax + (this.dragOff?.dx ?? 0), vw - pw - 4));
    const y = Math.max(4, Math.min(ay + (this.dragOff?.dy ?? 0), vh - ph - 4));
    this.wrap.style.setProperty('--x', `${x}px`);
    this.wrap.style.setProperty('--y', `${y}px`);
    // Open the menu upwards when there's no room below.
    const below = Math.max(0, vh - (y + ph + 44) - 8);
    const above = Math.max(0, y - 44 - 8);
    const openUp = below < Math.min(360, above);
    const available = openUp ? above : below;
    this.menu.classList.toggle('up', openUp);
    this.menu.classList.toggle('align-left', x + pw - Math.min(352, vw - 20) < 8);
    this.menu.style.setProperty('--menu-max-height', `${Math.max(80, Math.min(440, available))}px`);
    if (this.menuOpen || this.wrap.classList.contains('show')) this.wrap.classList.add('show');
  }

  private onFullscreen = (): void => {
    this.attachHost();
    const fs = document.fullscreenElement;
    if (fs && fs.tagName === 'VIDEO') this.hide(true);
    else if (this.current) this.position();
  };

  private onNavigate = (): void => {
    this.cache.clear();
    this.hide(true);
    this.queueScan();
  };

  // Remember the right-clicked video: the element itself, or (players put overlays and
  // controls on top) the visible video under the pointer.
  private onContextMenu = (e: MouseEvent): void => {
    const own = e.composedPath().find((n): n is HTMLVideoElement => n instanceof HTMLVideoElement);
    const under = [...this.visible].find((v) => v.isConnected && targetOf(v) && inside(targetOf(v)!.getBoundingClientRect(), e.clientX, e.clientY));
    const v = own ?? under;
    this.contextVideo = v ? { v, at: Date.now() } : null;
  };

  /** Opens the xr11 menu over the right-clicked video; false when there is none (any more). */
  openForContextMenu(): boolean {
    const c = this.contextVideo;
    this.contextVideo = null;
    if (!this.enabled || !c || Date.now() - c.at > 60_000 || !c.v.isConnected || !targetOf(c.v) || this.isBlocked(c.v)) return false;
    const fs = document.fullscreenElement;
    if (fs && fs.tagName === 'VIDEO') return false;
    this.hide(true);
    this.show(c.v);
    void this.toggleMenu();
    return true;
  }

  private onDocDown = (e: Event): void => {
    if (!this.menuOpen || !this.host) return;
    if (e.composedPath().includes(this.host)) return;
    this.closeMenu();
    this.scheduleHide();
  };

  private onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.menuOpen) {
      this.closeMenu();
      this.pill.focus();
    }
  };

  // ---- menu ----------------------------------------------------------------------

  private context(v = this.current): { pageUrl: string; title: string; sources: ElementSource[]; postUrl?: string; key: string } {
    const src = v?.currentSrc || v?.src || '';
    const title = (IS_YOUTUBE ? document.title.replace(/ - YouTube$/, '') : document.title) || location.hostname;
    const pageUrl = location.href;
    // What this very <video> plays, so the menu can put it before the tab's other streams.
    const sources = v
      ? elementSources(
          {
            currentSrc: v.currentSrc,
            src: v.getAttribute('src') ?? '',
            sources: [...v.querySelectorAll('source')].map((s) => ({ url: s.getAttribute('src') ?? '', type: s.type })),
            dataSources: v.getAttribute('data-sources'),
          },
          document.baseURI,
        )
      : [];
    const post = v ? postUrlOf(v, pageUrl) : undefined;
    return { pageUrl, title, sources, ...(post ? { postUrl: post } : {}), key: JSON.stringify([pageUrl, post ?? '', src, sources.map((s) => s.url)]) };
  }

  private isBlocked(v: HTMLVideoElement): boolean {
    return this.blockedVideos.get(v) === this.context(v).key;
  }

  private options(): Promise<VideoOptionsResult | undefined> {
    const c = this.context();
    const hit = this.cache.get(c.key);
    if (hit && Date.now() - hit.at < 600_000) return hit.res;
    const res = sendInternal<VideoOptionsResult>({ kind: 'videoOptions', pageUrl: c.pageUrl, title: c.title, sources: c.sources, ...(c.postUrl ? { postUrl: c.postUrl } : {}) });
    this.cache.set(c.key, { at: Date.now(), res });
    // Don't cache failures/empties for long.
    void res.then((r) => {
      if (!r || !r.options.length) this.cache.delete(c.key);
    });
    return res;
  }

  private prefetch(): void {
    void this.options();
  }

  private closeMenu(): void {
    if (!this.host) return;
    this.menuOpen = false;
    this.menu.classList.remove('open');
    this.pill.setAttribute('aria-expanded', 'false');
    if (this.current && this.isBlocked(this.current)) this.wrap.classList.remove('show');
  }

  private async toggleMenu(): Promise<void> {
    if (this.menuOpen) {
      this.closeMenu();
      return;
    }
    this.menuOpen = true;
    this.pill.setAttribute('aria-expanded', 'true');
    this.menu.classList.add('open');
    this.position();
    const ctx = this.context();
    this.menu.innerHTML = `<div class="loading"><span class="spin"></span>Finding qualities…</div>`;
    // On a single video page the app can offer "Best quality", but wait for the scan first so
    // a DRM-protected item never briefly exposes a download action.
    const best = this.bestTarget(ctx);
    const res = await this.options();
    if (!this.menuOpen) return;
    const blocked = !!res && (res.drmProtected || res.protectionUnverified || (!res.options.length && !best));
    if (blocked && this.current && this.context(this.current).key === ctx.key) {
      this.blockedVideos.set(this.current, ctx.key);
    }
    this.renderMenu(ctx.title, res, best);
    // Results can change the menu's height. Re-evaluate orientation and available space now
    // that the scroll container has its real content, not just the loading row.
    this.position();
  }

  private renderMenu(title: string, res: VideoOptionsResult | undefined, best?: string): void {
    const head = `<div class="head">${xr11Mark(18)}<span class="t">${esc(res?.title || title)}</span><span class="src">${res?.source === 'probe' ? 'xr11' : 'Detected'}</span></div>`;
    if (!res) {
      this.menu.innerHTML = `${head}<div class="note warning" role="status">xr11 is reconnecting. Try again in a moment.</div>`;
      return;
    }
    const own = res.options.some((o) => o.group === 'element');
    const groups: Array<[VideoOption['group'], string]> = [
      ['element', 'This video'],
      ['video', 'Video'],
      ['audio', 'Audio only'],
      ['stream', own ? 'Other streams on this page' : 'Streams on this page'],
    ];
    let html = head;
    if (res.notice) {
      const warning = res.drmProtected || res.protectionUnverified;
      html += `<div class="note${warning ? ' warning' : ''}" role="status">${esc(res.notice)}</div>`;
    }
    if (!res.drmProtected && !res.protectionUnverified && best) {
      html += `<button class="item" role="menuitem" data-id="__best"><span class="ic">${icons.film(18)}</span><span class="tx"><span class="l">Best quality</span><span class="d">Download now, without waiting for the list</span></span><span class="go">${icons.download(16)}</span></button>`;
    }
    // One-click MP3: the probe already resolved the audio format, so this starts it
    // at once (silently with the confirmation off, pre-picked in the picker otherwise).
    const mp3 = res.options.find((o) => o.group === 'audio' && o.formatId);
    if (!res.drmProtected && !res.protectionUnverified && mp3?.formatId) {
      html += `<button class="item" role="menuitem" data-id="__mp3"><span class="ic">${icons.audio(18)}</span><span class="tx"><span class="l">MP3 · download now</span><span class="d">Audio only, straight away</span></span><span class="go">${icons.download(16)}</span></button>`;
    }
    if (res.protectionUnverified) {
      html += `<div class="empty">This stream could not be checked, so no download button is available.</div>`;
    } else if (!res.drmProtected && !res.options.length) {
      html += `<div class="empty">No downloadable stream found yet — start playback and try again.</div>`;
    }
    for (const [g, label] of groups) {
      const items = res.options.filter((o) => o.group === g);
      if (!items.length) continue;
      if (res.source === 'probe' || g === 'stream' || g === 'element') html += `<div class="group">${label}</div>`;
      for (const o of items) {
        const ic = g === 'audio' ? icons.audio(18) : g === 'stream' ? icons.stream(18) : icons.film(18);
        html += `<button class="item" role="menuitem" data-id="${esc(o.id)}"><span class="ic">${ic}</span><span class="tx"><span class="l">${esc(o.label)}</span>${o.detail ? `<span class="d">${esc(o.detail)}</span>` : ''}</span><span class="go">${icons.download(16)}</span></button>`;
      }
    }
    this.menu.innerHTML = html;
    this.menu.querySelectorAll<HTMLButtonElement>('.item').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!e.isTrusted) return;
        if (btn.dataset.id === '__best' && best) {
          void this.choose({ id: 'fmt:best', label: 'Best quality', group: 'video', formatId: 'best' }, res.title || title, best);
          return;
        }
        if (btn.dataset.id === '__mp3' && mp3?.formatId) {
          void this.choose({ id: '__mp3', label: 'MP3', group: 'audio', formatId: mp3.formatId }, res.title || title, res.pageUrl);
          return;
        }
        const opt = res.options.find((o) => o.id === btn.dataset.id);
        if (opt) void this.choose(opt, res.title || title, opt.formatId ? res.pageUrl : undefined);
      });
    });
  }

  /** Where the single-video "Best quality" action can resolve. */
  private bestTarget(c: { pageUrl: string; postUrl?: string }): string | undefined {
    const page = c.postUrl ?? (postUrl(c.pageUrl, c.pageUrl) ? c.pageUrl : undefined);
    return page && this.videoSites.some((s) => siteMatches(page, s)) ? page : undefined;
  }

  /** `pageUrl`: the page the app read this format from (the post on a feed), else this page. */
  private async choose(option: VideoOption, title: string, pageUrl?: string): Promise<void> {
    const ctx = this.context();
    this.closeMenu();
    const label = this.pill.querySelector('.label')!;
    this.pill.disabled = true;
    this.pill.setAttribute('aria-busy', 'true');
    this.pill.setAttribute('aria-label', 'Sending download to xr11');
    label.textContent = 'Sending…';
    try {
      const r = await sendInternal<ActionResult>({ kind: 'videoDownload', pageUrl: pageUrl ?? ctx.pageUrl, title, option });
      if (r?.ok) {
        this.pill.setAttribute('aria-label', 'Download sent to xr11');
        this.pill.classList.add('done');
        label.textContent = 'Sent to xr11';
        this.pill.querySelector('.chev')!.innerHTML = icons.check(14);
      } else {
        this.pill.setAttribute('aria-label', r?.error ? 'xr11 unavailable' : 'Download failed');
        this.pill.classList.add('err');
        label.textContent = r?.error ? 'xr11 unavailable' : 'Failed';
        this.pill.title = r?.error ?? 'Could not reach xr11';
      }
    } catch (error) {
      this.pill.setAttribute('aria-label', 'Download failed');
      this.pill.classList.add('err');
      label.textContent = 'Failed';
      this.pill.title = error instanceof Error ? error.message : 'Could not reach xr11';
    } finally {
      this.pill.disabled = false;
      this.pill.removeAttribute('aria-busy');
      setTimeout(() => this.resetPill(), 2200);
    }
  }

  private resetPill(): void {
    if (!this.host) return;
    this.pill.classList.remove('done', 'err');
    this.pill.removeAttribute('aria-busy');
    this.pill.setAttribute('aria-label', 'Download this video with xr11');
    this.pill.title = 'Download this video with xr11';
    this.pill.querySelector('.label')!.textContent = 'Download';
    this.pill.querySelector('.chev')!.innerHTML = icons.chevronDown(14);
  }
}
