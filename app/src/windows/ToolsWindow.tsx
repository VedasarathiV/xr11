import { useEffect, useMemo, useRef, useState } from "react";
import { Segmented, Stepper } from "../components/Controls";
import { WindowFrame } from "../components/WindowFrame";
import { Icon } from "../design/icons";
import { api, inTauri, onCoreEvent } from "../lib/api";
import { formatBytes } from "../lib/format";
import { t } from "../lib/i18n";
import {
  beforeAfter,
  baseName,
  describe,
  LOSSY,
  MB,
  planSummary,
  planWarning,
  PRESETS,
  presetFileLabel,
  presetLabel,
  presetName,
  problemText,
  TARGET_NAMES,
  targetHint,
  type JobState,
  type MediaFile,
  type MediaJob,
  type MediaTarget,
  type PresetId,
  type Quality,
  type ShrinkPlan,
} from "../lib/media";
import { attempt } from "../lib/ui";
import { pickFiles, win } from "../lib/win";

type Op = "convert" | "shrink" | "zip";

const KIND_ICON = { image: "file-image", audio: "file-audio", video: "file-video", other: "file" } as const;

function opLabel(j: MediaJob): string {
  if (j.op.type === "convert") return TARGET_NAMES[j.op.target];
  if (j.op.type === "shrink") return t("Shrink to {size}", { size: formatBytes(j.op.targetBytes) });
  return t("ZIP archive");
}

function stateLabel(s: JobState): string {
  switch (s) {
    case "queued":
      return t("Waiting");
    case "preparing":
      return t("Preparing");
    case "running":
      return t("Working");
    case "done":
      return t("Done");
    case "failed":
      return t("Failed");
    case "cancelled":
      return t("Stopped");
  }
}

export default function ToolsWindow() {
  const [op, setOp] = useState<Op>("convert");
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [target, setTarget] = useState<MediaTarget>("mp3");
  const [quality, setQuality] = useState<Quality>("standard");
  const [preset, setPreset] = useState<PresetId>("discord");
  const [customMb, setCustomMb] = useState(50);
  const [plans, setPlans] = useState<ShrinkPlan[]>([]);
  const [jobs, setJobs] = useState<MediaJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [fetching, setFetching] = useState<{ tool: string; downloaded: number; total?: number | null } | null>(null);
  const fetchTimer = useRef<number | undefined>(undefined);

  const addPaths = async (picked: string[]) => {
    const fresh = picked.filter((p) => !files.some((f) => f.path === p));
    if (!fresh.length) return;
    setBusy(true);
    const infos = await attempt(api.mediaInspect(fresh), t("Could not read the files"));
    setBusy(false);
    setFetching(null);
    if (infos) setFiles((cur) => [...cur, ...infos.filter((i) => !cur.some((c) => c.path === i.path))]);
  };

  useEffect(() => {
    void attempt(api.mediaJobs(), t("Could not load Tools jobs")).then((j) => j && setJobs(j));
    let off: (() => void) | undefined;
    void onCoreEvent((e) => {
      if (e.type === "mediaJob") {
        setJobs((cur) => {
          const at = cur.findIndex((j) => j.id === e.payload.id);
          if (at < 0) return [e.payload, ...cur];
          const next = cur.slice();
          next[at] = e.payload;
          return next;
        });
        return;
      }
      if (e.type === "toolsProgress") {
        setFetching(e.payload);
        window.clearTimeout(fetchTimer.current);
        fetchTimer.current = window.setTimeout(() => setFetching(null), 2500);
      }
    }).then((u) => (off = u));
    let offDrop: (() => void) | undefined;
    if (inTauri) {
      void import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
        getCurrentWindow()
          .onDragDropEvent((e) => {
            if (e.payload.type === "enter") setOver(true);
            else if (e.payload.type === "leave") setOver(false);
            else if (e.payload.type === "drop") {
              setOver(false);
              void addPaths(e.payload.paths);
            }
          })
          .then((u) => (offDrop = u)),
      );
    }
    return () => {
      off?.();
      offDrop?.();
      window.clearTimeout(fetchTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const usable = useMemo(() => files.filter((f) => !f.problem && !f.folder), [files]);
  const sharedTargets = useMemo(() => {
    if (!usable.length) return [] as MediaTarget[];
    return usable[0].targets.filter((x) => usable.every((f) => f.targets.includes(x)));
  }, [usable]);

  useEffect(() => {
    if (!sharedTargets.includes(target)) setTarget(sharedTargets[0] ?? "mp3");
  }, [sharedTargets, target]);

  const targetBytes = preset === "custom" ? customMb * MB : (PRESETS.find((p) => p.id === preset)?.mb ?? 20) * MB;
  useEffect(() => {
    if (op !== "shrink" || !usable.length) {
      setPlans([]);
      return;
    }
    void attempt(api.mediaPlan(usable, targetBytes), t("Could not estimate the sizes")).then((p) => p && setPlans(p));
  }, [op, usable, targetBytes]);

  const start = async () => {
    const paths = (op === "zip" ? files.filter((f) => !f.problem) : usable).map((f) => f.path);
    if (!paths.length) return;
    setBusy(true);
    const req =
      op === "convert"
        ? { op: "convert" as const, paths, target, quality }
        : op === "shrink"
          ? { op: "shrink" as const, paths, targetBytes, label: presetFileLabel(preset) }
          : { op: "zip" as const, paths };
    const started = await attempt(api.mediaStart(req), t("Could not start the job"));
    setBusy(false);
    setFetching(null);
    if (started) setJobs((cur) => [...started.filter((j) => !cur.some((c) => c.id === j.id)), ...cur]);
  };

  const canStart = op === "zip" ? files.some((f) => !f.problem) : usable.length > 0 && (op !== "convert" || sharedTargets.length > 0);
  const active = jobs.filter((j) => j.state === "queued" || j.state === "preparing" || j.state === "running");
  const kind = usable[0]?.kind ?? "video";

  return (
    <WindowFrame kind="tools" title={t("Tools")} icon={<Icon name="convert" size={17} className="text-accent" />} onClose={() => void win.close()} className="tools">
      <div className="wbody">
        {fetching && (
          <div className="tools__fetch">
            <Icon name="download" size={15} />
            <span className="grow tools__note">
              {t("Getting the converter (FFmpeg)… {done}", { done: fetching.total ? `${formatBytes(fetching.downloaded)} / ${formatBytes(fetching.total)}` : formatBytes(fetching.downloaded) })}
            </span>
          </div>
        )}
        <Segmented<Op>
          label={t("Do")}
          value={op}
          onChange={setOp}
          options={[
            { value: "convert", label: t("Convert") },
            { value: "shrink", label: t("Make smaller") },
            { value: "zip", label: t("ZIP") },
          ]}
        />

        {files.length === 0 ? (
          <button type="button" className={over ? "tdrop is-over" : "tdrop"} onClick={() => void pickFiles([{ name: "Files", extensions: ["*"] }]).then(addPaths)}>
            <span className="tdrop__icon">
              <Icon name="convert" size={26} />
            </span>
            <b>{t("Drop files here")}</b>
            <span className="text-tertiary t-small">{t("Pictures, music and videos convert and shrink; anything packs into a ZIP.")}</span>
            <span className="btn">{t("Choose files")}</span>
          </button>
        ) : (
          <div className={over ? "tfiles is-over" : "tfiles"}>
            {files.map((f) => (
              <div key={f.path} className="tfile">
                <Icon name={KIND_ICON[f.kind]} size={20} className="text-accent" />
                <span className="tfile__txt">
                  <b>{baseName(f.path)}</b>
                  <small className={f.problem ? "text-danger" : undefined}>{f.problem ? problemText(f.problem) : `${describe(f)} · ${formatBytes(f.size)}`}</small>
                </span>
                {f.problem ? (
                  <span className="badge badge--danger">{t("Skipped")}</span>
                ) : (
                  <span className="tfile__size tnum">{formatBytes(f.size)}</span>
                )}
                <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={t("Remove")} onClick={() => setFiles((cur) => cur.filter((x) => x.path !== f.path))}>
                  <Icon name="close" size={13} />
                </button>
              </div>
            ))}
            <div className="tfiles__more">
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void pickFiles([{ name: "Files", extensions: ["*"] }]).then(addPaths)}>
                <Icon name="plus" size={14} /> {t("Add files")}
              </button>
            </div>
          </div>
        )}

        {op === "convert" && files.length > 0 && (
          <div className="tsec">
            <div className="tsec__head">
              <span className="field__label">{t("Convert every file to")}</span>
            </div>
            {sharedTargets.length > 0 ? (
              <div className="tchoices">
                {sharedTargets.map((x) => (
                  <button key={x} type="button" className={x === target ? "tchoice on" : "tchoice"} onClick={() => setTarget(x)}>
                    <b>{TARGET_NAMES[x]}</b>
                    <span>{targetHint(x, kind)}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="banner banner--warn">{t("These files share no format: convert them separately.")}</div>
            )}
            {LOSSY.includes(target) && sharedTargets.length > 0 && (
              <Segmented<Quality>
                label={t("Quality")}
                value={quality}
                onChange={setQuality}
                options={[
                  { value: "standard", label: t("Standard") },
                    { value: "high", label: t("High") },
                ]}
              />
            )}
          </div>
        )}

        {op === "shrink" && files.length > 0 && (
          <div className="tsec">
            <div className="tsec__head">
              <span className="field__label">{t("Fit into")}</span>
            </div>
            <div className="tchoices">
              {PRESETS.map((p) => (
                <button key={p.id} type="button" className={preset === p.id ? "tchoice on" : "tchoice"} onClick={() => setPreset(p.id)}>
                  <b>{presetName(p.id)}</b>
                  <span>{presetLabel(p.id)}</span>
                </button>
              ))}
              <div className={preset === "custom" ? "tchoice tchoice--custom on" : "tchoice tchoice--custom"}>
                <button type="button" onClick={() => setPreset("custom")}>
                  <b>{presetName("custom")}</b>
                  <span>{t("{mb} MB", { mb: customMb })}</span>
                </button>
                {preset === "custom" && <Stepper value={customMb} onChange={setCustomMb} min={1} max={4000} label={t("Size in MB")} />}
              </div>
            </div>
            {usable.map((f, i) => {
              const p = plans[i];
              if (!p) return null;
              const warn = planWarning(f, p, targetBytes);
              return (
                <div key={f.path} className="tfile">
                  <Icon name={KIND_ICON[f.kind]} size={20} className="text-accent" />
                  <span className="tfile__txt">
                    <b>{baseName(f.path)}</b>
                    <small className={p.verdict !== "ok" ? "text-danger" : warn ? "text-warning" : "text-success"}>
                      {p.verdict === "ok" ? `${planSummary(f, p)} · ~${formatBytes(p.estSize ?? targetBytes)}` : problemText(p.verdict === "unknown" ? "unreadable" : p.verdict === "tooLong" ? "tooLong" : "alreadySmall", { size: targetBytes })}
                      {warn && p.verdict === "ok" ? ` — ${warn}` : ""}
                    </small>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {op === "zip" && files.length > 0 && (
          <div className="tsec">
            <p className="text-tertiary t-small">{t("{count} files pack into one archive next to the first one.", { count: files.filter((f) => !f.problem).length })}</p>
          </div>
        )}

        <div className="tjobs">
          <div className="tsec__head">
            <span className="field__label">{active.length ? t("Jobs ({count} active)", { count: active.length }) : t("Jobs")}</span>
            <span className="spacer" />
            {jobs.some((j) => j.state === "done" || j.state === "failed" || j.state === "cancelled") && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={async () => {
                  const rest = await attempt(api.mediaClear(), t("Could not clear the jobs"));
                  if (rest) setJobs(rest);
                }}
              >
                {t("Clear finished")}
              </button>
            )}
          </div>
          {jobs.length > 0 && (
            <div className="tjobs__list">
              {jobs.map((j) => (
                <div key={j.id} className="tjob" data-state={j.state}>
                  <Icon name={j.state === "failed" ? "status-error" : j.state === "done" ? "check" : "convert"} size={16} className="tjob__icon" />
                  <span className="tjob__txt">
                    <b>{j.name}</b>
                    <small className={j.state === "failed" ? "text-danger" : undefined}>
                      {opLabel(j)} · {stateLabel(j.state)}
                      {j.retrying ? t(" · trying smaller") : ""}
                      {j.problem ? ` · ${problemText(j.problem)}` : ""}
                      {j.state === "done" ? ` · ${beforeAfter(j.before, j.after)}` : ""}
                      {(j.state === "running" || j.state === "preparing") && j.progress != null ? ` · ${Math.round(j.progress * 100)}%` : ""}
                    </small>
                  </span>
                  <span className="tjob__actions">
                    {(j.state === "queued" || j.state === "preparing" || j.state === "running") && (
                      <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={t("Stop")} onClick={() => void attempt(api.mediaCancel(j.id))}>
                        <Icon name="close" size={13} />
                      </button>
                    )}
                    {j.state === "done" && j.output && (
                      <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={t("Show in folder")} onClick={() => void attempt(api.revealPath(j.output ?? ""))}>
                        <Icon name="folder-open" size={14} />
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <footer className="dialog__footer">
        <span className="spacer" />
        <button type="button" className="btn btn--primary" disabled={busy || !canStart} onClick={start}>
          <Icon name="download" size={15} />
          {op === "convert" ? t("Convert") : op === "shrink" ? t("Make smaller") : t("Pack ZIP")}
        </button>
      </footer>
    </WindowFrame>
  );
}
