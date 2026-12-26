import { checkForUpdates } from "../UpdateBanner";
import { BrowserConnect, useExtensionStatus } from "../BrowserConnect";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { ListField, NumberField, RateField, Row, Segmented, Select, Slider, Switch, TextField } from "../../components/Controls";
import { BrandTile } from "../../components/LogoMark";
import { Icon, type IconName } from "../../design/icons";
import { type DeepPartial, patchSettings } from "../../lib/actions";
import { api, onAppEvent, type IntegrationStatus, type TelegramProgress, type TelegramStatus, type ToolStatus } from "../../lib/api";
import { formatBytes, formatDate } from "../../lib/format";
import { LANGUAGES, t, tk } from "../../lib/i18n";
import { needsRepair } from "../../lib/integration";
import { kbd } from "../../lib/keys";
import { categoryIcon, displayName } from "../../lib/present";
import { COMPLETE_SOUNDS } from "../../lib/sounds";
import { playSound, useApp } from "../../lib/store";
import type { HostProfile, Settings } from "../../lib/types";
import { attempt, toast, useUi } from "../../lib/ui";
import { copyText, pickFile, pickFolder, pickSavePath } from "../../lib/win";
import { scheduleSummary } from "./SchedulerSheet";

export const SECTIONS: { id: string; label: string; icon: IconName; group?: boolean }[] = [
  { id: "general", label: tk("General"), icon: "settings" },
  { id: "appearance", label: tk("Appearance"), icon: "sun" },
  { id: "downloads", label: tk("Downloads"), icon: "download" },
  { id: "connection", label: tk("Connection"), icon: "globe" },
  { id: "proxy", label: tk("Proxy"), icon: "proxy" },
  { id: "speed", label: tk("Speed & queues"), icon: "speed-limiter" },
  { id: "capture", label: tk("File types & capture"), icon: "filter", group: true },
  { id: "categories", label: tk("Categories"), icon: "all" },
  { id: "browser", label: tk("Browser integration"), icon: "browser" },
  { id: "telegram", label: tk("Telegram"), icon: "download", group: true },
  { id: "video", label: tk("Video & streams"), icon: "video" },
  { id: "scheduler", label: tk("Scheduler"), icon: "scheduler" },
  { id: "sounds", label: tk("Notifications & sounds"), icon: "bell", group: true },
  { id: "security", label: tk("Security & antivirus"), icon: "shield" },
  { id: "advanced", label: tk("Advanced"), icon: "options" },
  { id: "shortcuts", label: tk("Keyboard shortcuts"), icon: "list" },
  { id: "automation", label: tk("MCP & CLI"), icon: "file-code" },
  { id: "about", label: tk("About xr11"), icon: "info" },
];

const save = (patch: DeepPartial<Settings>) => void patchSettings(patch);

/** The texts search looks at: group names, and each setting's title and hint. */
const TEXTS = ".group__t, .srow__t1, .srow__t2";

/** Lower case without accents, so "Zvuky" finds "zvuky" and "stazeni" finds "stažení". */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Each section's texts in the current language, from a static render of its body: the index
 *  follows whatever the sections show, and no effects run (nothing is asked from the core). */
async function buildIndex(s: Settings): Promise<Map<string, string[]>> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const parser = new DOMParser();
  const index = new Map<string, string[]>();
  for (const { id } of SECTIONS) {
    try {
      const doc = parser.parseFromString(renderToStaticMarkup(<SectionBody id={id} s={s} />), "text/html");
      index.set(id, [...doc.querySelectorAll(TEXTS)].map((n) => fold(n.textContent ?? "")));
    } catch {
      // Found by its name only.
    }
  }
  return index;
}

/** The search index, built once a search starts (again when the settings change). */
function useSearchIndex(on: boolean, s: Settings | null) {
  const [index, setIndex] = useState<{ s: Settings; texts: Map<string, string[]> } | null>(null);
  useEffect(() => {
    if (!on || !s || index?.s === s) return;
    let alive = true;
    void buildIndex(s).then(
      (texts) => alive && setIndex({ s, texts }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [on, s, index]);
  return index?.texts;
}

/** Marks the open section's settings that match and scrolls to the first one. */
function useSearchHits(body: RefObject<HTMLDivElement | null>, query: string, cur: string, s: Settings | null) {
  const scrolled = useRef("");
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    let first: Element | undefined;
    for (const n of el.querySelectorAll(".group__t, .srow")) {
      const texts = n.matches(".srow") ? [...n.querySelectorAll(".srow__t1, .srow__t2")] : [n];
      const hit = !!query && texts.some((x) => fold(x.textContent ?? "").includes(query));
      n.toggleAttribute("data-hit", hit);
      if (hit) first ??= n;
    }
    // Into view once per section and query (not again when a setting changes).
    const key = `${cur}\n${query}`;
    if (first && scrolled.current !== key) {
      const box = el.parentElement?.getBoundingClientRect();
      const row = first.getBoundingClientRect();
      if (!box || row.top < box.top || row.bottom > box.bottom) first.scrollIntoView({ block: "center" });
    }
    scrolled.current = key;
  }, [body, query, cur, s]);
}

export function SettingsSheet({ section }: { section?: string }) {
  const [cur, setCur] = useState(section ?? "general");
  const [q, setQ] = useState("");
  const s = useApp((st) => st.settings);
  const query = fold(q.trim());
  const index = useSearchIndex(!!query, s);
  const body = useRef<HTMLDivElement>(null);
  useSearchHits(body, query, cur, s);
  if (!s) return null;
  const list = query ? SECTIONS.filter((x) => fold(t(x.label)).includes(query) || index?.get(x.id)?.some((text) => text.includes(query))) : SECTIONS;
  const meta = SECTIONS.find((x) => x.id === cur) ?? SECTIONS[0];
  return (
    <div className="settings">
      <aside className="snav">
        <label className="input">
          <Icon name="search" size={15} />
          <input
            placeholder={t("Search settings")}
            aria-label={t("Search settings")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && query && list.length) setCur(list[0].id);
              // Esc clears the search first; the next one closes Settings.
              if (e.key === "Escape" && q) {
                e.stopPropagation();
                setQ("");
              }
            }}
          />
          {q && (
            <button type="button" className="search__clear" aria-label={t("Clear search")} onClick={() => setQ("")}>
              <Icon name="close" size={13} />
            </button>
          )}
        </label>
        <nav aria-label={t("Settings sections")}>
          {!list.length && <p className="snav__none">{t("No matches for “{search}”", { search: q.trim() })}</p>}
          {list.map((x) => (
            <div key={x.id}>
              {x.group && !query && <div className="grp" />}
              <button type="button" className="side-item" aria-current={x.id === cur ? "true" : undefined} onClick={() => setCur(x.id)}>
                <Icon name={x.icon} size={16} />
                <span className="side-item__label">{t(x.label)}</span>
              </button>
            </div>
          ))}
        </nav>
      </aside>
      <section className="scontent" aria-label={t(meta.label)}>
        <div className="sbody" key={cur} ref={body}>
          <h1>{t(meta.label)}</h1>
          <SectionBody id={cur} s={s} />
        </div>
      </section>
    </div>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="group">
      {title && <div className="group__t">{title}</div>}
      <div className="card">{children}</div>
    </div>
  );
}

const Toggle = ({ title, hint, value, onChange }: { title: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) => (
  <Row title={title} hint={hint}>
    <Switch checked={value} label={title} onChange={onChange} />
  </Row>
);

function SectionBody({ id, s }: { id: string; s: Settings }) {
  switch (id) {
    case "general":
      return (
        <>
          <p className="lead">{t("How xr11 starts and behaves in the background.")}</p>
          <Group title={t("Language")}>
            <Row title={t("Language")} hint={t("xr11 follows your system's language unless you pick one here")}>
              <Select
                label={t("Language")}
                value={s.general.language}
                onChange={(v) => save({ general: { language: v } })}
                options={[{ value: "", label: t("Same as the system") }, ...LANGUAGES.map((l) => ({ value: l.code as string, label: l.name }))]}
                width={200}
              />
            </Row>
          </Group>
          <Group title={t("Startup")}>
            <Toggle
              title={t("Launch at startup")}
              hint={t("Start with Windows, minimized to the tray")}
              value={s.general.launchAtStartup}
              onChange={async (v) => {
                await attempt(api.setAutostart(v), t("Could not change autostart"));
                save({ general: { launchAtStartup: v } });
              }}
            />
            <Toggle title={t("Start minimized")} value={s.general.startMinimized} onChange={(v) => save({ general: { startMinimized: v } })} />
            <Toggle title={t("Close button hides to the tray")} hint={t("Downloads keep running; quit from the tray menu")} value={s.general.closeToTray} onChange={(v) => save({ general: { closeToTray: v } })} />
            {document.documentElement.dataset.os === "mac" && (
              <Toggle title={t("Hide the Dock icon")} hint={t("While xr11 waits in the menu bar. The icon is back while its window is open")} value={s.general.hideDockIcon} onChange={(v) => save({ general: { hideDockIcon: v } })} />
            )}
          </Group>
          <Group title={t("Windows")}>
            <Toggle title={t("Show the Download File dialog")} hint={t("Off = new downloads start immediately with default settings")} value={s.general.showCaptureDialog} onChange={(v) => save({ general: { showCaptureDialog: v } })} />
            <Toggle title={t("Show the download monitor when downloads start")} hint={t("Keep live progress and per-file controls available while xr11 is in the tray.")} value={s.general.showMiniOnDownload} onChange={(v) => save({ general: { showMiniOnDownload: v } })} />
            <Toggle title={t("Open a progress window for new downloads")} value={s.general.showProgressWindow} onChange={(v) => save({ general: { showProgressWindow: v } })} />
            <Toggle title={t("Show the completion dialog")} value={s.general.showCompletionDialog} onChange={(v) => save({ general: { showCompletionDialog: v } })} />
          </Group>
          <Group title={t("Deleting")}>
            <Toggle title={t("Confirm before deleting")} value={s.general.confirmDelete} onChange={(v) => save({ general: { confirmDelete: v } })} />
            <Toggle title={t("Use the trash")} hint={t("Deleted downloads can be restored until you empty the trash")} value={s.general.useTrash} onChange={(v) => save({ general: { useTrash: v } })} />
            <Toggle
              title={t("Remove downloads whose files were deleted")}
              hint={t("Finished downloads leave the list once their file is gone from the computer")}
              value={s.general.removeDeletedFiles}
              onChange={async (v) => {
                // Saved first: the core checks the setting before it removes anything.
                await patchSettings({ general: { removeDeletedFiles: v } });
                if (v) void api.removeDeletedFiles().catch(() => {});
              }}
            />
            <Toggle title={t("Check for updates automatically")} hint={t("xr11 asks before installing; it restarts by itself and your downloads continue")} value={s.general.checkUpdates} onChange={(v) => save({ general: { checkUpdates: v } })} />
          </Group>
          <Group title={t("Clipboard")}>
            <Toggle title={t("Watch the clipboard for links")} value={s.clipboard.monitor} onChange={(v) => save({ clipboard: { monitor: v } })} />
            <Toggle title={t("Ask before adding copied links")} hint={t("Off = copied links go straight into the list, to start whenever you want")} value={s.clipboard.ask} onChange={(v) => save({ clipboard: { ask: v } })} />
          </Group>
        </>
      );
    case "appearance":
      return <Appearance s={s} />;
    case "downloads":
      return (
        <>
          <Group title={t("Where files go")}>
            <Row title={t("Default folder")} hint={s.downloads.defaultDir}>
              <button type="button" className="btn" onClick={() => void pickFolder(s.downloads.defaultDir).then((p) => p && save({ downloads: { defaultDir: p } }))}>
                <Icon name="folder-open" size={15} /> {t("Change…")}
              </button>
            </Row>
            <Toggle title={t("Sort into category folders")} hint={t("Video → Video/, Music → Music/, everything else → Other/ …")} value={s.downloads.useCategoryFolders} onChange={(v) => save({ downloads: { useCategoryFolders: v } })} />
            <Row title={t("When the file already exists")} hint={t("“Ask me” pauses the download and notifies you; resume keeps both.")}>
              <Select
                label={t("When the file already exists")}
                value={s.downloads.conflict}
                onChange={(v) => save({ downloads: { conflict: v } })}
                options={[
                  { value: "ask", label: t("Ask me") },
                  { value: "rename", label: t("Rename the new file") },
                  { value: "overwrite", label: t("Overwrite") },
                ]}
                width={200}
              />
            </Row>
          </Group>
          <Group title={t("Engine")}>
            <Row title={t("Connections per download")} hint={t("xr11 splits files into this many segments (work-stealing keeps all busy)")}>
              <NumberField value={s.downloads.defaultConnections} min={1} max={s.downloads.maxConnections} label={t("Connections per download")} onCommit={(v) => save({ downloads: { defaultConnections: v } })} width={90} />
            </Row>
            <Row title={t("Maximum connections")} hint={t("The upper cap for one download; a server may allow fewer.")}>
              <NumberField value={s.downloads.maxConnections} min={1} max={64} label={t("Maximum connections")} onCommit={(v) => save({ downloads: { maxConnections: v } })} width={90} />
            </Row>
            <Row title={t("Retries before failing")} hint={t("Exponential back-off up to 30 s between attempts")}>
              <NumberField value={s.downloads.maxRetries} min={0} max={999} label={t("Retries")} onCommit={(v) => save({ downloads: { maxRetries: v } })} width={90} />
            </Row>
            <Toggle title={t("Start downloads automatically")} value={s.downloads.autoStart} onChange={(v) => save({ downloads: { autoStart: v } })} />
            <Toggle title={t("Verify checksums when known")} value={s.downloads.verifyChecksums} onChange={(v) => save({ downloads: { verifyChecksums: v } })} />
          </Group>
        </>
      );
    case "connection":
      return (
        <>
          <Group>
            <Row title={t("HTTP version")} hint={t("HTTP/1.1 opens one TCP connection per segment — fastest for bulk transfers")}>
              <Select
                label={t("HTTP version")}
                value={s.connection.httpVersion}
                onChange={(v) => save({ connection: { httpVersion: v } })}
                options={[
                  { value: "http1", label: "HTTP/1.1" },
                  { value: "auto", label: t("Automatic (HTTP/2)") },
                  { value: "http3", label: t("HTTP/3 (experimental)") },
                ]}
                width={210}
              />
            </Row>
            <Row title={t("Connect timeout")}>
              <NumberField value={s.connection.connectTimeoutSecs} min={1} max={300} suffix="s" label={t("Connect timeout")} onCommit={(v) => save({ connection: { connectTimeoutSecs: v } })} width={90} />
            </Row>
            <Row title={t("Read timeout")}>
              <NumberField value={s.connection.readTimeoutSecs} min={1} max={600} suffix="s" label={t("Read timeout")} onCommit={(v) => save({ connection: { readTimeoutSecs: v } })} width={90} />
            </Row>
            <Row title={t("Connections per server")} hint={t("0 = no limit; xr11 also learns limits servers enforce")}>
              <NumberField value={s.connection.maxConnectionsPerHost} min={0} max={64} label={t("Connections per server")} onCommit={(v) => save({ connection: { maxConnectionsPerHost: v } })} width={90} />
            </Row>
            <Row title={t("User agent")} hint={t("Empty = a current Chrome user agent")}>
              <TextField value={s.connection.userAgent} onCommit={(v) => save({ connection: { userAgent: v } })} label={t("User agent")} mono placeholder={t("Default")} />
            </Row>
          </Group>
          <HostProfiles />
        </>
      );
    case "proxy":
      return (
        <Group>
          <Row title={t("Proxy")}>
            <Segmented
              size="sm"
              label={t("Proxy mode")}
              value={s.proxy.mode}
              onChange={(v) => save({ proxy: { mode: v } })}
              options={[
                { value: "none", label: t("None") },
                { value: "system", label: t("System") },
                { value: "http", label: "HTTP(S)" },
                { value: "socks5", label: "SOCKS5" },
              ]}
            />
          </Row>
          {(s.proxy.mode === "http" || s.proxy.mode === "socks5") && (
            <>
              <Row title={t("Address")}>
                <TextField value={s.proxy.address} onCommit={(v) => save({ proxy: { address: v } })} label={t("Proxy address")} mono placeholder="127.0.0.1:8080" />
              </Row>
              <Row title={t("User name")}>
                <TextField value={s.proxy.username} onCommit={(v) => save({ proxy: { username: v } })} label={t("Proxy user name")} />
              </Row>
              <Row title={t("Password")}>
                <TextField value={s.proxy.password} onCommit={(v) => save({ proxy: { password: v } })} label={t("Proxy password")} type="password" />
              </Row>
              <Row title={t("Bypass for")} hint={t("Hosts that connect directly")} align="start">
                <ListField value={s.proxy.bypass} onCommit={(v) => save({ proxy: { bypass: v } })} label={t("Proxy bypass")} placeholder="localhost, *.lan" rows={2} />
              </Row>
            </>
          )}
        </Group>
      );
    case "speed":
      return <SpeedQueues s={s} />;
    case "capture":
      return (
        <>
          <Group title={t("Browser capture")}>
            <Toggle title={t("Take over downloads from the browser")} value={s.capture.enabled} onChange={(v) => save({ capture: { enabled: v } })} />
            <Row title={t("Skip with key")} hint={t("Hold this key while clicking to let the browser download instead")}>
              <Segmented
                size="sm"
                label={t("Bypass key")}
                value={s.capture.bypassKey}
                onChange={(v) => save({ capture: { bypassKey: v } })}
                options={[
                  { value: "alt", label: "Alt" },
                  { value: "ctrl", label: "Ctrl" },
                  { value: "shift", label: "Shift" },
                  { value: "none", label: t("None") },
                ]}
              />
            </Row>
            <Row title={t("Ignore files smaller than")}>
              <NumberField value={s.capture.minSizeKb} min={0} max={10_000_000} suffix="KB" label={t("Minimum size")} onCommit={(v) => save({ capture: { minSizeKb: v } })} width={120} />
            </Row>
          </Group>
          <Group title={t("What to capture")}>
            <Row title={t("File extensions")} align="start">
              <ListField value={s.capture.extensions} onCommit={(v) => save({ capture: { extensions: v } })} label={t("Captured extensions")} rows={3} />
            </Row>
            <Row title={t("MIME types")} align="start">
              <ListField value={s.capture.mimeTypes} onCommit={(v) => save({ capture: { mimeTypes: v } })} label={t("Captured MIME types")} rows={2} />
            </Row>
            <Row title={t("Never capture from")} hint={t("Wildcards allowed")} align="start">
              <ListField value={s.capture.excludedSites} onCommit={(v) => save({ capture: { excludedSites: v } })} label={t("Excluded sites")} rows={2} placeholder="*.example.com" />
            </Row>
          </Group>
          <Group title={t("Video button")}>
            <Toggle title={t("Show “Download video” on web pages")} value={s.capture.videoButton} onChange={(v) => save({ capture: { videoButton: v } })} />
            <Row title={t("Only for videos longer than")}>
              <NumberField value={s.capture.videoMinDurationSecs} min={0} max={36000} suffix="s" label={t("Minimum video duration")} onCommit={(v) => save({ capture: { videoMinDurationSecs: v } })} width={100} />
            </Row>
          </Group>
        </>
      );
    case "categories":
      return <Categories />;
    case "browser":
      return <BrowserIntegration />;
    case "telegram":
      return <TelegramIntegration />;
    case "video":
      return <Video s={s} />;
    case "scheduler":
      return <SchedulerShortcut />;
    case "sounds":
      return (
        <>
          <Group title={t("Notifications")}>
            <Toggle title={t("System notifications")} hint={t("When a download starts, finishes or fails while xr11 is in the background")} value={s.general.notifications} onChange={(v) => save({ general: { notifications: v } })} />
          </Group>
          <Group title={t("Sounds")}>
            <Toggle title={t("Play sounds")} value={s.sounds.enabled} onChange={(v) => save({ sounds: { enabled: v } })} />
            <Toggle title={t("Download complete")} value={s.sounds.onComplete} onChange={(v) => save({ sounds: { onComplete: v } })} />
            <Row title={t("Download complete sound")} hint={t("Plays when you pick one")}>
              <Select
                label={t("Download complete sound")}
                value={s.sounds.completeSound === "prism" ? "xr11" : COMPLETE_SOUNDS.some((c) => c.id === s.sounds.completeSound) ? s.sounds.completeSound : "classic"}
                onChange={(v) => {
                  save({ sounds: { completeSound: v } });
                  playSound("complete", v);
                }}
                options={COMPLETE_SOUNDS.map((c) => ({ value: c.id, label: t(c.name) }))}
              />
            </Row>
            <Toggle title={t("Download failed")} value={s.sounds.onFailed} onChange={(v) => save({ sounds: { onFailed: v } })} />
            <Toggle title={t("Queue finished")} value={s.sounds.onQueueDone} onChange={(v) => save({ sounds: { onQueueDone: v } })} />
            <Row title={t("Volume")}>
              <div className="inline">
                <Slider value={s.sounds.volume} label={t("Volume")} onChange={(v) => save({ sounds: { volume: v } })} />
                <button type="button" className="btn btn--sm" onClick={() => playSound("complete")}>
                  <Icon name="sound" size={14} /> {t("Test")}
                </button>
              </div>
            </Row>
          </Group>
        </>
      );
    case "security":
      return (
        <Group title={t("Scan finished downloads")}>
          <Toggle title={t("Scan with an antivirus")} value={s.antivirus.enabled} onChange={(v) => save({ antivirus: { enabled: v } })} />
          <Row title={t("Scanner")}>
            <Select
              label={t("Scanner")}
              value={s.antivirus.kind}
              onChange={(v) => save({ antivirus: { kind: v } })}
              options={[
                { value: "auto", label: t("Automatic") },
                { value: "defender", label: "Microsoft Defender" },
                { value: "clamav", label: "ClamAV" },
                { value: "custom", label: t("Custom command") },
              ]}
              width={200}
            />
          </Row>
          {s.antivirus.kind === "custom" && (
            <>
              <Row title={t("Program")}>
                <div className="withbtn">
                  <TextField value={s.antivirus.command} onCommit={(v) => save({ antivirus: { command: v } })} label={t("Scanner program")} mono />
                  <button type="button" className="btn" onClick={() => void pickFile([{ name: t("Programs"), extensions: ["exe", "cmd", "bat", "sh"] }]).then((p) => p && save({ antivirus: { command: p } }))}>
                    {t("Browse…")}
                  </button>
                </div>
              </Row>
              <Row title={t("Arguments")} hint={t("[FILE] is replaced by the downloaded file path")}>
                <TextField value={s.antivirus.args} onCommit={(v) => save({ antivirus: { args: v } })} label={t("Scanner arguments")} mono placeholder='"[FILE]"' />
              </Row>
            </>
          )}
          <ScannerStatusRow kind={s.antivirus.kind} command={s.antivirus.command} />
          <Row title={t("Only these extensions")} hint={t("Empty = scan every file")} align="start">
            <ListField value={s.antivirus.extensions} onCommit={(v) => save({ antivirus: { extensions: v } })} label={t("Scanned extensions")} rows={2} placeholder="exe, msi, zip" />
          </Row>
        </Group>
      );
    case "advanced":
      return <Advanced s={s} />;
    case "automation":
      return <Automation s={s} />;
    case "shortcuts":
      return <Shortcuts />;
    case "about":
      return <About />;
    default:
      return null;
  }
}

function TelegramIntegration() {
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [apiId, setApiId] = useState("");
  const [apiHash, setApiHash] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [codeRequested, setCodeRequested] = useState(false);
  const [link, setLink] = useState("");
  const [progress, setProgress] = useState<TelegramProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = async () => setStatus(await api.telegramStatus());
  useEffect(() => {
    let alive = true;
    void api.telegramStatus().then((next) => alive && setStatus(next), (reason) => alive && setError(String(reason)));
    return () => { alive = false; };
  }, []);

  const run = async (action: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setError("");
    try {
      await action();
      after?.();
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveCredentials = () => {
    const parsed = Number(apiId.trim());
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      setError(t("Enter the numeric API ID from my.telegram.org/apps."));
      return;
    }
    void run(() => api.telegramConfigure(parsed, apiHash), () => setApiHash(""));
  };

  const download = async () => {
    setBusy(true);
    setError("");
    setProgress({ downloaded: 0, size: null });
    const stop = await onAppEvent<TelegramProgress>("telegram-progress", setProgress);
    try {
      await api.telegramDownloadMessage(link.trim());
      setLink("");
      setProgress(null);
      toast(t("Telegram attachment added to downloads"), { kind: "success" });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setProgress(null);
    } finally {
      stop();
      setBusy(false);
    }
  };

  return (
    <>
      <p className="lead">{t("Download attachments from Telegram message links. Your account and downloads stay on this device; xr11 does not send them to a cloud service.")}</p>
      <Group title={t("Telegram account")}>
        {!status?.configured && (
          <>
            <p className="hint">{t("Enter your Telegram API ID and API hash from my.telegram.org/apps. xr11 keeps these in your system credential store.")}</p>
            <Row title={t("API ID")}>
              <TextField value={apiId} onChange={setApiId} label={t("Telegram API ID")} placeholder={t("Numeric API ID")} mono />
            </Row>
            <Row title={t("API hash")}>
              <TextField value={apiHash} onChange={setApiHash} type="password" label={t("Telegram API hash")} placeholder={t("32-character API hash")} mono />
            </Row>
            <Row title={t("Save credentials")}>
              <button type="button" className="btn btn--primary" disabled={busy || !apiId.trim() || !apiHash.trim()} onClick={saveCredentials}>
                {busy ? t("Saving…") : t("Save credentials")}
              </button>
            </Row>
          </>
        )}
        {status?.configured && !status.authorized && !needsPassword && (
          <>
            <p className="hint">{t("Sign in with the phone number on your Telegram account. Telegram sends the login code to an official Telegram app or by SMS.")}</p>
            <Row title={t("Phone number")}>
              <TextField value={phone} onChange={setPhone} label={t("Telegram phone number")} placeholder={t("Include country code, e.g. +1…")} />
            </Row>
            <Row title={t("Send login code")}>
              <button type="button" className="btn btn--primary" disabled={busy || !phone.trim()} onClick={() => void run(() => api.telegramRequestCode(phone), () => { setCode(""); setCodeRequested(true); })}>
                {busy ? t("Sending…") : t("Send code")}
              </button>
            </Row>
          </>
        )}
        {status?.configured && !status.authorized && !needsPassword && codeRequested && (
          <Row title={t("Login code")}>
            <TextField value={code} onChange={setCode} label={t("Telegram login code")} placeholder={t("Enter the code Telegram sent")} />
            <button type="button" className="btn" disabled={busy || !code.trim()} onClick={() => void run(async () => {
              const passwordRequired = await api.telegramSignInCode(code);
              setNeedsPassword(passwordRequired);
              if (!passwordRequired) {
                setCode("");
                setCodeRequested(false);
              }
            })}>{t("Continue")}</button>
          </Row>
        )}
        {status?.configured && needsPassword && (
          <Row title={t("Two-step verification password")}>
            <TextField value={password} onChange={setPassword} type="password" label={t("Telegram two-step verification password")} />
            <button type="button" className="btn btn--primary" disabled={busy || !password} onClick={() => void run(() => api.telegramSignInPassword(password), () => { setPassword(""); setNeedsPassword(false); })}>{t("Sign in")}</button>
          </Row>
        )}
        {status?.authorized && (
          <>
            <Row title={t("Connected account")} hint={status.accountPhone ?? undefined}>
              <strong>{status.accountName || t("Telegram account")}</strong>
            </Row>
            <Row title={t("Account actions")}>
              <button type="button" className="btn" disabled={busy} onClick={() => void run(() => api.telegramSignOut(), () => { setNeedsPassword(false); setCodeRequested(false); })}>{t("Sign out")}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => void run(() => api.telegramForget(), () => { setApiId(""); setApiHash(""); setNeedsPassword(false); setCodeRequested(false); })}>{t("Forget account")}</button>
            </Row>
          </>
        )}
        {error && <p className="hint" role="alert">{error}</p>}
      </Group>
      {status?.authorized && (
        <Group title={t("Download a Telegram attachment")}>
          <p className="hint">{t("Paste a message link you can already open in Telegram. Public messages and private messages available to your signed-in account are supported. Invite links and protected media are not downloaded.")}</p>
          <Row title={t("Message link")}>
            <TextField value={link} onChange={setLink} label={t("Telegram message link")} placeholder="https://t.me/channel/123" />
            <button type="button" className="btn btn--primary" disabled={busy || !link.trim()} onClick={() => void download()}>
              <Icon name="download" size={14} /> {busy ? t("Downloading…") : t("Download attachment")}
            </button>
          </Row>
          {progress && <Row title={t("Download progress")} hint={progress.size == null ? formatBytes(progress.downloaded) : `${formatBytes(progress.downloaded)} / ${formatBytes(progress.size)}`} />}
        </Group>
      )}
      <p className="hint">{t("Telegram API access requires a Telegram account. Login codes and two-step verification passwords are entered only in xr11 and are not saved.")}</p>
    </>
  );
}

function HostProfiles() {
  const [profiles, setProfiles] = useState<HostProfile[] | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void api.hostProfiles().then(
      (next) => alive && setProfiles(next),
      () => {
        if (alive) {
          setProfiles([]);
          setLoadFailed(true);
        }
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  const forget = async (host: string) => {
    setRemoving(host);
    try {
      await api.forgetHostProfile(host);
      setProfiles((current) => current?.filter((profile) => profile.host !== host) ?? []);
    } catch {
      toast(t("Could not remove the saved server limit"), { kind: "error" });
    } finally {
      setRemoving(null);
    }
  };

  return (
    <>
      <p className="lead">{t("When a server refuses extra connections, xr11 remembers the working cap for 24 hours. Future downloads to that host start at or below the cap.")}</p>
      <Group title={t("Learned server limits")}>
      {profiles === null ? (
        <div className="srow"><span className="hint">{t("Checking…")}</span></div>
      ) : loadFailed ? (
        <div className="srow"><span className="hint">{t("Could not load saved server limits")}</span></div>
      ) : profiles.length === 0 ? (
        <div className="srow"><span className="hint">{t("No saved server limits")}</span></div>
      ) : (
        profiles.map((profile) => (
          <div className="srow" key={profile.host}>
            <Icon name="globe" size={18} className="text-tertiary" />
            <div className="srow__txt">
              <div className="srow__t1 ellipsis" title={profile.host}>{profile.host}</div>
              <div className="srow__t2">
                {t("Server allows {count} connections", { count: profile.connections })} · {t("Expires {date}", { date: formatDate(profile.expiresAtMs) })}
              </div>
            </div>
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              aria-label={`${t("Remove")} ${profile.host}`}
              disabled={removing !== null}
              onClick={() => void forget(profile.host)}
            >
              <Icon name="delete" size={14} /> {removing === profile.host ? t("Removing…") : t("Remove")}
            </button>
          </div>
        ))
      )}
      </Group>
    </>
  );
}

// ---- sections with more logic -------------------------------------------------------

const ACCENTS = [
  ["amber", tk("Amber"), "#ffb454", "#9a4d00"],
  ["steel", tk("Blue"), "#0a84ff", "#0066cc"],
  ["graphite", tk("Graphite"), "#c6ccd4", "#2b323a"],
  ["jade", tk("Jade"), "#6fd0aa", "#0a6b50"],
  ["crimson", tk("Crimson"), "#e79aa5", "#9e2e3f"],
] as const;

/** Honesty row: which scanner (if any) the settings resolve to right now. */
function ScannerStatusRow({ kind, command }: { kind: string; command: string }) {
  const [status, setStatus] = useState<{ kind: string; found: boolean; path?: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    void api
      .antivirusStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus(null));
    return () => {
      alive = false;
    };
  }, [kind, command]);
  if (!status) return null;
  return (
    <Row
      title={t("Status")}
      hint={status.found ? status.path ?? undefined : t("No scanner found — install ClamAV or pick a custom command.")}
    >
      <span className={status.found ? "badge badge--success" : "badge badge--warning"}>
        {status.found ? t("Ready") : t("Not found")}
      </span>
    </Row>
  );
}

function Appearance({ s }: { s: Settings }) {
  const light = document.documentElement.dataset.theme === "light";
  const themes = [
    ["light", t("Light"), "pv-light"],
    ["dark", t("Dark"), "pv-dark"],
    ["system", t("Match system"), "pv-sys"],
  ] as const;
  return (
    <>
      <p className="lead">{t("Changes apply instantly. xr11 follows your system theme unless you pick one.")}</p>
      <Group title={t("Theme")}>
        <div className="themes">
          {themes.map(([v, label, cls]) => (
            <button key={v} type="button" className={`tcard${s.appearance.theme === v ? " on" : ""}`} aria-pressed={s.appearance.theme === v} onClick={() => save({ appearance: { theme: v } })}>
              <span className={`tprev ${cls}`}>
                <span className="sb">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="sh">
                  <i className="a" />
                  <i />
                  <i />
                  <i />
                </span>
              </span>
              {label}
            </button>
          ))}
        </div>
      </Group>
      <Group title={t("Accent colour")}>
        <div className="accents">
          {ACCENTS.map(([id, label, dark, lightC]) => {
            const on = (s.appearance.accent || "amber") === id;
            return (
              <button key={id} type="button" className={`sw${on ? " on" : ""}`} aria-pressed={on} style={{ ["--c" as string]: light ? lightC : dark }} onClick={() => save({ appearance: { accent: id } })}>
                <b>{on && <Icon name="check" size={16} strokeWidth={2.5} />}</b>
                {t(label)}
              </button>
            );
          })}
          <p className="accents__note">{t("Accent tints selection, focus rings and progress. Status colours never change.")}</p>
        </div>
      </Group>
      <div className="twocol">
        <Group title={t("Materials & motion")}>
          <Toggle title={t("Liquid glass")} hint={t("Frosted, translucent sidebar & toolbars")} value={!s.appearance.reduceTransparency} onChange={(v) => save({ appearance: { reduceTransparency: !v } })} />
          <Toggle title={t("Window material")} hint={t("Mica / vibrancy behind the window (restart window)")} value={s.appearance.windowMaterial} onChange={(v) => save({ appearance: { windowMaterial: v } })} />
          <Row title={t("Motion")}>
            <Segmented
              size="sm"
              label={t("Motion")}
              value={s.appearance.motion}
              onChange={(v) => save({ appearance: { motion: v } })}
              options={[
                { value: "system", label: t("System") },
                { value: "full", label: t("Full") },
                { value: "reduced", label: t("Reduced") },
              ]}
            />
          </Row>
        </Group>
        <Group title={t("Layout")}>
          <Toggle title={t("Compact view")} hint={t("Just the download list, without the sidebar, details pane and tips")} value={s.appearance.compactView} onChange={(v) => save({ appearance: { compactView: v } })} />
          <Row title={t("Row density")} hint={t("Compact fits ~45% more rows")}>
            <Segmented
              size="sm"
              label={t("Row density")}
              value={s.appearance.density}
              onChange={(v) => save({ appearance: { density: v } })}
              options={[
                { value: "comfortable", label: t("Comfortable") },
                { value: "compact", label: t("Compact") },
              ]}
            />
          </Row>
          <Row title={t("Details pane")} hint={t("Connections, speed and info under the list")}>
            <Switch checked={useUi.getState().bottomOpen && !s.appearance.compactView} disabled={s.appearance.compactView} label={t("Details pane")} onChange={(v) => useUi.getState().setBottom({ bottomOpen: v })} />
          </Row>
        </Group>
      </div>
    </>
  );
}

function SpeedQueues({ s }: { s: Settings }) {
  const queues = useApp((st) => st.queues);
  return (
    <>
      <Group title={t("Global speed limiter")}>
        <Toggle title={t("Limit total download speed")} hint={t("Quick toggle: Ctrl+L or the toolbar")} value={s.downloads.speedLimiterEnabled} onChange={(v) => save({ downloads: { speedLimiterEnabled: v } })} />
        <Row title={t("Limit")}>
          <RateField value={s.downloads.speedLimit} onCommit={(v) => save({ downloads: { speedLimit: v } })} label={t("Speed limit")} width={150} />
        </Row>
      </Group>
      <Group title={t("Queues")}>
        {queues.map((q) => (
          <Row key={q.id} title={displayName(q.name)} hint={`${t("{count} at a time", { count: q.maxConcurrent })} · ${q.schedule.enabled ? scheduleSummary(q) : t("manual start")}${q.running ? ` · ${t("running")}` : ""}`}>
            <button type="button" className="btn btn--sm" onClick={() => useUi.getState().openSheet({ kind: "scheduler", queueId: q.id })}>
              {t("Edit…")}
            </button>
          </Row>
        ))}
      </Group>
    </>
  );
}

function Categories() {
  const cats = useApp((st) => st.categories);
  return (
    <>
      <p className="lead">{t("New downloads are sorted by extension. Built-in categories can be edited but not deleted.")}</p>
      <Group>
        {cats.map((c) => (
          <Row key={c.id} title={<span className="inline"><Icon name={categoryIcon(c)} size={16} /> {displayName(c.name)}</span>} hint={[c.extensions.slice(0, 10).join(" "), c.saveDir].filter(Boolean).join(" · ") || t("No extensions")}>
            <button type="button" className="btn btn--sm" onClick={() => useUi.getState().openDialog({ kind: "category", category: c })}>
              {t("Edit…")}
            </button>
          </Row>
        ))}
      </Group>
      <button type="button" className="btn" onClick={() => useUi.getState().openDialog({ kind: "category" })}>
        <Icon name="plus" size={15} /> {t("New category")}
      </button>
    </>
  );
}

export function useIntegration() {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [dir, setDir] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api.integrationStatus().then(setStatus, () => undefined);
    void api.extensionDir().then(setDir, () => undefined);
  }, []);
  const repair = async () => {
    setBusy(true);
    const r = await attempt(api.repairIntegration(), t("Could not repair the integration"));
    setBusy(false);
    if (r) {
      setStatus(r);
      toast(t("Browser integration repaired"), { kind: "success" });
    }
  };
  return { status, dir, busy, repair };
}

export function IntegrationList({ status }: { status: IntegrationStatus | null }) {
  if (!status) return <p className="hint">{t("Checking…")}</p>;
  return (
    <div className="card">
      {status.browsers.map((b) => {
        const ok = b.registered && b.pointsToThisHost;
        return (
          <div className="srow" key={b.browser}>
            <Icon name="browser" size={18} className={b.installed ? "" : "text-tertiary"} />
            <div className="srow__txt">
              <div className="srow__t1">{b.name ?? b.browser}</div>
              <div className="srow__t2">{!b.installed ? t("Not installed") : ok ? t("Native messaging host registered") : b.registered ? t("Registered for another xr11 copy") : t("Not registered")}</div>
            </div>
            {b.installed && (
              <span className={`badge ${ok ? "badge--success" : "badge--warning"}`}>
                <Icon name={ok ? "status-completed" : "warning"} size={12} strokeWidth={2} />
                {ok ? t("Ready") : t("Needs repair")}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function BrowserIntegration() {
  const { status, busy, repair } = useIntegration();
  const live = useExtensionStatus();
  return (
    <>
      <p className="lead">{t("The xr11 extension hands downloads and videos to this app through a native messaging host.")}</p>
      <div className={`banner ${status?.extensionConnected && !status.extensionOutdated ? "banner--ok" : "banner--warn"}`}>
        <Icon name={status?.extensionConnected && !status.extensionOutdated ? "status-completed" : "warning"} size={18} />
        <div>
          <b>
            {status?.extensionOutdated
              ? t("The browser runs an older extension ({version}, xr11 is {appVersion})", { version: status.extensionVersion ?? "", appVersion: status.appVersion ?? "" })
              : status?.extensionConnected
                ? `${t("Extension connected")}${status.extensionVersion ? ` · ${status.extensionVersion}` : ""}`
                : status?.browsers.some((b) => b.installed && b.registered && b.pointsToThisHost)
                  ? t("Native messaging is ready; waiting for the extension")
                  : t("Extension not seen recently")}
          </b>
          <div className="t-small">
            {status?.extensionOutdated
              ? status.extensionInstallType === "development"
                ? t("This one was added by hand and doesn't update by itself. Click ↻ Reload next to xr11 on the extensions page after a xr11 update.")
                : t("Browsers don't reload an unpacked extension's files by themselves. Click ↻ Reload next to xr11 on the extensions page, or restart the browser; if it stays old, remove it and load it again from the folder below.")
              : status?.lastSeen
                ? t("Last message {date}", { date: formatDate(status.lastSeen) })
                : status?.browsers.some((b) => b.installed && b.registered && b.pointsToThisHost)
                  ? t("Load the xr11 extension below, then open a normal web page. The extensions page itself does not connect.")
                  : t("Repair the native host, install the extension below, then open a normal web page.")}
          </div>
        </div>
        <span className="spacer" />
        {needsRepair(status) && (
          <button type="button" className="btn btn--primary" disabled={busy} onClick={repair}>
            <Icon name="refresh-url" size={15} /> {busy ? t("Repairing…") : t("Repair")}
          </button>
        )}
      </div>
      <div className="group">
        <div className="group__t">{t("Install the extension")}</div>
        <BrowserConnect status={live.status ?? status} connected={live.connected} hideOwnStatus />
      </div>
      <div className="group">
        <div className="group__t">{t("Browsers")}</div>
        <IntegrationList status={status} />
      </div>
    </>
  );
}

function Video({ s }: { s: Settings }) {
  const [tools, setTools] = useState<ToolStatus | null>(null);
  const [busy, setBusy] = useState<"" | "ensure" | "update">("");
  useEffect(() => {
    void api.toolStatus().then(setTools, () => undefined);
  }, []);
  const run = async (kind: "ensure" | "update") => {
    setBusy(kind);
    const r = kind === "ensure" ? await attempt(api.ensureTools(), t("Could not install the tools")) : await attempt(api.updateYtdlp(), t("Could not update yt-dlp"));
    setBusy("");
    if (r) {
      toast(kind === "ensure" ? t("Video tools ready") : t("yt-dlp is up to date"), { kind: "success" });
      void api.toolStatus().then(setTools);
    }
  };
  const tool = (key: keyof ToolStatus, label: string) => {
    const info = tools?.[key];
    return (
      <Row key={key} title={label} hint={info ? `${info.version ?? t("unknown version")} · ${info.source}${info.path ? ` · ${info.path}` : ""}` : t("Checking…")}>
        <span className={`badge ${info && info.source !== "missing" ? "badge--success" : "badge--warning"}`}>{info && info.source !== "missing" ? (info.source === "managed" ? t("Managed") : info.source === "system" ? t("System") : t("Custom")) : t("Missing")}</span>
      </Row>
    );
  };
  return (
    <>
      <Group title={t("Tools")}>
        {tool("ytDlp", "yt-dlp")}
        {tool("ffmpeg", "ffmpeg")}
        {tool("deno", t("Deno (YouTube signatures)"))}
        <Row title={t("Automatic tool downloads")} hint={t("When enabled, missing video tools download from their publishers. Off = install them here manually.")}>
          <Switch checked={s.video.autoInstallTools} label={t("Download missing video tools automatically")} onChange={(v) => save({ video: { autoInstallTools: v } })} />
        </Row>
        <div className="srow srow--actions">
          <button type="button" className="btn" disabled={!!busy} onClick={() => run("ensure")}>
            {busy === "ensure" ? t("Installing…") : t("Install / repair tools")}
          </button>
          <button type="button" className="btn" disabled={!!busy} onClick={() => run("update")}>
            {busy === "update" ? t("Updating…") : t("Update yt-dlp now")}
          </button>
        </div>
      </Group>
      <Group title={t("Defaults")}>
        <Row title={t("Preferred quality")}>
          <Select
            label={t("Preferred quality")}
            value={s.video.preferredHeight}
            onChange={(v) => save({ video: { preferredHeight: v } })}
            options={[2160, 1440, 1080, 720, 480].map((h) => ({ value: h, label: `${h}p` }))}
            width={140}
          />
        </Row>
        <Row title={t("Container")}>
          <Segmented size="sm" label={t("Container")} value={s.video.container} onChange={(v) => save({ video: { container: v } })} options={["mp4", "mkv", "webm"].map((c) => ({ value: c, label: c.toUpperCase() }))} />
        </Row>
        <Row title={t("Audio format")}>
          <Segmented size="sm" label={t("Audio format")} value={s.video.audioFormat} onChange={(v) => save({ video: { audioFormat: v } })} options={["mp3", "m4a", "opus", "flac"].map((c) => ({ value: c, label: c.toUpperCase() }))} />
        </Row>
        <Toggle title={t("Embed subtitles")} value={s.video.embedSubtitles} onChange={(v) => save({ video: { embedSubtitles: v } })} />
        <Row title={t("Subtitle languages")} hint={t("e.g. en.*, cs, all")}>
          <TextField value={s.video.subtitleLangs} onCommit={(v) => save({ video: { subtitleLangs: v } })} label={t("Subtitle languages")} mono />
        </Row>
        <Toggle title={t("Embed thumbnail")} value={s.video.embedThumbnail} onChange={(v) => save({ video: { embedThumbnail: v } })} />
        <Toggle title={t("Embed metadata")} value={s.video.embedMetadata} onChange={(v) => save({ video: { embedMetadata: v } })} />
        <Toggle title={t("Embed chapters")} value={s.video.embedChapters} onChange={(v) => save({ video: { embedChapters: v } })} />
        <Row title="SponsorBlock">
          <Segmented
            size="sm"
            label="SponsorBlock"
            value={s.video.sponsorblock}
            onChange={(v) => save({ video: { sponsorblock: v } })}
            options={[
              { value: "off", label: t("Off") },
              { value: "mark", label: t("Mark chapters") },
              { value: "remove", label: t("Remove") },
            ]}
          />
        </Row>
        <Toggle title={t("Accelerate with xr11’s engine")} hint={t("Multi-connection download of direct formats, then merge with ffmpeg")} value={s.video.accelerate} onChange={(v) => save({ video: { accelerate: v } })} />
        <Row title={t("Cookies from browser")} hint={t("Lets yt-dlp access age-restricted / member videos. On Windows, Chrome and Edge lock their cookies while open: Firefox works best")}>
          <Select
            label={t("Cookies from browser")}
            value={s.video.cookiesFromBrowser}
            onChange={(v) => save({ video: { cookiesFromBrowser: v } })}
            options={["", "chrome", "edge", "firefox", "brave", "opera", "vivaldi"].map((b) => ({ value: b, label: b ? b[0].toUpperCase() + b.slice(1) : t("None") }))}
            width={140}
          />
        </Row>
        <Row title={t("File name template")}>
          <TextField value={s.video.fileTemplate} onCommit={(v) => save({ video: { fileTemplate: v } })} label={t("File name template")} mono />
        </Row>
        <Toggle title={t("Number playlist videos")} hint={t("Starts each file name with the video's position in the playlist: 01 - Title")} value={s.video.numberPlaylistVideos} onChange={(v) => save({ video: { numberPlaylistVideos: v } })} />
      </Group>
      <Group title={t("Custom tool paths")}>
        <Row title="yt-dlp" hint={t("Empty = managed by xr11")}>
          <TextField value={s.video.ytdlpPath} onCommit={(v) => save({ video: { ytdlpPath: v } })} label={t("yt-dlp path")} mono placeholder={t("Managed")} />
        </Row>
        <Row title="ffmpeg" hint={t("Empty = managed / system")}>
          <TextField value={s.video.ffmpegPath} onCommit={(v) => save({ video: { ffmpegPath: v } })} label={t("ffmpeg path")} mono placeholder={t("Managed")} />
        </Row>
        <Row title="gallery-dl" hint={t("Empty = search PATH")}>
          <TextField value={s.video.galleryDlPath} onCommit={(v) => save({ video: { galleryDlPath: v } })} label="gallery-dl path" mono placeholder="gallery-dl" />
        </Row>
      </Group>
    </>
  );
}

function SchedulerShortcut() {
  const queues = useApp((st) => st.queues);
  const [next, setNext] = useState<[string, string | null][]>([]);
  useEffect(() => {
    void api.nextScheduleRuns().then(setNext, () => undefined);
  }, []);
  return (
    <>
      <p className="lead">{t("Queues start, stop and run an action on their own schedule.")}</p>
      <Group>
        {queues.map((q) => (
          <Row key={q.id} title={displayName(q.name)} hint={q.schedule.enabled ? `${scheduleSummary(q)}${next.find(([id]) => id === q.id)?.[1] ? ` · ${t("next {time}", { time: next.find(([id]) => id === q.id)?.[1] ?? "" })}` : ""}` : t("Not scheduled")}>
            <span className={`badge ${q.running ? "badge--accent" : q.schedule.enabled ? "badge--info" : ""}`}>{q.running ? t("Running") : q.schedule.enabled ? t("Scheduled") : t("Manual")}</span>
          </Row>
        ))}
      </Group>
      <button type="button" className="btn btn--primary" onClick={() => useUi.getState().openSheet({ kind: "scheduler" })}>
        <Icon name="scheduler" size={15} /> {t("Open scheduler")}
      </button>
    </>
  );
}

function Advanced({ s }: { s: Settings }) {
  const dataDir = useApp((st) => st.dataDir);
  const date = new Date().toISOString().slice(0, 10);
  const json = [{ name: "JSON", extensions: ["json"] }];
  const exp = async (kind: "list" | "settings" | "diagnostics") => {
    const name = kind === "list" ? `xr11-downloads-${date}.json` : kind === "settings" ? `xr11-settings-${date}.json` : `xr11-diagnostics-${date}.zip`;
    const path = await pickSavePath(name, kind === "diagnostics" ? [{ name: "Zip", extensions: ["zip"] }] : json);
    if (!path) return;
    const job = kind === "list" ? api.exportList(path) : kind === "settings" ? api.exportSettings(path) : api.exportDiagnostics(path);
    if (await attempt(job.then(() => true), t("Export failed"))) toast(t("Exported"), { kind: "success", body: path });
  };
  const imp = async (kind: "list" | "settings") => {
    const path = await pickFile(json);
    if (!path) return;
    if (kind === "list") {
      const n = await attempt(api.importList(path), t("Import failed"));
      if (n !== undefined) toast(t("{count} downloads imported", { count: n }), { kind: "success" });
    } else {
      const st = await attempt(api.importSettings(path), t("Import failed"));
      if (st) {
        useApp.getState().applySettings(st);
        toast(t("Settings imported"), { kind: "success" });
      }
    }
  };
  return (
    <>
      <Group title={t("Backup")}>
        <Row title={t("Download list")} hint={t("All downloads with their state, as JSON")}>
          <div className="inline">
            <button type="button" className="btn btn--sm" onClick={() => exp("list")}>
              <Icon name="export" size={14} /> {t("Export…")}
            </button>
            <button type="button" className="btn btn--sm" onClick={() => imp("list")}>
              <Icon name="import" size={14} /> {t("Import…")}
            </button>
          </div>
        </Row>
        <Row title={t("Settings")}>
          <div className="inline">
            <button type="button" className="btn btn--sm" onClick={() => exp("settings")}>
              <Icon name="export" size={14} /> {t("Export…")}
            </button>
            <button type="button" className="btn btn--sm" onClick={() => imp("settings")}>
              <Icon name="import" size={14} /> {t("Import…")}
            </button>
          </div>
        </Row>
      </Group>
      <Group title={t("Site grabber defaults")}>
        <Row title={t("Link depth")}>
          <NumberField value={s.grabber.defaultDepth} min={0} max={10} label={t("Default depth")} onCommit={(v) => save({ grabber: { defaultDepth: v } })} width={90} />
        </Row>
        <Row title={t("Maximum pages")}>
          <NumberField value={s.grabber.maxPages} min={1} max={100000} label={t("Maximum pages")} onCommit={(v) => save({ grabber: { maxPages: v } })} width={110} />
        </Row>
        <Row title={t("Parallel requests")}>
          <NumberField value={s.grabber.concurrentRequests} min={1} max={32} label={t("Parallel requests")} onCommit={(v) => save({ grabber: { concurrentRequests: v } })} width={90} />
        </Row>
        <Toggle title={t("Respect robots.txt")} value={s.grabber.respectRobots} onChange={(v) => save({ grabber: { respectRobots: v } })} />
      </Group>
      <Group title={t("Troubleshooting")}>
        <Row title={t("Data folder")} hint={dataDir}>
          <button type="button" className="btn btn--sm" onClick={() => void attempt(api.openPath(dataDir))}>
            <Icon name="folder-open" size={14} /> {t("Open")}
          </button>
        </Row>
        <Row title={t("Diagnostics")} hint={t("Logs, settings (passwords removed) and integration status in one zip")}>
          <button type="button" className="btn btn--sm" onClick={() => exp("diagnostics")}>
            <Icon name="export" size={14} /> {t("Export…")}
          </button>
        </Row>
        <Row title={t("Run the welcome guide again")}>
          <button type="button" className="btn btn--sm" onClick={() => save({ onboardingDone: false })}>
            {t("Start")}
          </button>
        </Row>
      </Group>
    </>
  );
}

function CodeRow({ title, hint, code }: { title: string; hint?: string; code: string }) {
  const copy = async () => {
    if (await copyText(code)) toast(t("Copied"), { kind: "success", ms: 2200 });
  };
  return (
    <div className="srow srow--code">
      <div className="srow__txt">
        <div className="srow__t1">{title}</div>
        {hint && <div className="srow__t2">{hint}</div>}
        <div className="codebox">
          <pre className="codebox__text">{code}</pre>
          <button type="button" className="btn btn--sm" onClick={() => void copy()}>
            <Icon name="copy" size={14} /> {t("Copy")}
          </button>
        </div>
      </div>
    </div>
  );
}

function Automation({ s }: { s: Settings }) {
  const [host, setHost] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void api.integrationStatus().then(
      (status) => alive && setHost(status.hostPath ?? null),
      () => undefined,
    );
    return () => { alive = false; };
  }, []);
  const program = host || "prism-native-host";
  const shellProgram = program.includes(" ") ? JSON.stringify(program) : program;
  const config = JSON.stringify({ mcpServers: { xr11: { command: program, args: ["mcp"] } } }, null, 2);
  const examples = [
    `${shellProgram} add https://example.com/file.zip --wait`,
    `${shellProgram} list --status active`,
    `${shellProgram} pause <download-id>`,
    `${shellProgram} limit 2M`,
  ].join("\n");
  return (
    <>
      <p className="lead">{t("Local scripts and MCP clients can control xr11 after you enable access here.")}</p>
      <Group>
        <Toggle
          title={t("Allow local scripts and AI agents")}
          hint={t("They can add, inspect, pause and resume downloads. Removing an item keeps its file on disk.")}
          value={s.automation?.enabled ?? false}
          onChange={(enabled) => save({ automation: { enabled } })}
        />
      </Group>
      <Group title={t("MCP configuration")}>
        <CodeRow title={t("MCP client config")} hint={t("Paste this into an MCP client that supports stdio.")} code={config} />
      </Group>
      <Group title={t("Command line")}>
        <CodeRow title={t("Example commands")} hint={program} code={examples} />
      </Group>
    </>
  );
}

export const SHORTCUTS: [string, string][] = [
  ["Ctrl N", tk("Add URL")],
  ["Ctrl K / Ctrl F", tk("Search")],
  ["Ctrl A", tk("Select all")],
  ["Space", tk("Pause / resume selected")],
  ["Enter", tk("Open finished file / details")],
  ["Delete", tk("Delete selected (Shift: with files)")],
  ["F2", tk("Properties")],
  ["Ctrl C", tk("Copy links of selected")],
  ["Ctrl L", tk("Toggle speed limiter")],
  ["Ctrl Shift P", tk("Command palette")],
  ["Ctrl ,", tk("Settings")],
  ["Ctrl Shift M", tk("Mini window")],
  ["↑ ↓ Home End", tk("Move selection (Shift extends)")],
  ["Esc", tk("Close dialog / clear search")],
];

function Shortcuts() {
  return (
    <Group>
      {SHORTCUTS.map(([k, label]) => (
        <Row key={k} title={t(label)}>
          <span className="kbds">
            {k.split(" / ").map((combo) => (
              <span key={combo} className="kbd-combo">
                {combo.split(" ").map((p) => (
                  <span key={p} className="kbd">
                    {kbd(p)}
                  </span>
                ))}
              </span>
            ))}
          </span>
        </Row>
      ))}
    </Group>
  );
}

function About() {
  const version = useApp((st) => st.version);
  return (
    <div className="about">
      <BrandTile size={72} />
      <h2>xr11</h2>
      <p className="text-secondary">{t("Version {version}", { version })}</p>
      <p className="t-small text-secondary">{t("Maintained by Veda Sarathi V")}</p>
      <div className="inline" style={{ justifyContent: "center" }}>
        <button type="button" className="btn" onClick={() => void checkForUpdates(true)}>
          <Icon name="refresh-url" size={15} /> {t("Check for updates")}
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => useUi.getState().openSheet({ kind: "whatsnew" })}>
          <Icon name="star" size={15} /> {t("What's new")}
        </button>
      </div>
      <p className="lead">{t("Every download, ruled. A fast multi-connection engine, browser capture, video and torrent downloads, queues and a scheduler — in one calm command centre.")}</p>
      <p className="t-small text-tertiary">{t("Inter and JetBrains Mono are used under the SIL Open Font License. yt-dlp, ffmpeg and librqbit are separate projects under their own licenses.")}</p>
    </div>
  );
}
