import { useEffect, useMemo, useState } from "react";
import { WindowFrame } from "../components/WindowFrame";
import { Icon } from "../design/icons";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import type { GalleryImage, GalleryPreview } from "../lib/types";
import { hexDecode } from "../lib/route";
import { pickFolder, win } from "../lib/win";

export default function GalleryWindow({ id }: { id: string }) {
  const pageUrl = useMemo(() => hexDecode(id), [id]);
  const [preview, setPreview] = useState<GalleryPreview | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [unavailablePreviews, setUnavailablePreviews] = useState<Set<number>>(new Set());
  const [dir, setDir] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [probeAttempt, setProbeAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void api.probeGallery(pageUrl).then(
      (result) => {
        if (!cancelled) {
          setPreview(result);
          setUnavailablePreviews(new Set());
          setSelected(new Set(result.images.map((image) => image.index)));
        }
      },
      (reason) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [pageUrl, probeAttempt]);

  const images = preview?.images ?? [];
  const allSelected = images.length > 0 && images.every((image) => selected.has(image.index));
  const toggle = (image: GalleryImage) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(image.index)) next.delete(image.index);
      else next.add(image.index);
      return next;
    });
  };

  const download = async () => {
    if (!preview || selected.size === 0 || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.confirmGallery({
        pageUrl: preview.pageUrl,
        images: images.filter((image) => selected.has(image.index)).map(({ index, url }) => ({ index, url })),
        saveDir: dir || undefined,
        mode: { type: "now" },
      });
      await win.close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };

  const retryProbe = () => {
    setError("");
    setPreview(null);
    setSelected(new Set());
    setUnavailablePreviews(new Set());
    setProbeAttempt((attempt) => attempt + 1);
  };

  return (
    <WindowFrame kind="gallery" title={t("Images")} icon={<Icon name="file-image" size={17} className="text-accent" />} className="gallery">
      <div className="wbody gallery__body">
        <div className="gallery__summary">
          <div className="gallery__title">
            <b>{preview?.title ?? t("Reading the list of files…")}</b>
            {preview && <small>{t("{count} files", { count: images.length })}</small>}
          </div>
          <span className="spacer" />
          <button type="button" className="btn btn--ghost btn--sm" disabled={!images.length} onClick={() => setSelected(allSelected ? new Set() : new Set(images.map((image) => image.index)))}>
            {allSelected ? t("Deselect all") : t("Select all")}
          </button>
        </div>

        {error ? (
          <div className="gallery__error" role="alert">
            <Icon name="warning" size={17} />
            <span>{error}</span>
            <button type="button" className="btn btn--sm btn--ghost" onClick={retryProbe}>
              <Icon name="retry" size={14} /> {t("Retry")}
            </button>
          </div>
        ) : !preview ? (
          <div className="gallery__loading"><Icon name="retry" size={15} className="anim-spin" /> {t("Reading the list of files…")}</div>
        ) : (
          <>
            {preview.partial && <div className="gallery__warning" role="status"><Icon name="warning" size={15} /><span>{t("Some images could not be read; the available ones are listed below.")}</span></div>}
            <div className="gallery__grid" aria-label={t("Images")}>
              {images.map((image) => (
                <div
                  role="checkbox"
                  tabIndex={0}
                  aria-label={t("Select {name}", { name: image.fileName })}
                  aria-checked={selected.has(image.index)}
                  key={image.index}
                  className={`gallery__tile${selected.has(image.index) ? " is-selected" : ""}`}
                  onClick={() => toggle(image)}
                  onKeyDown={(event) => {
                    if (event.key === " " || event.key === "Enter") {
                      event.preventDefault();
                      toggle(image);
                    }
                  }}
                >
                  <span className="gallery__thumb">
                    {unavailablePreviews.has(image.index) ? (
                      <span className="gallery__thumb-fallback">
                        <Icon name="file-image" size={22} aria-hidden="true" />
                        <small>{t("Preview unavailable")}</small>
                        <button
                          type="button"
                          className="gallery__thumb-retry"
                          aria-label={t("Retry preview")}
                          data-tip={t("Retry preview")}
                          onClick={(event) => {
                            event.stopPropagation();
                            setUnavailablePreviews((current) => {
                              const next = new Set(current);
                              next.delete(image.index);
                              return next;
                            });
                          }}
                          onKeyDown={(event) => event.stopPropagation()}
                        >
                          <Icon name="retry" size={12} /> {t("Retry preview")}
                        </button>
                      </span>
                    ) : (
                      <img
                        src={image.url}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() => setUnavailablePreviews((current) => new Set(current).add(image.index))}
                      />
                    )}
                    <span className="gallery__check" aria-hidden="true">{selected.has(image.index) && <Icon name="check" size={14} strokeWidth={2.5} />}</span>
                  </span>
                  <span className="gallery__name">{image.fileName}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      <footer className="dialog__footer">
        <span className="gallery__count">{preview ? t("{count} of {total} selected", { count: selected.size, total: images.length }) : ""}</span>
        <span className="spacer" />
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void win.close()}>{t("Cancel")}</button>
        <button type="button" className="btn btn--ghost" disabled={!preview || busy} onClick={async () => setDir((await pickFolder(dir || undefined)) ?? dir)}>
          <Icon name="folder" size={14} /> {dir ? t("Folder") : t("Choose folder")}
        </button>
        <button type="button" className="btn btn--primary" disabled={!preview || selected.size === 0 || busy} onClick={() => void download()}>
          {busy ? t("Adding…") : t("Download selected")}
        </button>
      </footer>
    </WindowFrame>
  );
}
