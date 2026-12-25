# xr11 2.1.0 — One place for every download.

xr11 2.1.0 expands the local desktop download workflow across Windows, macOS and Linux.
It adds local Telegram attachment support, a media library, expanded browser capture and
management tools, and a scriptable local interface. Transfers are handled on the user's
computer; Telegram and download sources are contacted directly when those features are used.

## What's new

- **Telegram attachments:** connect a Telegram account with credentials configured locally and
  download accessible attachments into the selected local folder.
- **Media library:** browse downloaded media and images with dedicated library and gallery views.
- **More download controls:** expanded queue, schedule, capture, and job-management workflows.
- **Local automation:** opt-in command-line and MCP controls for adding and managing downloads.
- **Faster transfers:** up to 64 connections can be configured where a server permits them;
  additional connections do not guarantee higher speed.
- **Release checks:** CI tests and builds the Windows x64, Linux x64, macOS arm64, and macOS x64
  packages. Checksums are included with the release.

## Install

Download the Windows installer (`.exe` or `.msi`), Linux package (`.deb`, `.rpm`, or `.AppImage`),
or macOS disk image (`.dmg`) from this release. Windows installers are not code-signed yet. On
macOS, the app is ad-hoc signed and not notarized; first launch may require right-click → Open.

The browser extension can be set up from **Settings → Browser integration → Repair**. Firefox
users can load the generated `xr11-firefox.zip` through `about:debugging`.

## Notes

- Automatic update checks are off by default. If enabled, they check this repository’s signed GitHub Releases; download history and files stay on the user’s computer.
- DRM-protected OTT video is not downloadable. Login-walled sources may require the browser
  extension and an active browser session.
- Telegram requires an authenticated account and valid Telegram API credentials. Keep the API
  hash private and configure it only in the app's local settings.
- This repository's static `site/` source is archived and is not published with GitHub Pages.
