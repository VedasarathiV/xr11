import type { DownloadItem } from "./types";

const ACTIVE = new Set(["connecting", "downloading", "retrying", "processing"]);
const MONITORABLE = new Set(["connecting", "downloading", "retrying", "processing", "queued", "paused", "failed"]);

export interface MiniSnapshot {
  ids: string[];
  activeCount: number;
  showingCompletion: boolean;
}

/** Keep the floating monitor focused on live work, with the newest finished file available when idle. */
export function miniSnapshot(items: DownloadItem[]): MiniSnapshot {
  const visible = items.filter((item) => !item.trashed && MONITORABLE.has(item.status));
  const active = visible.filter((item) => ACTIVE.has(item.status)).sort((a, b) => a.position - b.position);
  if (active.length) {
    const ids = visible.sort((a, b) => a.position - b.position).map((item) => item.id);
    return { ids, activeCount: active.length, showingCompletion: false };
  }

  const pending = visible.sort((a, b) => a.position - b.position);
  if (pending.length) return { ids: pending.map((item) => item.id), activeCount: 0, showingCompletion: false };

  const lastDone = items
    .filter((item) => !item.trashed && item.status === "completed")
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))[0];
  return lastDone
    ? { ids: [lastDone.id], activeCount: 0, showingCompletion: true }
    : { ids: [], activeCount: 0, showingCompletion: false };
}
