# xr11 2.0.0 — Every download, ruled.

A fast, open-source download manager for **Windows, macOS and Linux**: up to 32 parallel
connections per download, browser capture, video/audio downloads, torrents, queues with
schedules, AI model files, and a media Tools window. No ads, no accounts, no telemetry.

## What's new in 2.0

- **Quiet-first downloads**: browser downloads start silently with a notification — no
  popups, no focus stealing. Tapping a finished notification reveals the file.
- **Video quality honesty**: the picked quality is verified after download; unknown
  formats fail with a clear message instead of silently downgrading.
- **Tools window**: convert, shrink-to-size and ZIP for finished files.
- **Extension popup** shows the page video with formats; the in-page button is now
  **draggable** (double-click resets); one-click **MP3** in the video menu.
- **Images**: lazy-loader sources, placeholder filtering, CSS-background galleries.
- **Speed**: diffed progress, background throttling, virtualized lists.
- **Flat by default**: files land straight in Downloads (category folders one toggle away).
- 10 interface languages; Windows/macOS/Linux installers from CI.

## Install

**Windows** — download `xr11_2.0.0_x64-setup.exe` (or the `.msi`), run it. On the
SmartScreen prompt click *More info → Run anyway* (this build is not EV-signed yet).
Then open xr11 → *Settings → Browser integration → Repair* for the extension.

**macOS (Apple Silicon)** — download `xr11_2.0.0_aarch64.dmg`, drag xr11 into
Applications. First launch: right-click → Open (ad-hoc signed, not notarized).
Intel Macs: use the `x64` dmg.

**macOS (Intel)** — same steps with `xr11_2.0.0_x64.dmg`.

**Linux** — install the `.deb` / `.rpm`, or run the `.AppImage`.

**Browser extension** — in the app: *Settings → Browser integration → Repair*, then load
the shown folder at `chrome://extensions` (Developer mode → Load unpacked). Firefox:
`xr11-firefox.zip` via `about:debugging`.

Verify downloads with `SHA256SUMS.txt`. In-app updates are signed (`latest.json`).

## Notes

- Movies on Netflix / JioHotstar / Prime use DRM and cannot be downloaded by any
  downloader — the app says so instead of failing silently.
- Login-walled pages (some Instagram posts, private repos) need your browser session:
  download them through the extension while logged in.
- Found a bug? Open an issue with the site URL and what you picked vs what you got.
