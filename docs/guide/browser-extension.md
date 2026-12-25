# Installing the xr11 browser extension

The extension is what makes xr11 feel like magic in the browser:

* clicking a download link opens xr11's **Download File** window instead of the browser's
  download bar (hold **Alt** while clicking to let the browser handle it),
* a **Download video** button appears over video players — choose **MP4 + quality** or
  **MP3**,
* right-click menu: *Download with xr11*, *Download all links / images / videos*,
* the toolbar popup lists every video and audio stream found on the page.

> The xr11 **app must be installed first** — the extension talks to it through a small
> helper that the installer registers. xr11 → **Settings → Browser integration** shows the
> status of every browser and repairs it with one click.

> **Easiest way:** xr11 guides you through this on first start, and any time from
> **Settings → Browser integration**: it opens the store page in the browser you pick and
> turns green when the extension connects.

## Chrome, Edge, Brave, Opera, Vivaldi, Helium (Chrome Web Store)

**[xr11 Download Manager in the Chrome Web Store](https://chromewebstore.google.com/detail/prism-download-manager/mmcdeiglkbfbicdjboocmhehodogilfl)**

1. Open the link above in your browser.
2. Click **Add to Chrome** (Brave: *Add to Brave*, Opera: *Add to Opera*), then **Add
   extension**.
3. Pin the xr11 icon: click the puzzle icon in the toolbar → pin **xr11**.
4. Click the xr11 icon — it should say **Connected**.

The store keeps the extension up to date by itself.

* **Edge:** the first time, Edge asks to *Allow extensions from other stores* at the top of
  the page — click **Allow**, then **Add to Chrome**.
* **Opera:** Opera first offers its free *Install Chrome Extensions* add-on — add it, then come
  back to the store page.

### Added xr11 by hand before?

Versions before 1.1.0 loaded the extension with *Developer mode → Load unpacked*. That copy
doesn't update by itself, and the browser won't add the store version while it's installed:
open `chrome://extensions` (`edge://extensions`, `brave://extensions`, …), click **Remove**
under xr11, then add it from the store. xr11 keeps working with both, so nothing else
changes.

## Firefox, Zen and Waterfox

Zen and Waterfox are built on Firefox: the same steps work there. xr11 isn't in Firefox Add-ons yet, and
Firefox only keeps unsigned extensions until it restarts, so choose one of:

* **Try it now (until restart):** open **`about:debugging#/runtime/this-firefox`** →
  **Load Temporary Add-on…** → pick `manifest.json` inside the **`firefox`** folder. xr11 →
  Settings → Browser integration shows the folder (it's also in `xr11-firefox.zip` on the
  [latest release](https://github.com/FortoGraphy/prism-download-manager/releases/latest)).
* **Permanent (Firefox Developer Edition / Nightly / ESR):** open `about:config`, set
  `xpinstall.signatures.required` to `false`, then open `about:addons` → gear icon →
  **Install Add-on From File…** → pick `xr11-firefox.zip`.

## Already using IDM or another download manager?

Their browser extensions compete for the same downloads. Disable (or remove) the
*IDM Integration Module* or similar extensions in `chrome://extensions`, otherwise they may
grab downloads before xr11 sees them.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Popup says **Not connected** / *xr11 isn't reachable* | Start xr11 (it lives in the tray), then click **Retry** in the popup. Still failing → xr11 → Settings → Browser integration → **Repair**, then restart the browser. |
| Downloads still go to the browser | Make sure *Capture downloads* is on in the popup; check the file type is in Settings → File types (e.g. images are not captured by default); `blob:` downloads (some web apps) can't be handed over. |
| No **Download video** button | Hover the video; check *Show video button* in the extension options; reload the page after installing. |
| The store says xr11 is already added, but it's the old copy | Remove the copy you added by hand (see *Added xr11 by hand before?*), then add it from the store. |
| "Extension ID" mismatch in Browser integration | You loaded a modified copy — use the store version; its ID is `mmcdeiglkbfbicdjboocmhehodogilfl`. |
| Linux Flatpak/Snap browsers | Flatpak browsers can't run native helpers (browser limitation). Snap Firefox asks for permission once. Use a deb/rpm browser for full integration. |

### Telegram links and files

xr11 can take over a normal `http://` or `https://` file link shared in Telegram. Copy one link,
open **Add URL** (`Ctrl+N` on Windows/Linux, `⌘N` on macOS), and continue; if the copied message contains several links, choose
**Add all links** to review them together. In Telegram Web, right-click a link and choose
**Download with xr11**. Automatic capture also works when a link is opened in a connected browser
and its file type is enabled in **Settings → File types & capture**.

Telegram's private chat attachments are different: Telegram Desktop transfers them through its
own client, and Telegram Web can expose them as temporary `blob:` downloads. Those do not provide
the stable HTTP file address xr11 needs, so Telegram handles those downloads itself. If you see
the file remain in the browser's download list, check whether it is a `blob:` attachment; public
HTTP(S) links can still be sent to xr11 using the steps above. Add URL and paste/drop capture now
recognize private chat and invite links and explain this limitation instead of trying them as
ordinary file URLs.

The copy-and-paste flow works with other desktop apps too. It hands xr11 the public URL and lets
the normal download dialog inspect the response, so signed HTTP links can work even when the URL
does not end in a familiar file extension.

## Adding it by hand instead

Rather not use the store? Download `xr11-chromium.zip` from the
[latest release](https://github.com/FortoGraphy/prism-download-manager/releases/latest) (or
build it with `npm run build --prefix extension`), unzip it into a folder that stays, then on
the browser's extensions page turn on **Developer mode** → **Load unpacked** → that folder.
xr11 → Settings → Browser integration → *Add it by hand instead* walks you through it with
the folder xr11 keeps up to date. A copy added by hand doesn't update by itself (click ↻ next
to xr11 after a xr11 update), and it has the same ID as the store version, so only one of
them can be installed at a time.

## Privacy

The extension sends a download's address, the page it came from, the browser's user agent
and that site's cookies **only to the xr11 app on your own computer** (through native
messaging — no network, no servers, no analytics). This is what lets downloads that need
your login continue in xr11.
