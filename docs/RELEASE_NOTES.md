# xr11 2.1.3 — Browser capture and download monitor

This release makes browser initiated downloads easier to hand off to xr11 and keeps transfer
progress visible while the main app is focused.

## What's new

- **Capture more browser downloads:** The extension can hand off browser-started HTTP, HTTPS, and
  FTP GET downloads even when the file type is unfamiliar. Turn this behavior off or return to
  supported file types in the extension settings.
- **Visible download monitor:** Starting a download opens the mini monitor even when xr11 is the
  focused window, so transfer speed and progress stay in view while you work elsewhere.
- **Clearer browser controls:** The capture preference is available in extension settings and the
  popup reflects its current state.
- **Local Ollama downloads:** Pull Ollama model files into the local downloads queue without
  sending them through a hosted xr11 service. xr11 downloads the files; it does not run models.
- **Improved model and browser UI:** Model browsing scrolls correctly, download actions have
  clearer states, and file links on sites such as GitHub are easier to send to xr11.

## Install

Download the Windows installer (`.exe` or `.msi`), Linux package (`.deb`, `.rpm`, or `.AppImage`),
or macOS disk image (`.dmg`) from this release. Windows installers are signed with Authenticode;
macOS apps are signed and notarized. Windows SmartScreen may still warn until the certificate and
release build establish reputation.

Install the browser extension from the Chromium or Firefox ZIP attached to this release. The app
can repair its native browser connection from **Settings → Browser integration → Repair**.

## Notes

- Browser capture applies to browser-started HTTP, HTTPS, and FTP GET downloads. Browser internal
  pages, `blob:` and `data:` URLs, POST requests, excluded sites, and paused capture remain under
  browser control.
- Automatic update checks are off by default. If enabled, they use signed GitHub Releases;
  download history and files remain on the user's computer.
- Video conversion requires FFmpeg. DRM-protected OTT video is not downloadable.
- Telegram requires an authenticated account and valid Telegram API credentials. Keep the API
  hash private and configure it only in the app's local settings.
