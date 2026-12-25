# Privacy and network behavior

xr11 is a local desktop application. It has no xr11 account service, analytics, telemetry,
cloud history sync, or hosted download proxy. Settings, download history, and downloaded files
stay on the user's device unless the user exports or shares them.

## What is stored locally

| Data | Local location | Notes |
|---|---|---|
| Settings, queues, download history, and in-progress request state | Per-user xr11 data directory in SQLite (`prism.db`) | Unix data directory and database files are restricted to the current user. On Windows they live under the user's application-data directory. |
| Downloaded and partial files | The destination selected in xr11 | Removing an item from history does not delete the downloaded file unless the user chooses that action. |
| Managed video tools | `<xr11 data directory>/tools` | Automatic installation is off by default. Users can install tools manually in Settings or enable automatic installation. |
| Browser extension settings | Browser `storage.local` | xr11 does not use browser sync storage. The extension talks to xr11 through a loopback connection with a random bearer token. |
| Logs and support diagnostics | `<xr11 data directory>/logs` and a user-selected export file | A diagnostic export contains system details, logs, settings with proxy password and Hugging Face token redacted, and a download summary by host. Review the archive before sharing it. |

The settings database is local but is not encrypted by xr11 at the database layer. Some settings,
such as proxy credentials and provider tokens, are stored there. Protect the operating-system user
account and device; use full-disk encryption when that is part of the user's security needs.

## Network requests

| Action | Destination | When it happens |
|---|---|---|
| Add or download a URL, torrent, model file, image, or video | The source and CDN hosts needed to serve that item | When the user adds or starts the download. Requests go directly from the user's device. Source sites receive normal connection metadata such as the public IP address; selected browser cookies or credentials can be sent to that source when the user enables them. |
| Install or repair video tools | The tool publishers used by xr11, including GitHub releases and the configured FFmpeg build provider | Only after the user clicks **Install / repair tools**, or when the new automatic-tool-download setting is enabled. |
| Check for xr11 updates | The configured GitHub Releases updater feed | Automatic checks are off by default. A user can check manually in Settings. Installing an update downloads the signed release directly from GitHub. |
| Browser extension and local automation | `127.0.0.1` loopback only | Native messaging, CLI, and MCP control stay on the same machine. No remote xr11 service is involved. |

Video extractors such as yt-dlp and gallery-dl contact the media site selected by the user. Hugging
Face and other model sources receive requests only when the user browses or downloads from those
services. xr11 does not upload the local download list or downloaded file contents to an xr11
server.

“Local” does not mean offline: downloading from a website or Telegram requires a connection to
that source. Optional update and helper-tool requests go to their publishers, not to an xr11
backend. The updater and helper-tool controls can stay off while users install tools locally.
