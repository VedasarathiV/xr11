import { describe, expect, it } from "vitest";
import { miniSnapshot } from "./mini";
import type { DownloadItem, Status } from "./types";

const item = (id: string, status: Status, position: number, finishedAt?: number): DownloadItem => ({
  id,
  kind: "http",
  url: `https://example.com/${id}`,
  fileName: id,
  saveDir: "/downloads",
  downloaded: 10,
  status,
  category: "other",
  description: "",
  addedAt: 1,
  finishedAt,
  connections: 1,
  speedLimit: 0,
  trashed: false,
  position,
  mirrors: [],
});

describe("floating download monitor selection", () => {
  it("shows active and waiting work in stable queue order", () => {
    const result = miniSnapshot([
      item("later", "queued", 2),
      item("active", "downloading", 1),
      item("old", "completed", 0, 10),
      item("trashed", "downloading", 0),
    ].map((download) => download.id === "trashed" ? { ...download, trashed: true } : download));

    expect(result).toEqual({ ids: ["active", "later"], activeCount: 1, showingCompletion: false });
  });

  it("keeps queued or paused work visible when nothing is active", () => {
    const result = miniSnapshot([item("paused", "paused", 2), item("queued", "queued", 1)]);
    expect(result).toEqual({ ids: ["queued", "paused"], activeCount: 0, showingCompletion: false });
  });

  it("offers the newest finished download when the queue is idle", () => {
    const result = miniSnapshot([item("old", "completed", 0, 10), item("new", "completed", 1, 20)]);
    expect(result).toEqual({ ids: ["new"], activeCount: 0, showingCompletion: true });
  });

  it("does not show completed downloads when active work remains", () => {
    const result = miniSnapshot([item("done", "completed", 0, 20), item("active", "processing", 1)]);
    expect(result).toEqual({ ids: ["active"], activeCount: 1, showingCompletion: false });
  });

  it("stays empty when there is no current or completed work", () => {
    expect(miniSnapshot([])).toEqual({ ids: [], activeCount: 0, showingCompletion: false });
  });
});
