# CLI and MCP

xr11 can accept downloads and manage its list from shell scripts and MCP clients. This is useful
for repeatable workflows and for AI assistants that can call local MCP tools.

## Turn on access

Open **Settings → MCP & CLI** and enable **Allow local scripts and AI agents**. Access is off by
default. xr11 serves requests on loopback and uses the app's existing random bearer token, stored
in an owner-readable-only IPC file on Unix. Turn this on only for local clients you trust: while
enabled, they can add, pause, resume, remove list entries, and change queues or speed limits.
Removing an entry leaves the downloaded file on disk.

## MCP client

Copy the generated JSON from the Settings page into an MCP client that supports stdio servers. It
uses the installed `prism-native-host` executable shown in Settings and starts it with `mcp`.
Restart or refresh the MCP client after changing its configuration.

The server exposes tools to add downloads, list and inspect them, wait for a result, pause or
resume downloads, remove list entries, inspect queues and completed-download totals, start or stop
a queue, set the global speed limit, and bring xr11 to the front. Supported add links include
HTTP(S), FTP(S), magnet links, `.torrent` files, and supported video pages. Hugging Face model
repository pages should be opened in xr11's Models view; direct file links can be added normally.

## Command line

Use the executable path shown on the Settings page. Examples:

```sh
prism-native-host add "https://example.com/archive.zip" --wait
prism-native-host list --status active
prism-native-host pause <download-id>
prism-native-host limit 2M
prism-native-host queue stop main
prism-native-host help commands
```

Commands support `--json` for structured output. Use `add --later` to add an item without starting
it, or `add --queue <name>` to put it in a particular queue. `wait` exits successfully when every
requested download finishes; a failure or timeout returns a nonzero exit code. The app starts in
the background when a command needs it.

For browser installation and native messaging repair, see **Settings → Browser integration**.
