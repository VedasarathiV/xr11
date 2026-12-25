# xr11 2.1.1 — Maintained by Veda Sarathi V.

This patch adds clear maintainer credit across the app and repository and removes the unused
static website source. The existing license and third-party notices remain intact.

## What's new

- **Maintainer credit:** Veda Sarathi V is identified in the app About screen, repository README,
  package metadata, and AUTHORS file.
- **Clean source tree:** removed obsolete website files and upstream release links that were not
  used by the desktop app.
- **Compatibility:** Firefox extension identity remains stable so existing installs and native
  messaging continue to work.

## Install

Download the Windows installer (`.exe` or `.msi`), Linux package (`.deb`, `.rpm`, or `.AppImage`),
or macOS disk image (`.dmg`) from this release. Windows installers are not code-signed yet. On
macOS, the app is ad-hoc signed and not notarized; first launch may require right-click → Open.

The browser extension can be set up from **Settings → Browser integration → Repair**. Firefox
users can load the generated `xr11-firefox.zip` through `about:debugging`.

## Notes

- Automatic update checks are off by default. If enabled, they check this repository's signed
  GitHub Releases; download history and files remain on the user's computer.
- DRM-protected OTT video is not downloadable. Login-walled sources may require the browser
  extension and an active browser session.
- Telegram requires an authenticated account and valid Telegram API credentials. Keep the API
  hash private and configure it only in the app's local settings.
