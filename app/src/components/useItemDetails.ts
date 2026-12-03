import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { ItemDetails } from "../lib/types";

/** In-flight polls by id: BottomPane + DetailsWindow watching one item share a request. */
const inflight = new Map<string, Promise<ItemDetails | null>>();

function fetchDetails(id: string): Promise<ItemDetails | null> {
  const running = inflight.get(id);
  if (running) return running;
  const p = api
    .itemDetails(id)
    .catch(() => null)
    .finally(() => {
      if (inflight.get(id) === p) inflight.delete(id);
    });
  inflight.set(id, p);
  return p;
}

/** Poll `api.itemDetails(id)` while mounted (and while `enabled`); fully paused while hidden. */
export function useItemDetails(id: string | null | undefined, intervalMs = 500, enabled = true): ItemDetails | null {
  const [details, setDetails] = useState<ItemDetails | null>(null);
  useEffect(() => {
    setDetails(null);
    if (!id || !enabled) return;
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      // Hidden windows (backgrounded, minimized) don't poll at all; showing the
      // window resumes through `visibilitychange` below.
      if (document.visibilityState === "hidden") return;
      const d = await fetchDetails(id);
      if (alive && d) setDetails(d);
      if (alive) timer = window.setTimeout(tick, intervalMs);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && alive) {
        window.clearTimeout(timer);
        void tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [id, intervalMs, enabled]);
  return details;
}
