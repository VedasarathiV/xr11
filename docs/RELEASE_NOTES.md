# xr11 2.1.2 — Video compatibility and browser capture

This patch improves downloaded video compatibility and makes browser capture easier to use.

## What's new

- **More compatible MP4 output:** H.264 streams are preferred when selecting MP4 formats. When a selected MP4 needs conversion, xr11 converts it to H.264 video and AAC-LC audio for broader player support.
- **Clear converter setup:** If FFmpeg is missing and automatic tool installation is off, xr11 explains how to install or repair the required tools before the conversion can run.
- **Browser file capture:** The extension adds a clear xr11 handoff button for direct file links, including GitHub source and release archives.
- **Improved controls:** The Hugging Face model list scrolls correctly, capture buttons use a clearer palette, and the add-URL action is labeled for file downloads.

## Install

Download the Windows installer (`.exe` or `.msi`), Linux package (`.deb`, `.rpm`, or `.AppImage`),
or macOS disk image (`.dmg`) from this release. Windows installers are not code-signed. On macOS,
the app is ad-hoc signed and not notarized; first launch may require right-click → Open.

The browser extension can be set up from **Settings → Browser integration → Repair**. Firefox
users can load the generated `xr11-firefox.zip` through `about:debugging`.

## Notes

- Automatic update checks are off by default. If enabled, they check this repository's signed
  GitHub Releases; download history and files remain on the user's computer.
- Video conversion requires FFmpeg. The app can install the tools when automatic installation is
  enabled, or users can install / repair them in Settings.
- DRM-protected OTT video is not downloadable. Login-walled sources may require the browser
  extension and an active browser session.
- Telegram requires an authenticated account and valid Telegram API credentials. Keep the API
  hash private and configure it only in the app's local settings.
