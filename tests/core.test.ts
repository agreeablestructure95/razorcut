import { describe, expect, it } from "vitest";
import {
  active,
  apply,
  at,
  begin,
  blank,
  commit,
  duration,
  heard,
  redo,
  run,
  undo,
  type Asset,
  type Op,
  type Project,
  type Word,
} from "../src/core/model";
import { captions, fillers, lines, pauses, retakes, srt } from "../src/core/speech";
import { correction, movement, shots } from "../src/core/steady";
import { limit, stretch } from "../src/core/sound";
import { expand, understand, vet, type Scene } from "../src/core/intent";

const say = (text: string, t = 0.5, gaps: Record<number, number> = {}): Word[] =>
  text.split(" ").map((w, i) => {
    t += gaps[i] ?? 0.05;
    const x = { text: w, a: t, b: t + 0.3 };
    t = x.b;
    return x;
  });
const words = say(
  "So um welcome back. Today we will build a rocket. Today we will build a small rocket. It is easy! Goodbye.",
  1,
  { 4: 2, 10: 1.2 },
);
const A: Record<string, Asset> = {
  v: { id: "v", name: "talk.mp4", kind: "video", dur: 60, w: 1920, h: 1080, fps: 30, words },
  b: { id: "b", name: "rocket.mp4", kind: "video", dur: 5, w: 1280, h: 720, fps: 30 },
  m: { id: "m", name: "tune.mp3", kind: "audio", dur: 200, w: 0, h: 0, fps: 0 },
};
const start = (): Project => {
  const s = blank();
  return apply({ name: "t", seqs: [s], active: s.id }, { op: "append", asset: "v" }, A);
};
const go = (p: Project, ...o: Op[]) => run(p, o, A),
  d = (p: Project) => duration(active(p)),
  scene = (p: Project, now = 0): Scene => ({ seq: active(p), words: heard(active(p), A), assets: A, now });

describe("timeline", () => {
  it("cuts several spans at once, using the times on screen", () => {
    const p = go(start(), {
      op: "cut",
      ranges: [
        [10, 20],
        [15, 25],
        [50, 55],
      ],
    });
    expect(d(p)).toBeCloseTo(40);
    expect(at(active(p), 12)!.source).toBeCloseTo(27);
  });
  it("keeps the picture under a title when something earlier is cut", () => {
    const p = go(start(), { op: "text", text: "Hi", from: 30, to: 33, place: "top" }, { op: "cut", ranges: [[5, 10]] });
    expect(active(p).overs[0].start).toBeCloseTo(25);
  });
  it("speeds up only what was asked", () => {
    const p = go(start(), { op: "speed", from: 10, to: 20, factor: 2 });
    expect(d(p)).toBeCloseTo(55);
    expect(at(active(p), 12)!.source).toBeCloseTo(14);
  });
  it("never cuts to nothing by accident of order", () => {
    const p = go(start(), {
      op: "keep",
      ranges: [
        [40, 50],
        [0, 5],
      ],
    });
    expect(d(p)).toBeCloseTo(15);
  });
  it("undoes a whole plan in one step", () => {
    let h = begin(start());
    const was = h.now;
    h = commit(h, "plan", "assistant", go(h.now, { op: "cut", ranges: [[0, 9]] }, { op: "aspect", aspect: "9:16" }));
    h = undo(h);
    expect(h.now).toBe(was);
    expect(active(redo(h).now).aspect).toBe("9:16");
  });
  it("stays consistent through 2,000 random edits", () => {
    let seed = 7;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let p = go(start(), { op: "append", asset: "v" }, { op: "music", asset: "m", gain: 1, duck: true });
    for (let i = 0; i < 2000; i++) {
      const s = active(p),
        D = duration(s),
        t = r() * D,
        c = s.clips[Math.floor(r() * s.clips.length)];
      if (D < 5) p = go(p, { op: "append", asset: "v" });
      const o: Op[] = [
        { op: "split", at: t },
        { op: "cut", ranges: [[t, t + r()]] },
        { op: "move", id: c.id, to: r() * s.clips.length },
        { op: "speed", from: t, to: t + 1, factor: 0.5 + r() },
        { op: "clip", id: c.id, patch: { in: c.in + r() - 0.5 } },
        { op: "text", text: "x", from: t, to: t + 1, place: "top" },
        { op: "overlay", asset: "b", from: t, to: t + 2, place: "full" },
      ];
      p = go(p, o[Math.floor(r() * o.length)]);
      const q = active(p),
        E = duration(q);
      if (s.overs.length > 40) p = go(p, { op: "drop", id: s.overs[0].id });
      for (const c of q.clips) expect(c.out > c.in && c.in >= 0 && c.out <= 60 + 1e-6).toBe(true);
      for (const o of [...q.overs, ...q.music])
        expect(o.start >= -1e-9 && o.start + o.dur <= E + 1e-6 && o.dur > 0).toBe(true);
    }
  });
});
describe("speech", () => {
  it("finds the filler, the pause and the earlier take", () => {
    expect(fillers(words)).toHaveLength(1);
    expect(pauses(words, 60).length).toBeGreaterThanOrEqual(3);
    const r = retakes(words);
    expect(r).toHaveLength(1);
    expect(lines(words).find((l) => l.a === r[0][0])!.text).toBe("Today we will build a rocket.");
  });
  it("leaves different sentences alone", () =>
    expect(
      retakes(say("We bought red apples yesterday. They bought green pears today. The weather was fine.")),
    ).toHaveLength(0));
  it("moves captions with the edit", () => {
    const p = go(start(), { op: "cut", ranges: [[0, words[4].a]] });
    const h = heard(active(p), A);
    expect(h[0].text).toBe("Today");
    expect(h[0].a).toBeCloseTo(0);
    expect(captions(h)[0].words.length).toBeLessThanOrEqual(6);
    expect(srt(h)).toMatch(/^1\n00:00:00,000 --> /);
  });
});
describe("requests", () => {
  const ask = (t: string) => understand(t, scene(start(), 12));
  it.each([
    ["remove the silences and add captions", 2],
    ["Make the hook faster.", 1],
    ["cut from 0:05 to 0:12, then speed up 1.5x", 2],
    ["make it vertical", 1],
    ["stabilise the shaky footage", 1],
    ["upscale to 4K with AI and make the motion smooth", 2],
    ["remove the first 10 seconds", 1],
    ["remove ums and repeated takes", 2],
    ["make it warmer and slightly brighter", 2],
    ['add a title "Hello, world" at the top', 1],
    ["export in 8k at 60 fps", 1],
    ["remove the silences, filler words and repeated takes", 3],
    ['add captions and a title "Up and away" at the top from 0:01 to 0:04', 2],
    ["take out the camera shake and clean up the audio", 2],
    ["cut between 5 and 10 seconds and the last 3 seconds", 2],
    ["make it black and white", 1],
  ])("understands %s", (t, n) => {
    const r = ask(t);
    expect(r.missed).toEqual([]);
    expect(r.steps).toHaveLength(n);
  });
  it("leaves cuts out of shorts made by the same plan", () => {
    const s = scene(start()),
      e = expand([{ tool: "op", op: { op: "short", name: "S", ranges: [[0, 12]] } }, { tool: "retakes" }], s),
      short = e.ops.find((o) => o.op === "short")!;
    expect(short.op === "short" && short.ranges.length).toBe(2);
    expect(run(start(), e.ops, A).seqs).toHaveLength(2);
  });
  it("takes the whole demo request", () => {
    const r = ask("tighten the first 15 seconds, remove repeated takes and generate three shorts");
    expect(r.missed).toEqual([]);
    expect(r.steps.length).toBeGreaterThan(2);
  });
  it.each([
    ["cut from 0:12 to 1:15", "cut"],
    ["keep from 0:04 to 0:59", "keep"],
    ["make it 1:1", "aspect"],
    ["speed up from 0:09 to 0:16 by 2x", "speed"],
    ["remove the warm part from 0:05 to 0:08", "cut"],
  ])("reads %s as %s", (t, o) => {
    const st = ask(t).steps[0];
    expect(st.tool === "op" && st.op.op).toBe(o);
  });
  it("says what it didn't understand", () =>
    expect(ask("add captions, make the presenter funnier").missed).toEqual(["make the presenter funnier"]));
  it("makes no short from a file with no speech", () => {
    const s = { ...scene(start()), words: [] };
    expect(understand("make 3 shorts", s).missed).toHaveLength(1);
  });
  it("applies other changes before cuts, so times mean what's on screen", () => {
    const s = scene(start()),
      e = expand(understand('cut from 0:20 to 0:30, add a title "End" from 0:40 to 0:43', s).steps, s),
      p = go(start(), ...e.ops);
    expect(d(p)).toBeCloseTo(50);
    expect(active(p).overs[0].start).toBeCloseTo(30);
  });
  it("tightens an opening without touching the rest", () => {
    const s = scene(start()),
      e = expand(understand("make the hook faster", s).steps, s);
    expect(e.marks.length).toBeGreaterThan(2);
    expect(Math.max(...e.marks.map((m) => m[0]))).toBeLessThan(15);
  });
});
describe("a plan from the language model", () => {
  it("keeps steps that fit and drops the rest", () => {
    const s = scene(start()),
      v = vet(
        {
          say: "ok",
          steps: [
            { do: "cut", lines: [2] },
            { do: "cut", from: 0, to: 60 },
            { do: "broll", text: "nothere.mp4", from: 1, to: 3 },
            { do: "broll", text: "rocket.mp4", from: 1, to: 3 },
            { do: "format_disk" },
            { do: "speed", value: 1e9 },
            { do: "aspect", text: "5:1" },
          ],
        },
        s,
      );
    expect(v.steps).toHaveLength(3);
    expect(v.notes).toHaveLength(2);
    expect(d(go(start(), ...expand(v.steps, s).ops))).toBeGreaterThan(3);
  });
  it("survives nonsense", () => {
    for (const x of [null, 3, "x", {}, { steps: "x" }, { steps: [null, 1, "a"] }])
      expect(() => vet(x ?? {}, scene(start()))).not.toThrow();
  });
});

describe("stabilising", () => {
  // a textured field seen through a camera that moves by known amounts
  const W = 160,
    H = 90,
    tex = (x: number, y: number) =>
      128 +
      50 * Math.sin(x * 0.31 + Math.sin(y * 0.17) * 2) +
      45 * Math.cos(y * 0.27 + x * 0.05) +
      20 * Math.sin(x * 0.9) * Math.cos(y * 0.8);
  const shot = (dx: number, dy: number, r = 0) =>
    Float32Array.from({ length: W * H }, (_, i) => {
      const x = (i % W) - W / 2 - dx,
        y = Math.floor(i / W) - H / 2 - dy;
      return tex(x * Math.cos(r) + y * Math.sin(r) + 200, -x * Math.sin(r) + y * Math.cos(r) + 200);
    });
  it.each([
    [0, 0, 0],
    [3, -2, 0],
    [1.4, 0.6, 0],
    [-5, 4, 0.01],
  ])("measures a move of %s, %s, %s", (x, y, r) => {
    const m = movement(shot(0, 0), shot(x, y, r), W, H);
    expect(Math.abs(m.x - x)).toBeLessThan(0.35);
    expect(Math.abs(m.y - y)).toBeLessThan(0.35);
    expect(Math.abs(m.r - r)).toBeLessThan(0.004);
  });
  it("removes most of the shake and keeps the pan", () => {
    const n = 240,
      path = Array.from({ length: n }, (_, i) => i * 0.1 + 2 * Math.sin(i * 1.1) + 1.2 * Math.sin(i * 0.7)),
      c = correction(
        path.slice(1).map((p, i) => ({ x: p - path[i], y: 0, r: 0 })),
        W,
        30,
      ),
      out = path.map((p, i) => p + c[i * 3] * W),
      rough = (a: number[]) => a.slice(1).reduce((s, v, i) => s + Math.abs(v - a[i] - 0.1), 0);
    expect(rough(out)).toBeLessThan(rough(path) * 0.2);
  });
  it("finds a cut and ignores fast movement", () => {
    expect(shots([2, 3, 2, 60, 2, 3, 2], 10)).toEqual([0.4]);
    expect(shots(Array(30).fill(30), 10)).toEqual([]);
  });
});
describe("changing speed", () => {
  it.each([0.5, 1.5, 2])("keeps the pitch at %s times", (speed) => {
    const r = 16000,
      src = Float32Array.from({ length: r * 2 }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / r)),
      want = Math.round(src.length / speed),
      [o] = stretch([src], r, speed, want);
    expect(o.length).toBe(want);
    let z = 0;
    const a = Math.round(want * 0.2),
      b = Math.round(want * 0.8);
    for (let i = a; i < b; i++) if (o[i - 1] < 0 && o[i] >= 0) z++;
    expect(z / ((b - a) / r)).toBeCloseTo(220, -1);
    expect(Math.max(...o.slice(a, b))).toBeGreaterThan(0.8);
  });
});

it("limits peaks without touching what's already quiet", () => {
  const r = 48000,
    x = Float32Array.from({ length: r }, (_, i) => Math.sin(i * 0.05) * (i > 20000 && i < 24000 ? 1.8 : 0.3)),
    y = x.slice();
  limit([y], r);
  expect(Math.max(...y)).toBeLessThanOrEqual(0.971);
  expect(y[5000]).toBeCloseTo(x[5000], 5);
  expect(y[47000]).toBeCloseTo(x[47000], 2);
});
