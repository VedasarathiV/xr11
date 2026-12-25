# xr11 product research: download speed and source coverage

Research date: 2026-12-24

## Product job

xr11 should be the desktop place where a user sends a file link from a browser or another app,
then gets a reliable, resumable download with clear progress and a predictable destination. Speed
helps when the origin server permits parallel range requests and the network is the bottleneck;
it cannot exceed the user's line rate or bypass a server that serves one stream at a fixed rate.

## What exists in this checkout

- A Rust engine with segmented HTTP/FTP downloads, work stealing, retry/resume, per-host limits,
  torrent and video paths, and an adjustable 8-connection default (configurable up to 64).
- A browser extension/native-messaging path for supported browser downloads, links, and video.
- A clipboard watcher for recognized file extensions and magnet links, plus manual URL entry.
- A benchmark suite in [benchmarks.md](benchmarks.md): its controlled throttled test is about
  15× faster than one curl connection, the local unthrottled case beats aria2c, and on a real
  200 Mbit/s line all three saturate the available line. Those are measurements from the
  documented machine and scenarios, not a promise for every host.

## What the market shows

- Motrix exposes performance profiles and explains that server range support, file size, disk,
  and network conditions determine how many connections help. Raising a connection ceiling does
  not guarantee a faster transfer. Its browser extension also uses a desktop native-messaging
  bridge, similar to xr11. See [Motrix performance profiles](https://motrix.app/manual/download-performance/)
  and [Motrix browser integration](https://motrix.app/manual/browser-extension/).
- IDM's feature description highlights dynamic range splitting and browser integration. This
  validates keeping xr11's work-stealing engine and browser handoff central, while making the
  source and destination flow easier to understand. See [IDM features](https://www.internetdownloadmanager.com/features2.html).
- Open-source SDM advertises segmented downloads, resume, queues, browser integration, and
  checksum verification. These are now expected baseline features for a desktop manager. See
  [SDM on GitHub](https://github.com/Conditions-tech/SDM).
- Telegram private media is a separate product capability. TDLib's `downloadFile` takes a
  Telegram file identifier and reports progress; a URL-only remote file is not enough for TDLib
  to fetch the Telegram file. A native connector therefore needs a Telegram client session and
  careful local credential handling. See [TDLib downloadFile](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1download_file.html),
  [TDLib remoteFile](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1remote_file.html),
  and [TDLib setup](https://core.telegram.org/tdlib/getting-started).
- TeleWire demonstrates that users want a Telegram-specific download manager, but it uses a
  community-maintained MTProto implementation whose project warns that its crypto/auth code is
  not formally audited. That makes dependency and session security review part of any xr11
  Telegram integration. See [TeleWire](https://yaserzarifi.github.io/telewire/index.html).

## Project comparison

The public project comparison was checked on 2026-12-24. This directory is a divergent xr11
2.0.0 checkout of the same `FortoGraphy/prism-download-manager` project lineage. The public
repository's current `main` is 1.4.4 and includes optional MCP/CLI control plus Prism Send;
it is not a drop-in upgrade for this checkout. A file comparison found 316 identical tracked
files and 447 shared paths with changes, so importing the whole tree could discard xr11-specific
work. Use it as a feature reference and port selected changes against xr11's current APIs.

| Project | Useful reference | License / reuse decision |
|---|---|---|
| [Prism Download Manager](https://github.com/FortoGraphy/prism-download-manager) | Optional CLI/MCP bridge for scripts and agents; Prism Send for direct local-device sharing. The local xr11 app already has its own welcome tour, capture, and engine. | Same project lineage and MIT. Review individual commits and dependencies; do not merge the older 1.4.4 tree over xr11 2.0.0. |
| [XDM](https://github.com/subhra74/xdm) | Long-running product, browser integration, install/signing practices, clear privacy and supported-use statements. | GPL-3.0 for the desktop app and extensions. Use product behavior as research; do not copy code into xr11's MIT tree. |
| [Gopeed](https://github.com/GopeedLab/gopeed) | Extension store, site-specific adapters, remote download API, and desktop/mobile/web reach. Useful design references for future source adapters. | GPL-3.0. Do not copy code into xr11's MIT tree. |
| [Tauri Motrix](https://github.com/Taoister39/tauri-motrix) | Tray shortcuts and user-facing task controls; it uses aria2. | GPL-3.0. Use interaction ideas only. |
| [Motrix GPUI](https://github.com/missuo/motrix-gpui) | Compact native Rust UI experiment around aria2. | MIT for its own code; referenced dependencies retain their licenses. Small project (five commits at review), so treat it as an experiment rather than a proven release model. |
| [MossDL](https://github.com/alecvs3/MossDL) | Host-specific adapters and handling the steps around a download, not only the byte transfer. Its README claims 87+ file hosts. | GPL-3.0. The broad hoster surface also needs ongoing security and breakage maintenance; do not copy code. |
| [Rayburst](https://github.com/AnInsomniacy/rayburst) | Large active project, Aria2 Next sidecar, deep links/file associations, and careful platform packaging. | MIT. Useful implementation reference, but replacing xr11's custom engine with aria2 would lose xr11-specific engine behavior. |
| [Varia](https://github.com/giantpinkrobots/varia) | Linux/GNOME packaging and integration, plus a mature aria2-based desktop workflow. | MPL-2.0. Keep its code separate; use it as a Linux UX reference. |

## Social video and image capture

The requested SnapTube-style flow is partly already shipped. **Add URL** reads a copied link, routes
known video pages to a title/thumbnail/quality picker, and handles playlists. The browser extension
adds a video button on supported pages and can pass the active page session to the media probe.
The managed `yt-dlp` tool is the extractor; the extension also captures visible page media and
images, including lazy image sources and CSS backgrounds. YouTube, Instagram, and other site
extractors are present in `yt-dlp`, but upstream warns that a listed extractor can stop working
when a site changes. Treat support as verified per site and version, not as a promise that every
link works.

| Reference | Product lesson | Reuse decision |
|---|---|---|
| [SnapTube official download page](https://origin.snaptube.com/download-snaptube/) | The Android product markets pasted media links, video/audio choices, multiple quality/bitrate choices, and Instagram reels/photos. | No verified official SnapTube source repository was found. Projects such as [SnapTube-Windows](https://github.com/Arsenicwatts/SnapTube-Windows) are separate implementations, not verified upstream. Do not import their code or branding. |
| [Seal](https://github.com/JunkFood02/Seal) | Strong reference for a short paste/share → format → queue flow, playlist selection, audio extraction, subtitles, and history. | GPL-3.0 project. Use interaction ideas only; do not copy its source or name into xr11. |
| [yt-dlp supported sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) | One extractor already covers many video platforms, including YouTube and Instagram. Its own list says site support can break and must be tried. | Keep yt-dlp as xr11's video backend and surface per-link probe results. Avoid claiming universal support. |
| [gallery-dl](https://github.com/mikf/gallery-dl) | Dedicated image/gallery extraction, including Instagram posts, reels, and stories; can use browser cookies. This is the clearest candidate for pasted photo/carousel URLs. | xr11 invokes it as a separate optional executable for Instagram and user-selected HTTPS page previews. It is not bundled; the adapter accepts still images from public HTTPS hosts and sends selected files to the normal queue. The external tool is GPL-2.0 and its GitHub page says active development moved to Codeberg, so packaging it still needs a separate license and update review. |

Instagram `/p/<shortcode>` photo posts and carousels open the picker automatically. Other HTTPS
pages can use the explicit **Images** action, which asks gallery-dl to resolve the page. xr11
previews only still-image URLs on public HTTPS hosts, lets users select files and a destination,
then hands them to the normal download queue. The optional adapter uses the existing browser-cookie
setting only while resolving the page and never stores a global cookie credential. Reels stay in
the video picker; failed gallery items can refresh their image URL from the source page. Site-
specific login behavior and signed CDN refresh still need real-world validation before support is
promised.

For YouTube, keep the feature framed around content the user owns or is authorized to download.
YouTube Help offers file downloads for the user's own uploads and app-based offline playback for
other videos; the Terms restrict downloading content unless the service authorizes it or the rights
holder gives permission. xr11 already detects DRM and tells users to use the streaming service's
official offline option. Keep that boundary; do not add DRM circumvention.

The same-lineage CLI/MCP bridge has now been ported selectively, giving scripts and MCP clients an
explicit, opt-in path into xr11. The UI shows an observed server connection limit and the effective
connection target during a transfer. Learned host caps now persist for 24 hours across app restarts.
Transfer failures now give more specific next steps for expired links, access denial, rate limits,
changed files, rejected byte ranges, and yt-dlp download errors; transient failures offer a retry
action. Per-origin benchmarking remains before changing connection defaults. A permission-scoped
site adapter system can follow for sources that need special extraction. Prism Send is adjacent
file sharing, so it belongs after the download capture and reliability work. Telegram private media
remains a separate TDLib client feature.

## Gaps and priority

| Priority | Gap | Product change |
|---|---|---|
| Next | Private Telegram attachments do not expose a stable public download URL. | Prototype an opt-in TDLib connector with account sign-in, session encryption, progress, pause/resume, cancellation, logout, and a local-only security review. |
| Next | Source failures are hard to diagnose. | Add a capture result that states whether a link is unsupported, needs browser cookies, expired, rate-limited, or lacks range support. |
| Next | Connection profiles are retained, but users need stronger explanations for how the target was chosen. | Benchmark per-origin saved caps and show the reason each effective connection target applies before changing defaults. |
| Later | New apps/sites need custom extraction logic. | Design a permission-scoped source adapter API; do not accept arbitrary executable plug-ins in the download process. |

## Work started

The Add URL window recognizes multiple links in copied text and offers **Add all links**; xr11
opens the existing review window before downloads start. The empty state tells users to copy a
public URL from Telegram or another app and press `Ctrl+N`. Clipboard monitoring stays quiet for
ordinary copied pages. Local MCP and CLI controls now provide another explicit handoff route.
Private Telegram attachments still need the separate TDLib work described above.

## Suggested sequence

1. Validate cross-app links with expiry tokens, redirects, cookies, and no filename extension;
   improve browser install and repair instructions where those flows fail.
2. Validate the Instagram gallery adapter against public posts, carousel mixtures, browser-cookie
   sessions, expired CDN URLs, and upstream gallery-dl changes. Keep the executable optional and
   review its license and update path before bundling.
3. Benchmark saved per-origin caps and show why the current effective connection target applies;
   keep the existing safe global defaults until measurements justify a change.
4. Prototype TDLib separately behind an explicit opt-in. Keep the Telegram session outside browser
   cookies, encrypt local auth state where the OS provides secure storage, and never log secrets.
5. Only then promise Telegram attachment support after login, expiry, cancellation, restart,
   logout, and session recovery have acceptance coverage on Windows, macOS, and Linux.
