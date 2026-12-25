import { useEffect, useState } from "react";
import { TextField } from "../components/Controls";
import { LogoMark } from "../components/LogoMark";
import { WindowFrame } from "../components/WindowFrame";
import { Icon } from "../design/icons";
import { api, onAppEvent, type TelegramProgress } from "../lib/api";
import { formatBytes } from "../lib/format";
import { t } from "../lib/i18n";
import { extractUrls, isInstagramPhotoPost, isTelegramMessageLink, isTelegramPrivateLink, isTorrentLink, looksLikeUrl, looksLikeVideoPage } from "../lib/present";
import { hexEncode } from "../lib/route";
import { readClipboardText, win } from "../lib/win";

export default function AddUrlWindow() {
  const [url, setUrl] = useState("");
  const [clipboardUrls, setClipboardUrls] = useState<string[]>([]);
  const [auth, setAuth] = useState(false);
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [token, setToken] = useState("");
  const [cookies, setCookies] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [telegramProgress, setTelegramProgress] = useState<TelegramProgress | null>(null);

  useEffect(() => {
    void readClipboardText().then((text) => {
      const urls = extractUrls(text);
      if (urls.length === 1) setUrl((cur) => cur || urls[0]!);
      else if (urls.length > 1) {
        setClipboardUrls(urls);
        setUrl((cur) => cur || urls[0]!);
      }
    });
  }, []);

  const telegramMessage = isTelegramMessageLink(url);
  const valid = looksLikeUrl(url) || /^ftps?:\/\//i.test(url.trim()) || telegramMessage;
  const torrent = isTorrentLink(url);
  const gallery = !torrent && isInstagramPhotoPost(url);
  const video = !torrent && looksLikeVideoPage(url);
  const privateTelegram = !torrent && !telegramMessage && isTelegramPrivateLink(url);
  const canPreviewImages = valid && !torrent && !gallery && !privateTelegram && !telegramMessage && /^https?:\/\//i.test(url.trim());

  const submit = async () => {
    if (!valid || privateTelegram || busy) return;
    setBusy(true);
    setError("");
    let stopProgress: (() => void) | undefined;
    try {
      if (telegramMessage) {
        stopProgress = await onAppEvent<TelegramProgress>("telegram-progress", setTelegramProgress);
        await api.telegramDownloadMessage(url.trim());
      }
      else if (torrent) await api.openWindow("torrent", hexEncode(url.trim()));
      else if (gallery) await api.openWindow("gallery", hexEncode(url.trim()));
      else
        await api.addUrl({
          url: url.trim(),
          username: auth && user.trim() ? user : undefined,
          password: auth && user.trim() ? pass : undefined,
          token: auth && token.trim() ? token.trim() : undefined,
          cookies: auth && cookies.trim() ? cookies.trim() : undefined,
        });
      await win.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      stopProgress?.();
      setBusy(false);
      setTelegramProgress(null);
    }
  };

  const previewImages = async () => {
    if (!canPreviewImages || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.openWindow("gallery", hexEncode(url.trim()));
      await win.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submitClipboardBatch = async () => {
    if (clipboardUrls.length < 2 || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.batchFromText(clipboardUrls.join("\n"));
      await win.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WindowFrame kind="addurl" title={t("Add URL")} icon={<LogoMark size={18} glass="steel" />} className="addurl">
      <div className="wbody">
        <div className="field">
          <span className="field__label">{t("Address")}</span>
          <TextField
            value={url}
            onChange={(v) => {
              setUrl(v);
              setError("");
            }}
            label={t("Download address")}
            icon={torrent ? "magnet" : "link"}
            mono
            autoFocus
            placeholder={t("https://… , ftp://… or magnet:?…")}
            invalid={!!error}
            onEnter={submit}
          />
          <span className={`field__hint${error ? " text-danger" : ""}`} aria-live="polite">
            {error || (telegramProgress ? telegramProgress.size == null ? formatBytes(telegramProgress.downloaded) : `${formatBytes(telegramProgress.downloaded)} / ${formatBytes(telegramProgress.size)}` : telegramMessage ? t("Telegram message link — xr11 downloads its attachment using your signed-in local Telegram account.") : privateTelegram ? t("Telegram invite links do not identify an attachment. Paste a message link instead.") : torrent ? t("Torrent — you will choose the files next.") : gallery ? t("Instagram photo post — preview images next.") : video ? t("Video page — the quality picker opens next.") : t("xr11 checks the address and shows the Download File dialog."))}
          </span>
        </div>
        <button type="button" className="disclose" aria-expanded={auth} onClick={() => setAuth(!auth)}>
          <Icon name={auth ? "chevron-down" : "chevron-right"} size={12} strokeWidth={2.2} /> {t("Use a user name and password")}
        </button>
        {auth && (
          <>
            <div className="row2">
              <TextField value={user} onChange={setUser} label={t("User name")} placeholder={t("User name")} icon="user" />
              <TextField value={pass} onChange={setPass} label={t("Password")} placeholder={t("Password")} type="password" icon="key" onEnter={submit} />
            </div>
            <div className="field">
              <TextField value={token} onChange={setToken} label={t("Access token")} placeholder={t("Bearer token (Kaggle, ModelScope, private files)")} type="password" icon="key" mono onEnter={submit} />
            </div>
            <div className="field">
              <TextField value={cookies} onChange={setCookies} label={t("Cookies")} placeholder={t("Cookie header from the browser (private downloads)")} icon="browser" mono onEnter={submit} />
            </div>
          </>
        )}
      </div>
      <footer className="dialog__footer">
        {clipboardUrls.length > 1 && (
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void submitClipboardBatch()}>
            {t("Add all {count} links", { count: clipboardUrls.length })}
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn btn--ghost" onClick={() => void win.close()}>
          {t("Cancel")}
        </button>
        {canPreviewImages && (
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void previewImages()}>
            <Icon name="file-image" size={14} /> {t("Images")}
          </button>
        )}
        <button type="button" className="btn btn--primary btn--download" disabled={!valid || privateTelegram || busy} onClick={submit}>
          <Icon name={busy ? "clock" : "download"} size={15} />
          {busy ? telegramMessage ? t("Downloading…") : t("Checking…") : telegramMessage ? t("Download attachment") : torrent ? t("Choose files") : gallery ? t("Images") : video ? t("Download video") : t("Download file")}
        </button>
      </footer>
    </WindowFrame>
  );
}
