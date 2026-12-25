import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { t } from "../lib/i18n";
import { matchesFilter } from "../lib/present";
import { type AppState, useApp, visibleItems } from "../lib/store";
import { type StatusFilter, useUi } from "../lib/ui";

/** Ordered ids for the sidebar view + title-row status filter + search. */
export function listIds(s: AppState, filter: StatusFilter): string[] {
  const list = visibleItems(s);
  const effectiveFilter = s.view.kind === "library" ? "all" : filter;
  return (effectiveFilter === "all" ? list : list.filter((i) => matchesFilter(s.progress[i.id]?.status ?? i.status, effectiveFilter))).map((i) => i.id);
}

/**
 * Same as listIds, but the order recomputes at most once a second for live sorts
 * (progress/speed/eta): rows read their own progress every tick, the order must not jump
 * at tick rate. Structural changes (items, view, search, sort, filter) apply at once.
 */
export function useVisibleIds(): string[] {
  const filter = useUi((s) => s.filter);
  const structural = useApp(useShallow((s) => ({ items: s.items, view: s.view, search: s.search, sort: s.sort })));
  const live = structural.sort.key === "progress" || structural.sort.key === "speed" || structural.sort.key === "eta";
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setTick((x) => x + 1), 1000);
    return () => window.clearInterval(timer);
  }, [live]);
  // Not subscribed to progress at all: rows update themselves, the order follows 1 Hz.
  return useMemo(() => listIds(useApp.getState(), filter), [structural, filter, live ? tick : 0]);
}

/** Title for the current sidebar view. */
export function useViewTitle(): string {
  return useApp((s) => {
    const v = s.view;
    switch (v.kind) {
      case "all":
        return t("All downloads");
      case "trash":
        return t("Trash");
      case "library":
        return t("Media library");
      case "status":
        return { unfinished: t("Unfinished"), finished: t("Finished"), active: t("Active"), failed: t("Failed") }[v.id];
      case "category":
        return s.categories.find((c) => c.id === v.id)?.name ?? t("Category");
      case "queue":
        return s.queues.find((q) => q.id === v.id)?.name ?? t("Queue");
      case "grabber":
        return s.grabberProjects.find((g) => g.id === v.id)?.name ?? t("Grabber project");
    }
  });
}
