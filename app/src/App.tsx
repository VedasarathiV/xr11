import { MotionConfig } from "motion/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { MenuHost } from "./components/MenuHost";
import { ToastHost } from "./components/ToastHost";
import { TooltipHost } from "./components/TooltipHost";
import { setLanguage, t, useCatalogRevision } from "./lib/i18n";
import { applyPreviewParams } from "./lib/previewParams";
import { type Route, parseRoute } from "./lib/route";
import { api } from "./lib/api";
import { useApp } from "./lib/store";
import { attempt } from "./lib/ui";
import { MainWindow } from "./views/MainWindow";

// Secondary windows are separate webviews; each only loads its own chunk.
const CaptureWindow = lazy(() => import("./windows/CaptureWindow"));
const AddUrlWindow = lazy(() => import("./windows/AddUrlWindow"));
const BatchWindow = lazy(() => import("./windows/BatchWindow"));
const VideoWindow = lazy(() => import("./windows/VideoWindow"));
const GalleryWindow = lazy(() => import("./windows/GalleryWindow"));
const TorrentWindow = lazy(() => import("./windows/TorrentWindow"));
const CompleteWindow = lazy(() => import("./windows/CompleteWindow"));
const DetailsWindow = lazy(() => import("./windows/DetailsWindow"));
const MiniWindow = lazy(() => import("./windows/MiniWindow"));
const DropzoneWindow = lazy(() => import("./windows/DropzoneWindow"));
const ToolsWindow = lazy(() => import("./windows/ToolsWindow"));

function View({ route }: { route: Route }) {
  switch (route.name) {
    case "main":
      return <MainWindow />;
    case "capture":
      return <CaptureWindow id={route.id} />;
    case "addurl":
      return <AddUrlWindow />;
    case "batch":
      return <BatchWindow id={route.id} />;
    case "video":
      return <VideoWindow id={route.id} />;
    case "gallery":
      return <GalleryWindow id={route.id} />;
    case "torrent":
      return <TorrentWindow source={route.source} />;
    case "complete":
      return <CompleteWindow id={route.id} />;
    case "details":
      return <DetailsWindow id={route.id} />;
    case "progress":
      return <DetailsWindow id={route.id} simple />;
    case "mini":
      return <MiniWindow />;
    case "dropzone":
      return <DropzoneWindow />;
    case "tools":
      return <ToolsWindow />;
  }
}

export function App() {
  useCatalogRevision();
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  const ready = useApp((s) => s.ready);
  const reduced = useApp((s) => s.settings?.appearance.motion);
  // Set before the views render; changing the language remounts them in the new one.
  const lang = setLanguage(useApp((s) => s.settings?.general.language));

  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    void attempt(useApp.getState().init(), t("xr11 could not start")).then(applyPreviewParams);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.window = route.name;
  }, [route.name]);

  // The tray menu and notifications follow the language the main window uses.
  useEffect(() => {
    if (ready && route.name === "main") void api.setUiLanguage(lang).catch(() => {});
  }, [ready, route.name, lang]);

  return (
    <MotionConfig reducedMotion={reduced === "reduced" ? "always" : reduced === "full" ? "never" : "user"}>
      {ready ? (
        <Suspense fallback={null}>
          <View key={lang} route={route} />
        </Suspense>
      ) : (
        route.name === "main" && <MainSkeleton />
      )}
      <TooltipHost />
      <MenuHost />
      <ToastHost />
    </MotionConfig>
  );
}

/** Static first paint while bootstrap loads (no data needed). */
function MainSkeleton() {
  return (
    <div className="skel" aria-hidden="true">
      <div className="skel__side">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="skel__bar" style={{ height: 28 }} />
        ))}
      </div>
      <div className="skel__main">
        <div className="skel__bar" style={{ height: 36 }} />
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div key={i} className="skel__bar" style={{ height: 52 }} />
        ))}
      </div>
    </div>
  );
}
