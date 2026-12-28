import { useCallback, useEffect, useRef, useState } from "react";
import { Player } from "../core/player";
import { active, duration } from "../core/model";
import { NAME } from "../name";
import { Assistant } from "./Assistant";
import { Export } from "./Export";
import { Files } from "./Files";
import { Inspector } from "./Inspector";
import { Script } from "./Script";
import { Timeline } from "./Timeline";
import { useEditor } from "./useEditor";
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

export function App() {
  const ed = useEditor(),
    view = useRef<HTMLCanvasElement>(null),
    player = useRef<Player | null>(null),
    input = useRef<HTMLInputElement>(null),
    [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [side, setSide] = useState<"script" | "files" | "adjust" | "ask">("script"),
    [over, setOver] = useState(false),
    [past, setPast] = useState(false),
    [zoom, setZoom] = useState(0),
    has = Object.keys(ed.assets).length > 0,
    end = duration(ed.shown);
  useEffect(() => {
    if (has && view.current && !player.current)
      player.current = new Player(view.current, (t, p) => {
        setTime(t);
        setPlaying(p);
      });
    if (!has) {
      player.current?.pause();
      player.current?.forget();
      player.current = null;
    }
  }, [has]);
  useEffect(() => player.current?.set(ed.shown, ed.assets), [ed.shown, ed.assets, has]);
  useEffect(() => {
    void document.fonts.load('600 40px "Barlow Semi Condensed"').then(() => player.current?.paint());
  }, [has]);
  useEffect(() => setTime((t) => Math.min(t, Math.max(0, end - 0.01))), [end]);
  useEffect(() => {
    document.title = NAME;
  }, []);
  const seek = useCallback((t: number) => {
      setTime(t);
      void player.current?.seek(t);
    }, []),
    toggle = useCallback(() => {
      const p = player.current;
      if (p) p.playing ? p.pause() : void p.play();
    }, []);
  const take = useCallback(
      (f: FileList | File[] | null) => f && void ed.add([...f].map((file) => ({ file, name: file.name }))),
      [ed.add],
    ),
    pick = () => input.current?.click();
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (
      !has ||
      ed.exporting ||
      (e.target as HTMLElement).closest?.(
        "input:not([type=range]):not([type=checkbox]),textarea,select,[contenteditable]",
      )
    )
      return;
    const cmd = e.metaKey || e.ctrlKey,
      k = e.key.toLowerCase();
    let hit = true;
    if (cmd && k === "z") e.shiftKey ? ed.redo() : ed.undo();
    else if (cmd && k === "y") ed.redo();
    else if (cmd) hit = false;
    else if (k === " " && !(e.target as HTMLElement).closest?.("button,a")) toggle();
    else if (k === "s") ed.act({ op: "split", at: time });
    else if ((k === "delete" || k === "backspace") && ed.selected) {
      ed.act({ op: "drop", id: ed.selected }, "Delete");
      ed.select(null);
    } else if (k === "arrowleft" && !(e.target as HTMLElement).matches?.("input"))
      seek(Math.max(0, time - (e.shiftKey ? 1 : 1 / 30)));
    else if (k === "arrowright" && !(e.target as HTMLElement).matches?.("input"))
      seek(Math.min(end, time + (e.shiftKey ? 1 : 1 / 30)));
    else if (k === "home") seek(0);
    else if (k === "end") seek(end);
    else hit = false;
    if (hit) e.preventDefault();
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keys.current(e);
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  }, []);
  const sample = async () => {
    const get = async (n: string) => {
      const r = await fetch(`sample/${n}`);
      if (!r.ok) throw new Error();
      return r;
    };
    try {
      const [v, b, m, w] = await Promise.all(["paper-plane.mp4", "folding.mp4", "tune.m4a", "words.json"].map(get));
      await ed.add([
        { file: await v.blob(), name: "paper-plane.mp4", asset: { words: await w.json() } },
        { file: await b.blob(), name: "folding.mp4" },
        { file: await m.blob(), name: "tune.m4a" },
      ]);
    } catch {
      ed.setError("The sample couldn't be loaded. Check your connection and try again.");
    }
  };
  const jobs = Object.entries(ed.jobs).filter(([k]) => k !== "think"),
    project = ed.history.now,
    drop = {
      onDragOver: (e: React.DragEvent) => {
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files);
      },
    };
  const file = (
    <input
      ref={input}
      type="file"
      multiple
      hidden
      accept="video/*,audio/*,image/*,.mkv,.mov"
      onChange={(e) => {
        take(e.target.files);
        e.target.value = "";
      }}
    />
  );
  const alert = ed.error && (
    <div className="alert" role="alert">
      <p>{ed.error}</p>
      <button onClick={() => ed.setError("")}>Dismiss</button>
    </div>
  );

  if (!ed.loaded) return <main className="start" />;
  if (!has)
    return (
      <main className={`start ${over ? "over" : ""}`} {...drop}>
        {file}
        {alert}
        <header>{NAME}</header>
        <div className="strip" aria-hidden="true">
          {[
            "Hi, um, welcome back.",
            "Uh, sorry, one second.",
            "Today we're going to make a paper plane fly twice as far.",
          ].map((t, i) => (
            <div key={t} className={i < 2 ? "out" : ""}>
              <img src={`sample/still-${i + 1}.jpg`} alt="" width={960} height={540} />
              <span>{t}</span>
            </div>
          ))}
        </div>
        <h1>Say what to cut. See it marked before it's gone.</h1>
        <p>
          Drop in a video and ask for the edit you want, by voice or in writing. It marks up the timeline and waits for
          your yes. Your footage stays on this computer.
        </p>
        <div className="row">
          <button className="main big" onClick={pick}>
            Open a video
          </button>
          <button className="big" onClick={() => void sample()} disabled={jobs.length > 0}>
            {jobs.length ? "Opening the sample" : "Try the sample footage"}
          </button>
        </div>
        <dl>
          <div>
            <dt>Free up to 8K</dt>
            <dd>
              AI enlarges your footage and draws in-between frames for 60 fps, on your own graphics chip. No account, no
              watermark.
            </dd>
          </div>
          <div>
            <dt>Edit by deleting words</dt>
            <dd>It writes out what's said. Take out a sentence and the picture goes with it.</dd>
          </div>
          <div>
            <dt>Everything can be undone</dt>
            <dd>Each change, yours or the assistant's, is one step back.</dd>
          </div>
        </dl>
      </main>
    );

  const Tab = ({ k, children }: { k: typeof side; children: string }) => (
    <button role="tab" aria-selected={side === k} className={k === "ask" ? "small" : ""} onClick={() => setSide(k)}>
      {children}
    </button>
  );
  return (
    <main className={`bench ${over ? "over" : ""}`} {...drop}>
      {file}
      {alert}
      <header>
        <strong>{NAME}</strong>
        <input
          aria-label="Project name"
          key={project.name}
          defaultValue={project.name}
          onBlur={(e) =>
            e.target.value.trim() &&
            e.target.value !== project.name &&
            ed.act({ op: "rename", name: e.target.value.trim() })
          }
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        <nav aria-label="Cuts">
          {project.seqs.map((s) => (
            <button
              key={s.id}
              aria-current={s.id === active(project).id}
              title={s.name}
              onClick={() => {
                ed.show(s.id);
                seek(0);
              }}
            >
              {s.name}
            </button>
          ))}
        </nav>
        <div className="row">
          <button disabled={!ed.history.past.length} onClick={ed.undo}>
            Undo
          </button>
          <button disabled={!ed.history.next.length} onClick={ed.redo}>
            Redo
          </button>
          <button aria-expanded={past} onClick={() => setPast(!past)}>
            History
          </button>
          <button
            className="main"
            onClick={() => {
              player.current?.pause();
              ed.setExporting(true);
            }}
          >
            Export
          </button>
        </div>
        {past && (
          <div className="past">
            <ol>
              {[
                ...ed.history.past.map((s, i) => ({ ...s, n: i + 1 })),
                ...ed.history.next.map((s, i) => ({ ...s, n: ed.history.past.length + i + 1 })),
              ]
                .reverse()
                .map((s) => (
                  <li key={s.n} className={s.n > ed.history.past.length ? "undone" : ""}>
                    <button onClick={() => ed.jump(s.n)}>
                      {s.label}
                      <small>{s.by === "assistant" ? "Assistant" : "You"}</small>
                    </button>
                  </li>
                ))}
              <li>
                <button onClick={() => ed.jump(0)}>Start</button>
              </li>
            </ol>
            <button
              className="wipe"
              onClick={() =>
                confirm("Clear this project and its files from this browser? Your original files aren't touched.") &&
                void ed.clear().then(() => setPast(false))
              }
            >
              Start a new project
            </button>
          </div>
        )}
      </header>
      <aside className="side">
        <div role="tablist">
          <Tab k="script">Transcript</Tab>
          <Tab k="files">Files</Tab>
          <Tab k="adjust">Adjust</Tab>
          <Tab k="ask">Ask</Tab>
        </div>
        {side === "script" && <Script ed={ed} time={time} seek={seek} />}
        {side === "files" && <Files ed={ed} time={time} pick={pick} />}
        {side === "adjust" && <Inspector ed={ed} time={time} />}
        {side === "ask" && <Assistant ed={ed} time={time} />}
      </aside>
      <section className="viewer" aria-label="Viewer">
        <div className="screen">
          <canvas ref={view} onClick={toggle} />
        </div>
        <div className="controls">
          <button className="main" onClick={toggle}>
            {playing ? "Pause" : "Play"}
          </button>
          <span className="clock">
            {clock(time)} <i>of {clock(end)}</i>
          </span>
          <button onClick={() => ed.act({ op: "split", at: time })}>Split</button>
          <button
            disabled={!ed.selected}
            onClick={() => {
              ed.act({ op: "drop", id: ed.selected! }, "Delete");
              ed.select(null);
            }}
          >
            Delete
          </button>
          {ed.selected && <button onClick={() => setSide("adjust")}>Adjust</button>}
          {ed.proposal && <span className="flag">{ed.peek ? "Previewing the plan" : "Plan marked in red"}</span>}
          <label className="zoom">
            Zoom
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
            />
          </label>
        </div>
      </section>
      <aside className="right">
        <Assistant ed={ed} time={time} />
      </aside>
      <Timeline ed={ed} time={time} seek={seek} zoom={zoom} />
      {jobs.length > 0 && (
        <div className="jobs">
          {jobs.map(([k, j]) => (
            <div key={k}>
              <span>
                {j.label}
                {j.share !== undefined && `, ${Math.round(j.share * 100)}%`}
              </span>
              {j.share !== undefined && <progress value={j.share} />}
              {/^(listen|watch)/.test(k) && <button onClick={() => ed.stop(k)}>Stop</button>}
            </div>
          ))}
        </div>
      )}
      {ed.exporting && <Export ed={ed} />}
    </main>
  );
}
