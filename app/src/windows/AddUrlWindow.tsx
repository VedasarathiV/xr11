import { useEffect, useState } from "react";
import { TextField } from "../components/Controls";
import { LogoMark } from "../components/LogoMark";
import { WindowFrame } from "../components/WindowFrame";
import { Icon } from "../design/icons";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { isTorrentLink, looksLikeUrl, looksLikeVideoPage } from "../lib/present";
import { hexEncode } from "../lib/route";
import { readClipboardText, win } from "../lib/win";

export default function AddUrlWindow() {
  const [url, setUrl] = useState("");
  const [auth, setAuth] = useState(false);
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [token, setToken] = useState("");
  const [cookies, setCookies] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void readClipboardText().then((text) => {
      const v = text.trim();
      if (looksLikeUrl(v)) setUrl((cur) => cur || v);
    });
  }, []);

  const valid = looksLikeUrl(url) || /^ftps?:\/\//i.test(url.trim());
  const torrent = isTorrentLink(url);
  const video = !torrent && looksLikeVideoPage(url);

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      if (torrent) await api.openWindow("torrent", hexEncode(url.trim()));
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
          <span className={`field__hint${error ? " text-danger" : ""}`}>
            {error || (torrent ? t("Torrent — you will choose the files next.") : video ? t("Video page — the quality picker opens next.") : t("xr11 checks the address and shows the Download File dialog."))}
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
        <span className="spacer" />
        <button type="button" className="btn btn--ghost" onClick={() => void win.close()}>
          {t("Cancel")}
        </button>
        <button type="button" className="btn btn--primary" disabled={!valid || busy} onClick={submit}>
          {busy ? t("Checking…") : t("Continue")}
        </button>
      </footer>
    </WindowFrame>
  );
}
