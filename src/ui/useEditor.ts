import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listenFor, transcribe } from "../ai/listen";
import { Stopped, watch, type Settings } from "../core/export";
import { describe, expand, merge, script, understand, vet, type Output } from "../core/intent";
import { open, peaks, sources, thumbs } from "../core/media";
import {
  active,
  begin,
  commit,
  duration,
  fresh,
  heard,
  redo,
  run,
  undo,
  type Asset,
  type History,
  type Op,
  type Project,
  type Range,
} from "../core/model";
import { loadFile, loadProject, saveFile, saveProject, wipe } from "../core/store";

export interface Job {
  label: string;
  share?: number;
}
export interface Proposal {
  ops: Op[];
  output: Output;
  marks: Range[];
  notes: string[];
  list: string[];
}
export interface Message {
  who: "you" | "assistant";
  text: string;
  proposal?: Proposal;
  state?: "open" | "done" | "left";
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const empty = begin(fresh());

export function useEditor() {
  const [history, setHistory] = useState<History>(empty),
    [assets, setAssets] = useState<Record<string, Asset>>({}),
    [jobs, setJobs] = useState<Record<string, Job>>({}),
    [messages, setMessages] = useState<Message[]>([]),
    [error, setError] = useState(""),
    [selected, select] = useState<string | null>(null),
    [loaded, setLoaded] = useState(false),
    [peek, setPeek] = useState(false);
  const [settings, setSettings] = useState<Settings>({ height: 1080, fps: 30, detail: "fast", motion: "off" }),
    [language, setLanguage] = useState("en"),
    [exporting, setExporting] = useState(false);
  const live = useRef({ history, assets, settings });
  live.current = { history, assets, settings };
  const stops = useRef(new Map<string, AbortController>());
  const seq = active(history.now),
    proposal = useMemo(() => messages.findLast((m) => m.state === "open")?.proposal ?? null, [messages]);
  const proposed = useMemo(
      () => (proposal ? run(history.now, proposal.ops, assets) : null),
      [proposal, history.now, assets],
    ),
    shown = peek && proposed ? active(proposed) : seq,
    words = useMemo(() => heard(shown, assets), [shown, assets]);

  const job = useCallback(
    (id: string, j: Job | null) =>
      setJobs((all) => {
        const n = { ...all };
        if (j) n[id] = j;
        else delete n[id];
        return n;
      }),
    [],
  );
  const patch = useCallback(
    (id: string, p: Partial<Asset>) => setAssets((a) => (a[id] ? { ...a, [id]: { ...a[id], ...p } } : a)),
    [],
  );
  const change = useCallback(
    (label: string, after: Project, by: "you" | "assistant" = "you") => setHistory((h) => commit(h, label, by, after)),
    [],
  );
  const act = useCallback(
    (ops: Op | Op[], label?: string) => {
      const list = Array.isArray(ops) ? ops : [ops],
        { history: h, assets: a } = live.current;
      change(label ?? describe(list[0], a), run(h.now, list, a));
    },
    [change],
  );

  useEffect(() => {
    void (async () => {
      try {
        const s = await loadProject();
        if (s && Object.keys(s.assets).length) {
          const ok: Record<string, Asset> = {};
          for (const a of Object.values(s.assets)) {
            const f = await loadFile(a.id);
            if (f) ok[a.id] = await open(f, a.name, a);
          }
          if (Object.keys(ok).length === Object.keys(s.assets).length) {
            setAssets(ok);
            setHistory(s.history);
            for (const a of Object.values(ok)) void thumbs(a.id, a.dur).then(() => setAssets((x) => ({ ...x })));
          } else
            setError(
              "Some files from last time are gone from this browser's storage, so that project couldn't be reopened.",
            );
        }
      } catch {
        /* private windows may have no storage */
      }
      setLoaded(true);
    })();
  }, []);
  useEffect(() => {
    if (!loaded || !Object.keys(assets).length) return;
    const t = setTimeout(
      () =>
        void saveProject({ history, assets }).catch(() =>
          setError("This browser won't save the project, so export before you close the tab."),
        ),
      700,
    );
    return () => clearTimeout(t);
  }, [history, assets, loaded]);

  const add = useCallback(
    async (files: { file: Blob; name: string; asset?: Partial<Asset> }[], onTimeline: "auto" | "none" = "auto") => {
      for (const { file, name, asset } of files) {
        const key = `open ${name}`;
        job(key, { label: `Opening ${name}` });
        try {
          const a = { ...(await open(file, name)), ...asset };
          setAssets((x) => ({ ...x, [a.id]: a }));
          live.current.assets = { ...live.current.assets, [a.id]: a };
          if (onTimeline === "auto" && a.kind === "video")
            setHistory((h) => {
              if (active(h.now).clips.length) return h; // only the first video starts the film; the rest wait under Files
              const n = run(
                h.now,
                [{ op: "append", asset: a.id }, ...(a.h > a.w * 1.2 ? [{ op: "aspect", aspect: "9:16" } as Op] : [])],
                { [a.id]: a },
              );
              return { now: n, past: [], next: [] };
            });
          if (a.fps && Object.values(live.current.assets).filter((x) => x.fps).length === 1)
            setSettings((v) => ({
              ...v,
              fps: [24, 25, 30, 50, 60].reduce((p, q) => (Math.abs(q - a.fps) < Math.abs(p - a.fps) ? q : p)),
            }));
          void saveFile(a.id, file).catch(() =>
            setError(`There isn't room in this browser to keep ${name}. You can still edit and export it now.`),
          );
          void thumbs(a.id, a.dur).then(() => setAssets((x) => ({ ...x })));
          if (!a.peaks) void peaks(a.id, a.dur, (p) => patch(a.id, { peaks: p })).catch(() => {});
        } catch (e) {
          setError((e as Error).message);
        }
        job(key, null);
      }
    },
    [job, patch],
  );

  const task = useCallback(
    async <T>(id: string, f: (stop: AbortSignal) => Promise<T>): Promise<T | null> => {
      if (stops.current.has(id)) return null;
      const c = new AbortController();
      stops.current.set(id, c);
      try {
        return await f(c.signal);
      } catch (e) {
        if (!(e instanceof Stopped)) setError((e as Error).message);
        return null;
      } finally {
        stops.current.delete(id);
        job(id, null);
      }
    },
    [job],
  );
  const stop = useCallback((id: string) => stops.current.get(id)?.abort(), []);
  const listen = useCallback(
    (id: string) =>
      task(`listen ${id}`, async (signal) => {
        const a = live.current.assets[id];
        job(`listen ${id}`, { label: `Transcribing ${a.name}` });
        const w = await transcribe(
          a,
          (stage, share, words) => {
            job(`listen ${id}`, { label: stage === "Listening" ? `Transcribing ${a.name}` : stage, share });
            if (stage === "Listening") patch(id, { words: [...words] });
          },
          signal,
          language,
        );
        patch(id, { words: w });
        return w;
      }),
    [job, language, patch, task],
  );
  const look = useCallback(
    (id: string) =>
      task(`watch ${id}`, async (signal) => {
        const a = live.current.assets[id];
        const r = await watch(a, (p) => job(`watch ${id}`, { label: p.stage, share: p.done / p.total }), signal);
        patch(id, r);
        live.current.assets = { ...live.current.assets, [id]: { ...a, ...r } };
        return r;
      }),
    [job, patch, task],
  );
  // stabilising needs each video looked through once; that happens by itself
  useEffect(() => {
    for (const c of seq.clips)
      if (
        c.steady &&
        assets[c.asset]?.kind === "video" &&
        !assets[c.asset].stab &&
        !stops.current.has(`watch ${c.asset}`)
      )
        void look(c.asset);
  }, [seq, assets, look]);

  const tell = useCallback(
    (text: string, more: Partial<Message> = {}) =>
      setMessages((m) => [
        ...m.map((x) => (more.proposal && x.state === "open" ? { ...x, state: "left" as const } : x)),
        { who: "assistant", text, ...more },
      ]),
    [],
  );
  const ask = useCallback(
    async (text: string, now: number) => {
      text = text.trim();
      if (!text) return;
      const before = messages.slice(-6).map(({ who, text }) => ({ who, text }));
      setMessages((m) => [...m, { who: "you", text }]);
      const scene = () => {
        const s = active(live.current.history.now);
        return { seq: s, words: heard(s, live.current.assets), assets: live.current.assets, now };
      };
      let s = scene();
      if (!s.seq.clips.length) return tell("Add a video first, then tell me what to do with it.");
      let { steps, missed } = understand(text, s),
        say = "",
        extra: string[] = [];
      if (missed.length) {
        job("think", { label: "Working out the edit" });
        try {
          const parts = script(s.words),
            answers: unknown[] = [],
            files = Object.values(s.assets)
              .filter((a) => !s.seq.clips.some((c) => c.asset === a.id))
              .map((a) => `${a.name} (${a.kind}, ${a.dur.toFixed(1)} s)`)
              .join("\n"),
            state = `${duration(s.seq).toFixed(1)} s long, ${s.seq.clips.length} clips, ${s.seq.aspect}, captions ${s.seq.captions}, playhead at ${now.toFixed(1)}`;
          for (let i = 0; i < Math.max(1, parts.length); i++) {
            if (parts.length > 1)
              job("think", { label: `Reading part ${i + 1} of ${parts.length}`, share: i / parts.length });
            for (let tries = 0; ; tries++) {
              const r = await fetch("api/plan", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  request:
                    parts.length > 1
                      ? `${text}\n(The video is long, so you see part ${i + 1} of ${parts.length}. Plan for this part only, with its share of any length asked for.)`
                      : text,
                  transcript: parts[i] ?? "",
                  files,
                  state,
                  before,
                }),
              });
              if (r.ok) {
                answers.push(await r.json());
                break;
              }
              const why = ((await r.json().catch(() => ({}))) as { error?: string }).error;
              if ((why === "busy" || why === "slow") && tries < (parts.length > 1 ? 6 : 1)) {
                job("think", { label: "Waiting for the free language model", share: i / Math.max(1, parts.length) });
                await wait(15000);
                continue;
              }
              throw new Error(why);
            }
          }
          const n = Number(
              text.match(/\b(\d+)\s*(?:vertical\s+)?(?:shorts|clips)/)?.[1] ??
                { two: 2, three: 3, four: 4, five: 5 }[
                  text.toLowerCase().match(/\b(two|three|four|five)\b/)?.[1] ?? ""
                ] ??
                5,
            ),
            p = vet(merge(answers), s, n);
          say = p.say;
          steps = p.steps;
          extra = p.notes;
          missed = [];
        } catch (e) {
          const why = (e as Error).message;
          extra.push(
            why === "nokey"
              ? `I didn't understand "${missed.join('", "')}". The language model isn't set up here, so I only follow direct requests such as "remove the silences" or "cut from 0:10 to 0:14".`
              : `I couldn't work out "${missed.join('", "')}" because the language model is busy or can't be reached. Try again in a minute.`,
          );
        }
        job("think", null);
      }
      if (steps.some((x) => x.tool === "scenes"))
        for (const id of new Set(s.seq.clips.map((c) => c.asset)))
          if (s.assets[id]?.kind === "video" && !s.assets[id].scenes) await look(id);
      s = scene();
      const x = expand(steps, s),
        a = s.assets;
      if (x.undo) {
        setHistory(undo);
        return tell("Undone.");
      }
      if (Object.keys(x.output).length)
        setSettings((v) => ({ ...v, ...x.output, motion: x.output.motion ?? v.motion }));
      const notes = [...x.notes, ...extra],
        out = Object.keys(x.output).length
          ? `Export set to ${[x.output.height && `${x.output.height === 4320 ? "8K" : x.output.height === 2160 ? "4K" : `${x.output.height}p`}${x.output.detail === "ai" ? " with AI detail" : ""}`, x.output.fps && `${x.output.fps} fps${x.output.motion === "ai" ? " with smooth motion" : ""}`].filter(Boolean).join(" at ")}. Press Export to make the file.`
          : "";
      if (x.export) {
        setExporting(true);
        if (!x.ops.length) return tell(out || "Check the settings, then start the export.");
      }
      if (!x.ops.length)
        return tell([say, out, ...notes].filter(Boolean).join(" ") || "There's nothing to change for that.");
      tell([say || "Here's the plan. Nothing changes until you accept it.", out].filter(Boolean).join(" "), {
        state: "open",
        proposal: { ops: x.ops, output: x.output, marks: x.marks, notes, list: x.ops.map((o) => describe(o, a)) },
      });
    },
    [job, look, messages, tell],
  );
  const settle = useCallback(
    (yes: boolean) => {
      setPeek(false);
      if (yes && proposal) {
        change(
          proposal.list.length < 3
            ? proposal.list.join(", then ")
            : `${proposal.list[0]}, and ${proposal.list.length - 1} more`,
          run(live.current.history.now, proposal.ops, live.current.assets),
          "assistant",
        );
      }
      setMessages((m) => m.map((x) => (x.state === "open" ? { ...x, state: yes ? "done" : "left" } : x)));
    },
    [change, proposal],
  );
  // a plan refers to times on the timeline it was made for
  const at = useRef(history.now);
  useEffect(() => {
    if (at.current !== history.now) {
      at.current = history.now;
      setPeek(false);
      setMessages((m) =>
        m.some((x) => x.state === "open") ? m.map((x) => (x.state === "open" ? { ...x, state: "left" } : x)) : m,
      );
    }
  }, [history.now]);
  const clear = useCallback(async () => {
    for (const c of stops.current.values()) c.abort();
    await wipe().catch(() => {});
    sources.clear();
    setAssets({});
    setHistory(begin(fresh()));
    setMessages([]);
    select(null);
  }, []);

  const show = useCallback((id: string) => setHistory((h) => ({ ...h, now: { ...h.now, active: id } })), []); // looking at another cut isn't an edit
  return {
    history,
    seq,
    shown,
    words,
    assets,
    jobs,
    messages,
    error,
    setError,
    selected,
    select,
    loaded,
    proposal,
    peek,
    setPeek,
    settings,
    setSettings,
    language,
    setLanguage,
    exporting,
    setExporting,
    act,
    add,
    listen,
    look,
    stop,
    ask,
    settle,
    clear,
    show,
    undo: () => setHistory(undo),
    redo: () => setHistory(redo),
    jump: (n: number) =>
      setHistory((h) => {
        let x = h;
        while (x.past.length > n) x = undo(x);
        while (x.past.length < n && x.next.length) x = redo(x);
        return x;
      }),
    listenFor,
  };
}
export type Editor = ReturnType<typeof useEditor>;
