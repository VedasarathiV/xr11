# xr11 roadmap

Where xr11 is going. Items move from *Later* to *Next* as they get designed;
nothing here is promised for a date.

## Shipped in 2.0 (this production pass)

- Quiet-first downloads: no auto-open, no focus steal, notifications with click
  actions (reveal file, open app/Tools).
- Video quality honesty: unknown formats fail loud instead of silently
  downgrading; ffprobe verifies the finished file against the pick.
- Tools window: convert, make-smaller and ZIP for finished files.
- Speed: diffed progress, targeted window emits, 1 Hz background throttle,
  Rust-side totals, virtualized lists.
- Images: lazy `data-*` sources, placeholder filtering, CSS-background scan.
- Extension popup shows the page video with formats (YouTube etc.).
- Select-all in the download list; flat-by-default folders with a category
  toggle; Ask/Overwrite conflicts honored; torrent content folders.
- AI models: capture extensions, repo links open the model sheet, GitHub
  blob rewrite, token/cookie auth, per-link subfolders, one Models home.
- Antivirus honesty row (which scanner, if any) plus failure alerts.
- 10 locales, AppImage/DEB/RPM/MSI/DMG builds from CI.

## Next (v2.1 candidates)

- **Store listings**: Chrome Web Store + Firefox AMO submissions (builds exist).
- **Updater endpoint**: wire the release feed so the in-app updater (keys are
  in place) actually finds new versions.
- **Windows first-run pass**: installer, autostart, Defender hook and tray
  verified on a real Windows machine.
- **Duplicate detection**: "already downloaded" check across folders at add time.
- **Scheduler UX**: per-queue calendars, "download overnight" preset.
- **Batch polish**: drag-drop URL files, duplicate removal preview.
- ** Linux tray/status verification** across GNOME/KDE.

## Later (needs design or new clients)

- **Phone → desktop**: share a link on mobile, it downloads on the desktop
  (needs mobile companion + pairing; the desktop side is IPC-ready).
- **Portable mode**: run from a folder with local data (script exists, needs UX).
- **Cloud sync (opt-in)**: queues/settings across machines, user-owned storage.
- **Plugin API**: user scripts for new sites (page parsers, auth flows).
- **Media library view**: thumbnails, filters and search over finished files.
- **Bandwidth calendar**: different limits per weekday/schedule.
