import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FileTile } from "../components/Visuals";
import { Icon } from "../design/icons";
import { actions } from "../lib/actions";
import { api, inTauri } from "../lib/api";
import { formatBytes, formatDate, hostOf } from "../lib/format";
import { t } from "../lib/i18n";
import { useApp } from "../lib/store";
import { itemMenu } from "./itemMenu";
import { openMenuAt } from "../components/MenuHost";
import type { DownloadItem } from "../lib/types";

type MediaType = "all" | "images" | "video" | "music";
type DateFilter = "all" | "month" | "year";

const MEDIA_TYPES: Array<{ id: MediaType; label: string }> = [
  { id: "all", label: "All" },
  { id: "images", label: "Images" },
  { id: "video", label: "Video" },
  { id: "music", label: "Audio" },
];

export function MediaLibraryView() {
  const allItems = useApp((state) => state.items);
  const [type, setType] = useState<MediaType>("all");
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [source, setSource] = useState("all");
  const search = useApp((state) => state.search);
  const base = useMemo(
    () => Object.values(allItems)
      .filter((item) => !item.trashed && item.status === "completed" && ["images", "video", "music"].includes(item.category))
      .sort((a, b) => (b.finishedAt ?? b.addedAt) - (a.finishedAt ?? a.addedAt)),
    [allItems],
  );
  const sources = useMemo(() => [...new Set(base.map((item) => hostOf(item.url) || "unknown"))].sort((a, b) => a.localeCompare(b)), [base]);
  const items = useMemo(() => {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const yearStart = new Date(now.getFullYear(), 0, 1).getTime();
    const cutoff = dateFilter === "month" ? monthStart : dateFilter === "year" ? yearStart : 0;
    const query = search.trim().toLocaleLowerCase();
    return base.filter((item) => {
      if (type !== "all" && item.category !== type) return false;
      if (cutoff && (item.finishedAt ?? item.addedAt) < cutoff) return false;
      if (source !== "all" && (hostOf(item.url) || "unknown") !== source) return false;
      if (query && !item.fileName.toLocaleLowerCase().includes(query) && !item.url.toLocaleLowerCase().includes(query) && !item.description.toLocaleLowerCase().includes(query)) return false;
      return true;
    });
  }, [base, dateFilter, search, source, type]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(3);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const measure = () => setColumns(Math.max(1, Math.floor((element.clientWidth + 12) / 184)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const rowCount = Math.ceil(items.length / columns);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 224,
    overscan: 2,
  });

  if (!base.length) {
    return (
      <div className="ml-empty">
        <span className="ml-empty__icon"><Icon name="grid" size={24} /></span>
        <h2>{t("No media yet")}</h2>
        <p>{t("Completed images, videos, and audio will appear here.")}</p>
        <button type="button" className="btn" onClick={actions.openAddUrl}><Icon name="plus" size={14} /> {t("Add URL")}</button>
      </div>
    );
  }

  return (
    <section className="mlibrary" aria-label={t("Media library")}>
      <div className="mlibrary__filters">
        <div className="chips" role="group" aria-label={t("Media type")}>
          {MEDIA_TYPES.map((option) => (
            <button key={option.id} type="button" className={`chip${type === option.id ? " on" : ""}`} aria-pressed={type === option.id} onClick={() => setType(option.id)}>
              {t(option.label)}
            </button>
          ))}
        </div>
        <label className="input mlibrary__select">
          <Icon name="calendar" size={14} />
          <select aria-label={t("Date completed")} value={dateFilter} onChange={(event) => setDateFilter(event.target.value as DateFilter)}>
            <option value="all">{t("Any time")}</option>
            <option value="month">{t("This month")}</option>
            <option value="year">{t("This year")}</option>
          </select>
        </label>
        <label className="input mlibrary__select">
          <Icon name="globe" size={14} />
          <select aria-label={t("Source")} value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="all">{t("All sources")}</option>
            {sources.map((host) => <option key={host} value={host}>{host === "unknown" ? t("Unknown source") : host}</option>)}
          </select>
        </label>
        <span className="spacer" />
        <span className="mlibrary__count">{t("{count} items", { count: items.length })}</span>
      </div>
      {items.length ? (
        <div className="mlibrary__scroll" ref={scrollRef}>
          <div className="mlibrary__rows" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((row) => {
              const rowItems = items.slice(row.index * columns, (row.index + 1) * columns);
              return (
                <div
                  key={row.key}
                  ref={virtualizer.measureElement}
                  data-index={row.index}
                  className="mlibrary__row"
                  style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, transform: `translateY(${row.start}px)` }}
                >
                  {rowItems.map((item) => <MediaCard key={item.id} item={item} />)}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="mlibrary__empty-filter">
          <Icon name="search" size={20} />
          <b>{t("No media matches these filters.")}</b>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => {
              setType("all");
              setDateFilter("all");
              setSource("all");
              useApp.getState().setSearch("");
            }}
          >
            {t("Clear filters")}
          </button>
        </div>
      )}
    </section>
  );
}

function MediaCard({ item }: { item: DownloadItem }) {
  const [localImage, setLocalImage] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setLocalImage(null);
    setBroken(false);
    if (item.category !== "images") return;
    if (!inTauri) {
      setLocalImage(item.url);
      return;
    }
    void api.mediaPreviewPath(item.id).then(async (path) => {
      const { convertFileSrc } = await import("@tauri-apps/api/core");
      if (!cancelled) setLocalImage(convertFileSrc(path));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [item.category, item.id, item.url]);

  const preview = item.category === "images" ? localImage : item.media?.thumbnail ?? null;
  return (
    <article
      className="ml-card"
      onContextMenu={(event) => {
        event.preventDefault();
        openMenuAt({ x: event.clientX, y: event.clientY }, itemMenu([item.id]));
      }}
    >
      <button type="button" className="ml-card__preview" onClick={() => actions.open(item.id)} aria-label={t("Open {name}", { name: item.fileName })}>
        {preview && !broken ? (
          <img src={preview} alt="" loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <span className="ml-card__fallback"><FileTile item={item} size={46} thumbWidth={74} /></span>
        )}
        {item.category === "video" && item.media?.duration ? <span className="ml-card__duration">{Math.floor(item.media.duration / 60)}:{String(Math.floor(item.media.duration % 60)).padStart(2, "0")}</span> : null}
      </button>
      <div className="ml-card__body">
        <button type="button" className="ml-card__name" title={item.fileName} onClick={() => actions.open(item.id)}>{item.fileName}</button>
        <div className="ml-card__meta">
          <span>{formatDate(item.finishedAt ?? item.addedAt)}</span>
          <span>{formatBytes(item.size)}</span>
        </div>
        <div className="ml-card__source" title={hostOf(item.url) || t("Unknown source")}>
          <Icon name="globe" size={11} /> {hostOf(item.url) || t("Unknown source")}
        </div>
        <div className="ml-card__actions">
          <button type="button" aria-label={t("Open")} data-tip={t("Open")} onClick={() => actions.open(item.id)}><Icon name="open-file" size={14} /></button>
          <button type="button" aria-label={t("Show in folder")} data-tip={t("Show in folder")} onClick={() => actions.reveal(item.id)}><Icon name="folder-open" size={14} /></button>
          <button type="button" aria-label={t("Details")} data-tip={t("Details")} onClick={() => actions.details(item.id)}><Icon name="activity" size={14} /></button>
        </div>
      </div>
    </article>
  );
}
