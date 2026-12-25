import { useEffect, useRef, useState } from "react";
import { hasGpu } from "../ai/onnx";
import { Stopped, codecs, render, type Progress } from "../core/export";
import { duration } from "../core/model";
import { size } from "../core/picture";
import type { Editor } from "./useEditor";
const time = (s: number) =>
  s < 90
    ? `${Math.max(1, Math.round(s))} s`
    : s < 5400
      ? `${Math.round(s / 60)} min`
      : `${(s / 3600).toFixed(1)} hours`;

export function Export({ ed }: { ed: Editor }) {
  const box = useRef<HTMLDialogElement>(null),
    { settings: v, setSettings: set, seq } = ed,
    [W, H] = size(seq.aspect, v.height),
    [can, setCan] = useState<Awaited<ReturnType<typeof codecs>> | undefined>(),
    [gpu, setGpu] = useState(true),
    [p, setP] = useState<Progress | null>(null),
    [done, setDone] = useState<{ url?: string; name: string; text: string } | null>(null),
    [error, setError] = useState(""),
    stop = useRef<AbortController | null>(null),
    [test, setTest] = useState("");
  useEffect(() => {
    box.current?.showModal();
    void hasGpu().then(setGpu);
    return () => stop.current?.abort();
  }, []);
  useEffect(() => {
    let on = true;
    setCan(undefined);
    setTest("");
    setDone(null);
    void codecs(W, H).then((c) => on && setCan(c));
    return () => {
      on = false;
    };
  }, [W, H, v.fps, v.detail, v.motion, seq]);
  const source = Math.max(0, ...seq.clips.map((c) => ed.assets[c.asset]?.fps ?? 0)),
    low = Math.min(...seq.clips.map((c) => ed.assets[c.asset]?.h || 1e9)),
    slow = seq.clips.some((c) => c.speed < 1),
    extra = v.fps > source * 1.1 || slow;
  const go = async (sample: boolean) => {
    setError("");
    setDone(null);
    const c = (stop.current = new AbortController()),
      name = `${ed.history.now.name === "Untitled" ? "video" : ed.history.now.name}-${seq.name}`
        .replace(/[^\p{L}\p{N}-]+/gu, "-")
        .toLowerCase()
        .slice(0, 70);
    try {
      let handle: FileSystemFileHandle | undefined;
      const big = (duration(seq) * W * H * v.fps * 0.1) / 8 > 9e8,
        pick = (window as unknown as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> })
          .showSaveFilePicker;
      if (!sample && big && pick) handle = await pick({ suggestedName: `${name}.${can!.ext}` }); // too large to hold in memory: write as we go
      const part = sample
        ? {
            ...seq,
            clips: seq.clips
              .slice(0, 1)
              .map((c) => ({ ...c, out: Math.min(c.out, c.in + (Math.max(8, v.fps / 4) / v.fps) * c.speed) })),
            overs: [],
            music: [],
          }
        : seq;
      setP({ done: 0, total: 1, stage: "Starting" });
      const r = await render(part, ed.assets, v, setP, c.signal, handle ? await handle.createWritable() : undefined);
      if (sample)
        setTest(`About ${time((r.seconds / Math.max(0.05, duration(part))) * duration(seq))} on this computer.`);
      else
        setDone({
          url: r.blob && URL.createObjectURL(r.blob),
          name: `${name}.${r.ext}`,
          text: `${r.w} × ${r.h}, ${v.fps} fps${r.blob ? `, ${(r.blob.size / 1e6).toFixed(1)} MB` : ""}. Took ${time(r.seconds)}.`,
        });
    } catch (e) {
      if (!(e instanceof Stopped) && (e as Error).name !== "AbortError") setError((e as Error).message);
    }
    setP(null);
  };
  const Opt = <K extends keyof typeof v>({
    k,
    x,
    children,
    hint,
  }: {
    k: K;
    x: (typeof v)[K];
    children: React.ReactNode;
    hint?: string;
  }) => (
    <label className="opt">
      <input type="radio" name={k} checked={v[k] === x} disabled={!!p} onChange={() => set({ ...v, [k]: x })} />
      <span>
        {children}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
  return (
    <dialog ref={box} className="export" onClose={() => ed.setExporting(false)} aria-labelledby="ex">
      <h2 id="ex">Export {seq.name}</h2>
      <div className="cols">
        <fieldset>
          <legend>Size</legend>
          {(
            [
              [720, "720p"],
              [1080, "1080p"],
              [1440, "1440p"],
              [2160, "4K"],
              [4320, "8K"],
            ] as const
          ).map(([h, n]) => (
            <Opt key={h} k="height" x={h}>
              {n}
            </Opt>
          ))}
        </fieldset>
        <fieldset>
          <legend>Frames a second</legend>
          {[24, 25, 30, 50, 60].map((f) => (
            <Opt key={f} k="fps" x={f}>
              {f}
            </Opt>
          ))}
        </fieldset>
        <div>
          <fieldset>
            <legend>Enlarging</legend>
            <Opt k="detail" x="fast" hint="Clean resize. Quick.">
              Standard
            </Opt>
            <Opt k="detail" x="ai" hint="Real-ESRGAN redraws fine detail. Much slower.">
              AI detail
            </Opt>
          </fieldset>
          <fieldset>
            <legend>Motion</legend>
            <Opt k="motion" x="off" hint="Repeats frames when it needs more.">
              As filmed
            </Opt>
            <Opt k="motion" x="blend" hint="Fades between frames. Quick.">
              Blended
            </Opt>
            <Opt k="motion" x="ai" hint="RIFE draws the frames in between. Much slower.">
              AI smooth
            </Opt>
          </fieldset>
        </div>
      </div>
      <p className="notes">
        {W} × {H},{" "}
        {can === undefined
          ? "checking"
          : can
            ? { avc: "H.264", hevc: "H.265", av1: "AV1", vp9: "VP9", vp8: "VP8" }[can.video as "avc"] +
              ` ${can.ext.toUpperCase()}`
            : "not supported"}
        . {v.detail === "ai" && low >= H ? "Your footage is already this size, so AI detail won't change it. " : ""}
        {v.motion !== "off" && !extra
          ? "Your footage already has this many frames, so smoothing won't change it. "
          : ""}
        {!gpu && (v.detail === "ai" || v.motion === "ai")
          ? "This browser can't use a graphics chip for AI, so expect it to be very slow. "
          : ""}
        Everything is made on this computer, for free.
      </p>
      {can === null && (
        <p className="bad">
          This browser can't write video at this size. Try a smaller one, or Chrome on a computer with a newer graphics
          chip.
        </p>
      )}
      {error && (
        <p className="bad" role="alert">
          {error}
        </p>
      )}
      {p ? (
        <div className="going">
          <progress value={p.done} max={p.total} />
          <p>
            {p.stage}
            {p.total > 1 ? `, frame ${p.done} of ${p.total}` : ""}
            {p.left ? `, about ${time(p.left)} left` : ""}
          </p>
          <button onClick={() => stop.current?.abort()}>Stop</button>
        </div>
      ) : (
        <div className="row">
          <button className="main" disabled={!can || !seq.clips.length} onClick={() => void go(false)}>
            Export
          </button>
          <button disabled={!can || !seq.clips.length} onClick={() => void go(true)}>
            How long will it take?
          </button>
          <button onClick={() => box.current?.close()}>Close</button>
          {test && <span role="status">{test}</span>}
        </div>
      )}
      {done && (
        <div className="done">
          {done.url ? (
            <>
              <video src={done.url} controls />
              <div>
                <p>{done.text}</p>
                <a className="button main" href={done.url} download={done.name}>
                  Save {done.name}
                </a>
              </div>
            </>
          ) : (
            <p>Saved. {done.text}</p>
          )}
        </div>
      )}
    </dialog>
  );
}
