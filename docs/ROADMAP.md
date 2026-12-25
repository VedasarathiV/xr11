# xr11 roadmap

Where xr11 is going. Items move from *Later* to *Next* as they get designed;
nothing here is promised for a date.

## Shipped in 2.0 (this production pass)

- Quiet-first downloads: no auto-open, no focus steal, notifications with click
  actions (reveal file, open app/Tools).
- Signed in-app updates: app update checks now point to the signed manifest
  published with each GitHub release.
- Video quality honesty: unknown formats fail loud instead of silently
  downgrading; ffprobe verifies the finished file against the pick.
- Tools window: convert, make-smaller and ZIP for finished files.
- Speed: diffed progress, targeted window emits, 1 Hz background throttle,
  Rust-side totals, virtualized lists.
- Images: lazy `data-*` sources, placeholder filtering, CSS-background scan.
- Media library: a virtualized grid of completed images, videos, and audio with
  local image previews, source/date/type filters, search, and open/reveal/details actions.
- Extension popup shows the page video with formats (YouTube etc.).
- Select-all in the download list; flat-by-default folders with a category
  toggle; Ask/Overwrite conflicts honored; torrent content folders.
- AI models: capture extensions, repo links open the model sheet, GitHub
  blob rewrite, token/cookie auth, per-link subfolders, one Models home.
- Cross-app handoff: quiet clipboard monitoring, multi-link review, and an empty-state
  guide for copied public links from Telegram and other apps.
- Optional CLI and MCP access: scripts and local agents can add, inspect, pause,
  resume, and organize downloads after the user enables it in Settings.
- Transfer diagnostics: show active and effective connections, surface observed
  server limits during downloads, and explain when a server does not support ranges.
- Download failures now distinguish stale or expired links, access denial, source
  rate limits, changed files, and rejected byte ranges; likely transient failures offer
  a one-click retry.
- Learned per-host connection caps persist across restarts and expire after 24 hours.
- Connection settings show each learned host cap and expiry, let users forget a cap,
  and explain when a saved server limit or configured per-server cap reduces a
  download's requested connection count.
- Pasted Instagram photo posts open an image picker automatically; other HTTPS pages can
  use the explicit Images action. gallery-dl is an optional external executable, and selected
  still images use xr11's existing queue. Failed gallery items can re-resolve their image URL
  from the source page after a signed CDN link expires; refresh matches the same host and path
  instead of trusting a result's current gallery position. A blocked thumbnail shows a
  placeholder and can be retried without changing the current selection.
- Public Telegram post links open the video picker and use yt-dlp's Telegram embed extractor;
  the Images action reads still photos from public post previews into the normal queue. Private
  Telegram chat attachments still need an authenticated local Telegram client.
- Gallery probe failures distinguish unsupported URLs, sign-in, request limits, and old
  gallery-dl cookie support; the preview can retry without reopening the dialog. If
  gallery-dl returns some valid images before failing, xr11 keeps those images and marks
  the preview as partial.
- The Download File dialog spots exact source URL duplicates across folders and links to
  the existing item's details, so a re-download is an informed choice.
- The scheduler offers a daily 22:00–07:00 overnight preset; unfinished downloads pause
  at the stop time. Weekly overnight queues can choose stop weekdays separately from start
  weekdays, using the calendar day of the stop time. Each queue shows a live seven-day
  calendar preview of its start and stop events.
- Batch review flags repeated links, skips later copies by default, lets users include
  intentional duplicates, and combines dropped URL-list files into one review.
- Antivirus honesty row (which scanner, if any) plus failure alerts.
- 10 locales, AppImage/DEB/RPM/MSI/DMG builds from CI.

## Next (v2.1 candidates)

- **Gallery reliability**: verify authenticated Instagram posts and signed CDN expiry behavior
  across gallery-dl-supported sources. Refresh matching now tolerates regional subdomain changes
  on Instagram and Facebook CDNs.
- **Telegram client connector**: package TDLib for supported platforms and establish
  xr11's Telegram API credentials before building the opt-in sign-in, encrypted session,
  private attachment queue, progress, pause/resume, and logout flow.
- **Store listings**: Chrome Web Store + Firefox AMO submissions (builds exist).
- **Windows first-run pass**: installer, autostart, Defender hook and tray
  verified on a real Windows machine.
- ** Linux tray/status verification** across GNOME/KDE.

## Later (needs design or new clients)

- **Phone → desktop**: share a link on mobile, it downloads on the desktop
  (needs mobile companion + pairing; the desktop side is IPC-ready).
- **Portable mode**: run from a folder with local data (script exists, needs UX).
- **Cloud sync (opt-in)**: queues/settings across machines, user-owned storage.
- **Plugin API**: user scripts for new sites (page parsers, auth flows).
- **Bandwidth calendar**: different limits per weekday/schedule.
