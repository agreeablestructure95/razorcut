/** The project and every way it can change. An edit, by hand or by the assistant, is an Op applied to a sequence; nothing else touches one. */
export type Aspect = "16:9" | "9:16" | "1:1" | "4:5";
export type Range = [number, number];
export interface Word {
  text: string;
  a: number;
  b: number;
}
export interface Asset {
  id: string;
  name: string;
  kind: "video" | "audio" | "image";
  dur: number;
  w: number;
  h: number;
  fps: number;
  words?: Word[];
  peaks?: number[];
  stab?: number[];
  scenes?: number[];
}
export interface Look {
  light: number;
  contrast: number;
  colour: number;
  warmth: number;
}
export interface Clip {
  id: string;
  asset: string;
  in: number;
  out: number;
  speed: number;
  gain: number;
  zoom: number;
  pan: number;
  steady: boolean;
}
export interface Over {
  id: string;
  kind: "video" | "image" | "text";
  asset?: string;
  text?: string;
  start: number;
  dur: number;
  in: number;
  place: "full" | "corner" | "top" | "middle" | "bottom";
}
export interface Music {
  id: string;
  asset: string;
  start: number;
  dur: number;
  in: number;
  gain: number;
  duck: boolean;
}
export interface Seq {
  id: string;
  name: string;
  aspect: Aspect;
  clips: Clip[];
  overs: Over[];
  music: Music[];
  captions: "off" | "clean" | "bold";
  look: Look;
  clean: boolean;
}
export interface Project {
  name: string;
  seqs: Seq[];
  active: string;
}

export type Op =
  | { op: "append"; asset: string }
  | { op: "cut"; ranges: Range[] }
  | { op: "keep"; ranges: Range[] }
  | { op: "split"; at: number }
  | { op: "drop"; id: string }
  | { op: "move"; id: string; to: number }
  | { op: "clip"; id: string; patch: Partial<Omit<Clip, "id" | "asset">> }
  | { op: "speed"; from: number; to: number; factor: number }
  | { op: "zoom"; from: number; to: number; scale: number }
  | { op: "volume"; from: number; to: number; gain: number }
  | { op: "steady"; on: boolean }
  | { op: "clean"; on: boolean }
  | { op: "look"; patch: Partial<Look> }
  | { op: "aspect"; aspect: Aspect }
  | { op: "captions"; style: Seq["captions"] }
  | { op: "text"; text: string; from: number; to: number; place: "top" | "middle" | "bottom" }
  | { op: "overlay"; asset: string; from: number; to: number; place: "full" | "corner" }
  | { op: "over"; id: string; patch: Partial<Omit<Over, "id">> }
  | { op: "music"; asset: string; gain: number; duck: boolean }
  | { op: "track"; id: string; patch: Partial<Omit<Music, "id">> }
  | { op: "short"; name: string; ranges: Range[] }
  | { op: "open"; id: string }
  | { op: "rename"; name: string };

let n = 0;
export const uid = (p = "c") => `${p}${(++n).toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
const FRAME = 1 / 60,
  flat: Look = { light: 1, contrast: 1, colour: 1, warmth: 0 };
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export const length = (c: Clip) => (c.out - c.in) / c.speed;
export const duration = (s: Seq) => s.clips.reduce((t, c) => t + length(c), 0);
export const active = (p: Project) => p.seqs.find((s) => s.id === p.active) ?? p.seqs[0];
export const blank = (name = "Main cut"): Seq => ({
  id: uid("s"),
  name,
  aspect: "16:9",
  clips: [],
  overs: [],
  music: [],
  captions: "off",
  look: { ...flat },
  clean: false,
});
export const fresh = (): Project => {
  const s = blank();
  return { name: "Untitled", seqs: [s], active: s.id };
};
export const SIZE: Record<Aspect, number> = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5 };

/** The clip playing at a time, with where it starts and the moment of its source on screen. */
export function at(s: Seq, t: number) {
  let start = 0;
  for (const [i, c] of s.clips.entries()) {
    const l = length(c);
    if (t < start + l - 1e-6 || i === s.clips.length - 1)
      return { clip: c, index: i, start, source: clamp(c.in + (t - start) * c.speed, c.in, c.out - 1e-4) };
    start += l;
  }
  return null;
}
function split(s: Seq, t: number): Seq {
  let start = 0;
  const clips: Clip[] = [];
  for (const c of s.clips) {
    const l = length(c),
      x = t - start;
    if (x > FRAME && x < l - FRAME) {
      const m = c.in + x * c.speed;
      clips.push({ ...c, out: m }, { ...c, id: uid(), in: m });
    } else clips.push(c);
    start += l;
  }
  return { ...s, clips };
}
/** Sorted, merged and kept inside the sequence. */
export function tidy(ranges: Range[], end: number): Range[] {
  const r = ranges
      .map(([a, b]): Range => [clamp(Math.min(a, b), 0, end), clamp(Math.max(a, b), 0, end)])
      .filter(([a, b]) => b - a > FRAME)
      .sort((x, y) => x[0] - y[0]),
    out: Range[] = [];
  for (const [a, b] of r) {
    const l = out.at(-1);
    if (l && a <= l[1] + FRAME) l[1] = Math.max(l[1], b);
    else out.push([a, b]);
  }
  return out;
}
export const invert = (ranges: Range[], end: number): Range[] => {
  const out: Range[] = [];
  let t = 0;
  for (const [a, b] of tidy(ranges, end)) {
    if (a - t > FRAME) out.push([t, a]);
    t = b;
  }
  if (end - t > FRAME) out.push([t, end]);
  return out;
};
/** Changes the clips inside a span, splitting at its edges. */
function within(s: Seq, a: number, b: number, f: (c: Clip) => Clip | null): Seq {
  s = split(split(s, a), b);
  let start = 0;
  return {
    ...s,
    clips: s.clips.flatMap((c) => {
      const l = length(c),
        mid = start + l / 2;
      start += l;
      const r = mid > a && mid < b ? f(c) : c;
      return r ? [r] : [];
    }),
  };
}
function cut(s: Seq, ranges: Range[]): Seq {
  for (const [a, b] of tidy(ranges, duration(s)).reverse()) {
    s = within(s, a, b, () => null);
    // what sits on top moves with the picture underneath
    s = {
      ...s,
      overs: s.overs.flatMap((o) => {
        const e = o.start + o.dur;
        if (e <= a) return [o];
        if (o.start >= b) return [{ ...o, start: o.start - (b - a) }];
        const left = Math.max(0, a - o.start),
          right = Math.max(0, e - b),
          dur = left + right;
        return dur < 0.2
          ? []
          : [{ ...o, start: Math.min(o.start, a), dur, in: left > 0 ? o.in : o.in + (b - o.start) }];
      }),
    };
  }
  return s;
}
const fit = (s: Seq): Seq => {
  const d = duration(s);
  return {
    ...s,
    overs: s.overs.filter((o) => o.start < d - 0.05).map((o) => (o.start + o.dur > d ? { ...o, dur: d - o.start } : o)),
    music: s.music.filter((m) => m.start < d).map((m) => (m.start + m.dur > d ? { ...m, dur: d - m.start } : m)),
  };
};

export function apply(p: Project, op: Op, assets: Record<string, Asset>): Project {
  const put = (f: (s: Seq) => Seq): Project => ({ ...p, seqs: p.seqs.map((s) => (s.id === p.active ? fit(f(s)) : s)) }),
    s = active(p),
    d = duration(s);
  switch (op.op) {
    case "append": {
      const a = assets[op.asset];
      if (!a) return p;
      return put((s) => ({
        ...s,
        clips: [
          ...s.clips,
          {
            id: uid(),
            asset: a.id,
            in: 0,
            out: a.kind === "image" ? 4 : a.dur,
            speed: 1,
            gain: 1,
            zoom: 1,
            pan: 0,
            steady: false,
          },
        ],
      }));
    }
    case "cut":
      return put((s) => cut(s, op.ranges));
    case "keep":
      return put((s) => cut(s, invert(op.ranges, d)));
    case "split":
      return put((s) => split(s, op.at));
    case "drop": {
      const i = s.clips.findIndex((c) => c.id === op.id);
      if (i >= 0) {
        const a = s.clips.slice(0, i).reduce((t, c) => t + length(c), 0);
        return put((s) => cut(s, [[a, a + length(s.clips[i])]]));
      }
      return put((s) => ({
        ...s,
        overs: s.overs.filter((o) => o.id !== op.id),
        music: s.music.filter((m) => m.id !== op.id),
      }));
    }
    case "move":
      return put((s) => {
        const c = s.clips.find((c) => c.id === op.id);
        if (!c) return s;
        const rest = s.clips.filter((x) => x !== c);
        rest.splice(clamp(Math.round(op.to), 0, rest.length), 0, c);
        return { ...s, clips: rest };
      });
    case "clip":
      return put((s) => ({
        ...s,
        clips: s.clips.map((c) => {
          if (c.id !== op.id) return c;
          const max = assets[c.asset]?.kind === "image" ? 600 : (assets[c.asset]?.dur ?? c.out),
            m = { ...c, ...op.patch };
          m.in = clamp(m.in, 0, max - 0.1);
          m.out = clamp(m.out, m.in + 0.1, max);
          m.speed = clamp(m.speed, 0.1, 8);
          m.gain = clamp(m.gain, 0, 3);
          m.zoom = clamp(m.zoom, 1, 4);
          m.pan = clamp(m.pan, -1, 1);
          return m;
        }),
      }));
    case "speed":
      return put((s) => within(s, op.from, op.to, (c) => ({ ...c, speed: clamp(c.speed * op.factor, 0.1, 8) })));
    case "zoom":
      return put((s) => within(s, op.from, op.to, (c) => ({ ...c, zoom: clamp(op.scale, 1, 4) })));
    case "volume":
      return put((s) => within(s, op.from, op.to, (c) => ({ ...c, gain: clamp(op.gain, 0, 3) })));
    case "steady":
      return put((s) => ({ ...s, clips: s.clips.map((c) => ({ ...c, steady: op.on })) }));
    case "clean":
      return put((s) => ({ ...s, clean: op.on }));
    case "look":
      return put((s) => {
        const l = { ...s.look, ...op.patch };
        return {
          ...s,
          look: {
            light: clamp(l.light, 0.3, 2),
            contrast: clamp(l.contrast, 0.3, 2),
            colour: clamp(l.colour, 0, 2),
            warmth: clamp(l.warmth, -1, 1),
          },
        };
      });
    case "aspect":
      return put((s) => ({ ...s, aspect: op.aspect }));
    case "captions":
      return put((s) => ({ ...s, captions: op.style }));
    case "text":
      return put((s) => ({
        ...s,
        overs: [
          ...s.overs,
          {
            id: uid("o"),
            kind: "text",
            text: op.text.slice(0, 160),
            start: clamp(op.from, 0, d),
            dur: Math.max(0.3, op.to - op.from),
            in: 0,
            place: op.place,
          },
        ],
      }));
    case "overlay": {
      const a = assets[op.asset];
      if (!a || a.kind === "audio") return p;
      return put((s) => ({
        ...s,
        overs: [
          ...s.overs,
          {
            id: uid("o"),
            kind: a.kind as "video" | "image",
            asset: a.id,
            start: clamp(op.from, 0, d),
            dur: Math.min(Math.max(0.3, op.to - op.from), a.kind === "video" ? a.dur : 1e9),
            in: 0,
            place: op.place,
          },
        ],
      }));
    }
    case "over":
      return put((s) => ({
        ...s,
        overs: s.overs.map((o) =>
          o.id === op.id
            ? {
                ...o,
                ...op.patch,
                start: Math.max(0, op.patch.start ?? o.start),
                dur: Math.max(0.2, op.patch.dur ?? o.dur),
              }
            : o,
        ),
      }));
    case "music": {
      const a = assets[op.asset];
      if (!a || a.kind === "image") return p;
      return put((s) => ({
        ...s,
        music: [
          ...s.music,
          {
            id: uid("m"),
            asset: a.id,
            start: 0,
            dur: Math.min(d, a.dur),
            in: 0,
            gain: clamp(op.gain, 0, 2),
            duck: op.duck,
          },
        ],
      }));
    }
    case "track":
      return put((s) => ({ ...s, music: s.music.map((m) => (m.id === op.id ? { ...m, ...op.patch } : m)) }));
    case "short": {
      const made = fit(
        cut(
          {
            ...s,
            id: uid("s"),
            name: op.name.slice(0, 60),
            aspect: "9:16",
            captions: "bold",
            clips: s.clips.map((c) => ({ ...c, id: uid() })),
          },
          invert(op.ranges, d),
        ),
      );
      return made.clips.length ? { ...p, seqs: [...p.seqs, made] } : p;
    }
    case "open":
      return p.seqs.some((q) => q.id === op.id) ? { ...p, active: op.id } : p;
    case "rename":
      return { ...p, name: op.name.slice(0, 80) };
  }
}
export const run = (p: Project, ops: Op[], assets: Record<string, Asset>) =>
  ops.reduce((q, o) => apply(q, o, assets), p);

/** Undo and redo. One assistant plan is one step, however many operations it holds. */
export interface Step {
  label: string;
  by: "you" | "assistant";
  before: Project;
  after: Project;
}
export interface History {
  now: Project;
  past: Step[];
  next: Step[];
}
export const begin = (now: Project): History => ({ now, past: [], next: [] });
export const commit = (h: History, label: string, by: Step["by"], after: Project): History =>
  after === h.now ? h : { now: after, past: [...h.past.slice(-199), { label, by, before: h.now, after }], next: [] };
export const undo = (h: History): History => {
  const s = h.past.at(-1);
  return s ? { now: s.before, past: h.past.slice(0, -1), next: [s, ...h.next] } : h;
};
export const redo = (h: History): History => {
  const s = h.next[0];
  return s ? { now: s.after, past: [...h.past, s], next: h.next.slice(1) } : h;
};

/** Words as they are heard now, after every cut and speed change. */
export function heard(s: Seq, assets: Record<string, Asset>): (Word & { clip: string })[] {
  const out: (Word & { clip: string })[] = [];
  let start = 0;
  for (const c of s.clips) {
    for (const w of assets[c.asset]?.words ?? []) {
      const mid = (w.a + w.b) / 2;
      if (mid >= c.in && mid < c.out)
        out.push({
          text: w.text,
          clip: c.id,
          a: start + (Math.max(w.a, c.in) - c.in) / c.speed,
          b: start + (Math.min(w.b, c.out) - c.in) / c.speed,
        });
    }
    start += length(c);
  }
  return out;
}
