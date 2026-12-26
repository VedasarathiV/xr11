import { useLayoutEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { FileTile, ProgressBar } from "../components/Visuals";
import { WindowFrame } from "../components/WindowFrame";
import { IconButton } from "../components/IconButton";
import { Icon } from "../design/icons";
import { api, inTauri } from "../lib/api";
import { formatBytes, formatDuration, formatSpeed } from "../lib/format";
import { t } from "../lib/i18n";
import { canPause, canResume, formatPct, progressOf, statusView } from "../lib/present";
import { useApp } from "../lib/store";
import { attempt } from "../lib/ui";
import { miniSnapshot } from "../lib/mini";

/** Always-on-top glass strip with live progress and quick per-download controls. */
export default function MiniWindow() {
  // Subscribe only to stable store references. Deriving a fresh snapshot in the
  // selector makes useSyncExternalStore see a new value on every read and loop.
  const { items, progress } = useApp(useShallow((s) => ({ items: s.items, progress: s.progress })));
  const snapshot = miniSnapshot(Object.values(items).map((item) => ({
    ...item,
    status: progress[item.id]?.status ?? item.status,
  })));
  const speed = useApp((s) => s.aggregate.speed);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const ids = snapshot.ids;
  const id = selectedId && ids.includes(selectedId) ? selectedId : ids[0];
  const selectedIndex = id ? ids.indexOf(id) : 0;
  const itemStatus = id ? progress[id]?.status ?? items[id]?.status : undefined;
  const layoutKey = `${id ?? "idle"}:${itemStatus ?? ""}:${ids.length}:${snapshot.showingCompletion}`;
  const show = () => void attempt(api.showMain());
  useFitHeight(layoutKey);
  const step = (delta: number) => {
    if (ids.length < 2) return;
    const next = (selectedIndex + delta + ids.length) % ids.length;
    setSelectedId(ids[next]);
  };
  return (
    <WindowFrame
      kind="mini"
      className="mini blur-xl"
      title={
        <span className="mini__title">
          <Icon name="arrow-down" size={12} strokeWidth={2.4} className="text-accent" />
          <b className="tnum">{formatSpeed(speed) === "—" ? "0 B/s" : formatSpeed(speed)}</b>
          <span className="text-tertiary">· {snapshot.showingCompletion ? t("Download complete") : t("{count} in progress", { count: snapshot.activeCount })}</span>
          {ids.length > 1 && <span className="mini__switch">
            <button type="button" aria-label={t("Previous download")} onClick={() => step(-1)}><Icon name="chevron-left" size={13} /></button>
            <span className="tnum">{selectedIndex + 1}/{ids.length}</span>
            <button type="button" aria-label={t("Next download")} onClick={() => step(1)}><Icon name="chevron-right" size={13} /></button>
          </span>}
        </span>
      }
      onClose={() => void attempt(api.toggleMini())}
    >
      <div className="mini__list">
        {id ? <MiniRow key={id} id={id} /> : (
          <button type="button" className="mini__idle" onClick={show}>
            <Icon name="status-completed" size={16} className="text-success" /> {t("Nothing downloading — open xr11")}
          </button>
        )}
      </div>
    </WindowFrame>
  );
}

function MiniRow({ id }: { id: string }) {
  const item = useApp((s) => s.items[id]);
  const progress = useApp((s) => s.progress[id]);
  const settings = useApp((s) => s.settings);
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (!item) return null;
  const p = progressOf(item, progress);
  const sv = statusView(item, progress);
  const status = progress?.status ?? item.status;
  if (status === "completed") {
    return <div className="mini__complete">
      <div className="mini__complete-head">
        <FileTile item={item} size={20} thumbWidth={28} />
        <span className="ellipsis" title={item.fileName}>{item.fileName}</span>
        <b className="tnum">100%</b>
      </div>
      <div className="mini__complete-meta tnum">{formatBytes(item.size ?? item.downloaded)} · {t("Completed")}</div>
      <div className="mini__complete-actions">
        <button type="button" className="btn btn--primary btn--sm" onClick={() => void attempt(api.openItem(id), t("Could not open the file"))}>
          <Icon name="open-file" size={13} /> {t("Open")}
        </button>
        <button type="button" className="btn btn--sm" onClick={() => void attempt(api.revealItem(id), t("Could not open the folder"))}>
          <Icon name="folder-open" size={13} /> {t("Show in folder")}
        </button>
      </div>
    </div>;
  }
  const removeLabel = settings?.general.useTrash ? t("Move to trash") : t("Remove");
  const remove = () => void attempt(api.deleteItems([id], false, false), t("Could not cancel"));
  return <div className="mini__entry">
    <button type="button" className="mini__row" onClick={() => void attempt(api.openDetails(id), t("Could not open download details"))} data-tip={sv.detail} aria-label={t("Download details") + `: ${item.fileName}`}>
      <span className="mini__r1">
        <FileTile item={item} size={20} thumbWidth={28} />
        <span className="ellipsis">{item.fileName}</span>
        <b className="tnum">{formatPct(p.pct)}</b>
      </span>
      <ProgressBar value={p.fraction} state={sv.bar} size="thin" label={t("{name} progress", { name: item.fileName })} />
      <span className="mini__r2 tnum">
        {progress?.speed ? `${formatSpeed(progress.speed)} · ${t("{time} left", { time: formatDuration(progress.etaSecs) })}` : sv.label}
      </span>
    </button>
    <div className="mini__actions">
      {canPause(status) ? (
        <IconButton variant="button" className="mini__action btn--sm" icon="pause" size={14} label={t("Pause")} onClick={() => void attempt(api.pauseItems([id]), t("Could not pause"))} />
      ) : canResume(status) ? (
        <IconButton variant="button" className="mini__action btn--sm" icon="resume" size={14} label={status === "failed" ? t("Retry") : t("Resume")} onClick={() => void attempt(api.startItems([id]), t("Could not resume"))} />
      ) : null}
      {confirmRemove ? <>
        <button type="button" className="btn btn--sm btn--danger mini__confirm-action" onClick={remove}>{removeLabel}</button>
        <IconButton variant="button" className="mini__action btn--sm" icon="close" size={13} label={t("Cancel")} onClick={() => setConfirmRemove(false)} />
      </> : (
        <IconButton variant="button" className="mini__action btn--sm mini__remove" icon="trash" size={14} label={removeLabel} onClick={() => settings?.general.confirmDelete ? setConfirmRemove(true) : remove()} />
      )}
    </div>
    {confirmRemove && <div className="mini__confirm-note">{settings?.general.useTrash ? t("Move to trash?") : t("Remove this download?")}</div>}
  </div>;
}

/** Keep the always-on-top panel compact as its selected download changes. */
function useFitHeight(layoutKey: string) {
  useLayoutEffect(() => {
    if (!inTauri) return;
    const title = document.querySelector<HTMLElement>(".mini .wtitle");
    const list = document.querySelector<HTMLElement>(".mini__list");
    if (!title || !list) return;
    let disposed = false;
    let scheduled = false;
    const fit = () => {
      if (scheduled || disposed) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        if (disposed) return;
        const listStyle = getComputedStyle(list);
        const height = Math.ceil(title.offsetHeight + list.scrollHeight + parseFloat(listStyle.marginTop) + parseFloat(listStyle.marginBottom) + 2);
        void (async () => {
          const { getCurrentWindow, LogicalSize } = await import("@tauri-apps/api/window");
          const win = getCurrentWindow();
          const [scale, size] = await Promise.all([win.scaleFactor(), win.outerSize()]);
          const target = Math.round(height * scale);
          if (!disposed && Math.abs(target - size.height) >= 2) {
            await win.setSize(new LogicalSize(size.width / scale, height));
          }
        })().catch(() => undefined);
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(title);
    observer.observe(list);
    fit();
    return () => {
      disposed = true;
      observer.disconnect();
    };
  }, [layoutKey]);
}
