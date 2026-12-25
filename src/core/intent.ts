/** From what someone asks for to timeline operations. Plain requests are understood here, on the device; the rest goes to the language model, whose answer is checked here too. */
import { duration, invert, tidy, type Aspect, type Asset, type Op, type Range, type Seq, type Word } from "./model";
import { FILLER, fillers, lines, pauses, retakes, snap } from "./speech";

export interface Output {
  height?: number;
  fps?: number;
  detail?: "fast" | "ai";
  motion?: "blend" | "ai";
}
/** A step of a plan. `tool` steps are worked out from the transcript; `ops` go straight to the timeline. */
export type Step =
  | { tool: "pauses"; from?: number; to?: number; max?: number }
  | { tool: "fillers" }
  | { tool: "retakes" }
  | { tool: "scenes" }
  | { tool: "hook"; seconds: number }
  | { tool: "output"; output: Output }
  | { tool: "undo" }
  | { tool: "export" }
  | { tool: "op"; op: Op };
export interface Plan {
  say: string;
  steps: Step[];
  notes: string[];
}
export interface Scene {
  seq: Seq;
  words: Word[];
  assets: Record<string, Asset>;
  now: number;
}

const clock = (s: string) => {
  const p = s.split(":").map(Number);
  return p.reduce((t, x) => t * 60 + x, 0);
};
const T = String.raw`(\d+(?::\d{1,2}){1,2}(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?`;
const NUM: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
const op = (o: Op): Step => ({ tool: "op", op: o });

/** One clause at a time. Returns null if the clause isn't understood. */
function clause(c: string, s: Scene): Step[] | null {
  const end = duration(s.seq),
    all = { from: 0, to: end };
  let m: RegExpMatchArray | null;
  const span = (): { from: number; to: number } | null => {
    if ((m = c.match(new RegExp(`(?:from|between)\\s+${T}\\s*(?:to|and|until|-|–)\\s*${T}`))))
      return { from: clock(m[1]), to: clock(m[2]) };
    if ((m = c.match(new RegExp(`first\\s+${T}`)))) return { from: 0, to: clock(m[1]) };
    if ((m = c.match(new RegExp(`last\\s+${T}`)))) return { from: end - clock(m[1]), to: end };
    return null;
  };
  if (/^(undo|go back|take that back)\b/.test(c)) return [{ tool: "undo" }];
  if (/^(export|render|save the video|download)( it| this| the video)?$/.test(c)) return [{ tool: "export" }];
  const r = span();
  if (
    r &&
    /^(cut|remove|delete|trim|drop|lose)\b/.test(c) &&
    !/silen|pause|filler|\bu[mh]+s?\b|caption|subtitle|take/.test(c)
  )
    return [op({ op: "cut", ranges: [[r.from, r.to]] })];
  if (r && /^(only )?keep\b/.test(c)) return [op({ op: "keep", ranges: [[r.from, r.to]] })];
  const out: Output = {};
  if (/\b8k\b|4320p/.test(c)) out.height = 4320;
  else if (/\b4k\b|2160p|ultra ?hd/.test(c)) out.height = 2160;
  else if (/\b1440p|2k\b/.test(c)) out.height = 1440;
  else if (/1080p|full ?hd/.test(c)) out.height = 1080;
  if (out.height && /ai|upscal|enhanc|detail|sharp|quality/.test(c)) out.detail = "ai";
  if ((m = c.match(/\b(24|25|30|50|60|120)\s*(?:fps|frames)/))) out.fps = Number(m[1]);
  if (
    /(smooth\w*|fluid)\s+(motion|movement|playback|video)|interpolat|(motion|movement|playback)\s+(\w+\s+)?smooth|(increase|boost|raise|double)\s+(the\s+)?(fps|frame ?rate)|buttery/.test(
      c,
    )
  ) {
    out.fps ??= 60;
    out.motion = "ai";
  } else if (out.fps && out.fps >= 50) out.motion = "ai";
  if (Object.keys(out).length) return [{ tool: "output", output: out }];
  if (/stabili[sz]e|shak[ey]|steady/.test(c)) return [op({ op: "steady", on: !/(don't|turn off|remove|no) /.test(c) })];
  if (/(caption|subtitle)s?/.test(c))
    return [
      op({
        op: "captions",
        style: /remove|hide|turn off|no |without|delete/.test(c)
          ? "off"
          : /bold|big|tiktok|reel|short|punchy/.test(c)
            ? "bold"
            : "clean",
      }),
    ];
  if (
    /(clean|fix|improve|enhance|better)\w* (up )?(the )?(audio|sound|voice)|background noise|(audio|sound) clean/.test(
      c,
    )
  )
    return [op({ op: "clean", on: true })];
  if (/scene (cut|change)s?|(split|cut) (it |this )?(at|by|into) (the |every |each )?(scene|shot)s?/.test(c))
    return [{ tool: "scenes" }];
  if (/filler|\bu+m+s?\b|\bu+hs?\b|\berms?\b/.test(c)) return [{ tool: "fillers" }];
  if (/(repeat|duplicate|bad|double|extra)\w*\s+(take|line|sentence|part)|retakes?|said twice/.test(c))
    return [{ tool: "retakes" }];
  if (/hook|opening|intro/.test(c) && /fast|tight|short|punch|quick/.test(c))
    return [{ tool: "hook", seconds: span()?.to ?? 15 }];
  if (
    /(silence|silent|pause|dead air|gap)s?/.test(c) ||
    /^tighten( (it|this|up|the (video|edit|cut|whole thing)))?( up)?$/.test(c)
  )
    return [{ tool: "pauses", ...(span() ?? {}) }];
  if (/tighten/.test(c) && span()) return [{ tool: "hook", seconds: span()!.to }];
  const shape: [RegExp, Aspect][] = [
    [/\b9:16\b|vertical|portrait|tiktok|reels?\b|for shorts/, "9:16"],
    [/\b1:1\b|square/, "1:1"],
    [/\b4:5\b/, "4:5"],
    [/\b16:9\b|landscape|horizontal|widescreen/, "16:9"],
  ];
  if (!/\bmake\b.*\b(shorts|clips)\b|\d+ shorts/.test(c))
    for (const [r, a] of shape) if (r.test(c)) return [op({ op: "aspect", aspect: a })];
  if (/^split\b/.test(c))
    return [op({ op: "split", at: (m = c.match(new RegExp(`at\\s+${T}`))) ? clock(m[1]) : s.now })];
  if (/speed|slow|faster/.test(c)) {
    m = c.match(/(\d+(?:\.\d+)?)\s*(x|times|%)/);
    const f = m ? (m[2] === "%" ? 1 + Number(m[1]) / 100 : Number(m[1])) : /slow/.test(c) ? 2 : 1.25;
    return [op({ op: "speed", ...(r ?? all), factor: /slow/.test(c) && f > 1 ? 1 / f : f })];
  }
  if (/\bmute\b|(remove|no|turn off) (the )?(sound|audio)/.test(c))
    return [op({ op: "volume", ...(r ?? all), gain: 0 })];
  if (/louder|volume up/.test(c)) return [op({ op: "volume", ...(r ?? all), gain: 1.6 })];
  if (/quieter|volume down/.test(c)) return [op({ op: "volume", ...(r ?? all), gain: 0.5 })];
  if (/zoom|punch in/.test(c))
    return [
      op({
        op: "zoom",
        ...(r ?? all),
        scale: /out|reset|remove/.test(c) ? 1 : Number(c.match(/(\d(?:\.\d+)?)\s*x/)?.[1] ?? 1.2),
      }),
    ];
  if (/black and white|b&w|greyscale|grayscale|monochrome/.test(c)) return [op({ op: "look", patch: { colour: 0 } })];
  if (/bright|dark|contrast|satur|vivid|warm|cool|colou?r/.test(c)) {
    const l = s.seq.look,
      p: Record<string, number> = {},
      more = /less|lower|reduce|un/.test(c) ? -1 : 1;
    if (/bright/.test(c)) p.light = l.light + 0.12 * more;
    if (/dark/.test(c)) p.light = l.light - 0.12 * more;
    if (/contrast/.test(c)) p.contrast = l.contrast + 0.15 * more;
    if (/satur|vivid|colou?rful/.test(c)) p.colour = l.colour + 0.25 * more;
    if (/warm/.test(c)) p.warmth = l.warmth + 0.25 * more;
    if (/cool/.test(c)) p.warmth = l.warmth - 0.25 * more;
    return Object.keys(p).length ? [op({ op: "look", patch: p })] : null;
  }
  if ((m = c.match(/(?:title|text|heading)[^"“']*["“']([^"”]+)["”']/))) {
    const a = r?.from ?? s.now;
    return [
      op({
        op: "text",
        text: m[1],
        from: a,
        to: r?.to ?? a + 3,
        place: /top/.test(c) ? "top" : /bottom|lower/.test(c) ? "bottom" : "middle",
      }),
    ];
  }
  if (/\b(shorts|clips|highlights)\b/.test(c)) {
    m = c.match(/\b(\d+|a|one|two|three|four|five)\b/);
    return shorts(s, m ? (NUM[m[1]] ?? Number(m[1])) : 3);
  }
  if (/music|song|soundtrack/.test(c)) {
    const a = Object.values(s.assets)
      .filter((a) => a.kind === "audio")
      .at(-1);
    return a ? [op({ op: "music", asset: a.id, gain: 0.35, duck: true })] : null;
  }
  return null;
}
/** Without a language model: runs of whole sentences, 15 to 45 seconds long, with the most said per second. */
function shorts(s: Scene, count: number): Step[] | null {
  const ls = lines(s.words),
    found: { a: number; b: number; score: number; text: string }[] = [],
    least = Math.min(15, ((ls.at(-1)?.b ?? 0) - (ls[0]?.a ?? 0)) / 4);
  ls.forEach((l, i) => {
    let n = 0;
    for (let j = i; j < ls.length && ls[j].b - l.a <= 45; j++) {
      n += ls[j].text.split(" ").length;
      const d = ls[j].b - l.a;
      if (d >= least)
        found.push({
          a: l.a,
          b: ls[j].b,
          score: n / d + (/\?|\b(why|how|secret|never|best|mistake|because)\b/i.test(l.text) ? 0.8 : 0),
          text: l.text,
        });
    }
  });
  const picked: typeof found = [];
  for (const f of found.sort((x, y) => y.score - x.score))
    if (picked.length < Math.min(count, 8) && picked.every((p) => f.b <= p.a || f.a >= p.b)) picked.push(f);
  return picked.length
    ? picked
        .sort((x, y) => x.a - y.a)
        .map((f, i) =>
          op({
            op: "short",
            name: `Short ${i + 1}: ${f.text
              .split(" ")
              .filter((w) => !FILLER.test(w.toLowerCase().replace(/[^a-z]/g, "")))
              .slice(0, 6)
              .join(" ")}`,
            ranges: [[f.a, f.b]],
          }),
        )
    : null;
}
export function understand(text: string, s: Scene): { steps: Step[]; missed: string[] } {
  const quoted: string[] = [],
    safe = text.replace(/["“][^"”]+["”]/g, (q) => `"${quoted.push(q.slice(1, -1)) - 1}"`).toLowerCase();
  // "between 5 and 10" and "black and white" hold together; any other "and" starts something new
  const held = safe.replace(/(between\s+[\d:.]+\s*\w*\s+)and\b/g, "$1to").replace(/black and white/g, "greyscale");
  const parts = held
    .split(/\s*(?:[;\n]|\.\s|,(?!\d)|\bthen\b|\band\b)\s*/)
    .map((p) =>
      p
        .replace(/^(?:(?:also|please|then|now|can you|could you|just)\s+)+/, "")
        .replace(/[.!?]+$/, "")
        .trim(),
    )
    .filter(Boolean);
  const steps: Step[] = [],
    missed: string[] = [];
  let verb = "";
  const full = (p: string) => p.replace(/"(\d+)"/g, (_, i) => `"${quoted[Number(i)]}"`);
  for (const p of parts) {
    // "remove the ums and the first 5 seconds": the second half borrows the verb
    const c = clause(full(p), s) ?? (verb ? clause(full(`${verb} ${p}`), s) : null);
    if (c) steps.push(...c);
    else missed.push(full(p));
    verb = p.match(/^(cut|remove|delete|trim|drop|lose|keep|add|make|mute|speed up|slow down|zoom)\b/)?.[1] ?? verb;
  }
  return { steps, missed };
}

/** Works out the transcript steps, and returns operations that apply to the sequence as it is now. */
export function expand(
  plan: Step[],
  s: Scene,
): { ops: Op[]; output: Output; notes: string[]; marks: Range[]; undo: boolean; export: boolean } {
  const cuts: Range[] = [],
    ops: Op[] = [],
    notes: string[] = [],
    end = duration(s.seq);
  let output: Output = {},
    undo = false,
    exp = false;
  const need = () => {
    if (s.words.length) return true;
    if (!notes.includes("That needs a transcript. Press Transcribe first."))
      notes.push("That needs a transcript. Press Transcribe first.");
    return false;
  };
  const total = (r: Range[]) =>
    tidy(r, end)
      .reduce((t, [a, b]) => t + b - a, 0)
      .toFixed(1);
  for (const st of plan) {
    if (st.tool === "op") {
      if (st.op.op === "cut") cuts.push(...st.op.ranges.map(([a, b]): Range => [snap(a, s.words), snap(b, s.words)]));
      else if (st.op.op === "short" || st.op.op === "keep")
        ops.push({ ...st.op, ranges: st.op.ranges.map(([a, b]): Range => [snap(a, s.words), snap(b, s.words)]) });
      else ops.push(st.op);
    } else if (st.tool === "output") output = { ...output, ...st.output };
    else if (st.tool === "scenes") {
      let t = 0,
        n = 0;
      for (const c of s.seq.clips) {
        for (const x of s.assets[c.asset]?.scenes ?? [])
          if (x > c.in + 0.1 && x < c.out - 0.1) {
            ops.push({ op: "split", at: t + (x - c.in) / c.speed });
            n++;
          }
        t += (c.out - c.in) / c.speed;
      }
      notes.push(n ? `${n} scene ${n === 1 ? "change" : "changes"} found` : "No scene changes found");
    } else if (st.tool === "undo") undo = true;
    else if (st.tool === "export") exp = true;
    else if (need()) {
      const say = (r: Range[], one: string, many: string, none: string) => {
        cuts.push(...r);
        notes.push(r.length ? `${r.length} ${r.length === 1 ? one : many}, ${total(r)} s` : none);
      };
      if (st.tool === "pauses") {
        const a = st.from ?? 0,
          b = st.to ?? end;
        say(
          pauses(s.words, end, st.max ?? 0.6)
            .filter((r) => r[0] < b && r[1] > a)
            .map(([x, y]): Range => [Math.max(x, a), Math.min(y, b)]),
          "pause shortened",
          "pauses shortened",
          "No long pauses",
        );
      }
      if (st.tool === "fillers") say(fillers(s.words), "filler word", "filler words", "No filler words");
      if (st.tool === "retakes") say(retakes(s.words), "repeated take", "repeated takes", "No repeated takes");
      if (st.tool === "hook") {
        const inside = (r: Range[]) => r.filter((x) => x[0] < st.seconds);
        say(
          [...inside(retakes(s.words)), ...inside(fillers(s.words)), ...inside(pauses(s.words, end, 0.3, 0.12))],
          "cut in the opening",
          "cuts in the opening",
          "The opening is already tight",
        );
      }
    }
  }
  // cuts go last, so every other time still refers to the timeline on screen
  const keeps = ops.flatMap((o) => (o.op === "keep" ? o.ranges : []));
  if (keeps.length) ops.splice(0, ops.length, ...ops.filter((o) => o.op !== "keep"), ...[]);
  if (keeps.length) cuts.push(...invert(keeps, end));
  const news = ops.filter((o) => o.op !== "short"),
    made = ops.filter((o) => o.op === "short"),
    changesTime = news.filter((o) => o.op === "speed" || o.op === "keep"),
    still = news.filter((o) => o.op !== "speed" && o.op !== "keep");
  return {
    ops: [
      ...made.flatMap((o) => {
        // a short leaves out what the same plan cuts
        const left = o.op === "short" ? invert([...invert(o.ranges, end), ...cuts], end) : [];
        return o.op === "short" && left.length ? [{ ...o, ranges: left }] : [];
      }),
      ...still,
      ...(cuts.length ? [{ op: "cut", ranges: tidy(cuts, end) } as Op] : []),
      ...changesTime.map((o) => (o.op === "speed" ? shift(o, cuts, end) : o)),
    ],
    output,
    notes,
    marks: tidy([...cuts, ...(keeps.length ? invert(keeps, end) : [])], end),
    undo,
    export: exp,
  };
}
function shift(o: Extract<Op, { op: "speed" }>, cuts: Range[], end: number): Op {
  const gone = (t: number) => {
    let x = 0;
    const seen: Range[] = [];
    for (const [a, b] of [...cuts].sort((p, q) => p[0] - q[0])) {
      const l = seen.at(-1),
        s = l ? Math.max(a, l[1]) : a;
      if (b > s) {
        x += Math.max(0, Math.min(b, t) - Math.min(s, t));
        seen.push([s, b]);
      }
    }
    return x;
  };
  return { ...o, from: o.from - gone(o.from), to: Math.min(end, o.to) - gone(Math.min(end, o.to)) };
}

/** The language model's answer is a suggestion from outside: keep only steps that make sense for this project. */
export function vet(raw: unknown, s: Scene, mostShorts = 5): Plan {
  const r = raw as { say?: unknown; steps?: unknown },
    end = duration(s.seq),
    ls = lines(s.words),
    steps: Step[] = [],
    notes: string[] = [],
    found: { score: number; step: Step }[] = [];
  const num = (x: unknown, a: number, b: number) =>
    typeof x === "number" && Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : null;
  for (const v of Array.isArray(r?.steps) ? r.steps.slice(0, 40) : []) {
    if (!v || typeof v !== "object") continue;
    const x = v as Record<string, unknown>,
      from = num(x.from, 0, end) ?? 0,
      to = num(x.to, 0, end) || end,
      val = num(x.value, 0, 10),
      text = typeof x.text === "string" ? x.text.trim() : "";
    const picked = (Array.isArray(x.lines) ? x.lines : [])
        .map((i) => ls.find((l) => l.i === i))
        .filter((l): l is NonNullable<typeof l> => !!l),
      spans: Range[] = picked.length
        ? picked.map((l) => [l.a, ls.find((n) => n.i === l.i + 1 && picked.includes(n))?.a ?? l.b])
        : to > from
          ? [[from, to]]
          : [];
    const asset = Object.values(s.assets).find((a) => a.name === text);
    switch (x.do) {
      case "cut":
        if (spans.length && spans.reduce((t, [a, b]) => t + b - a, 0) < end * 0.98)
          steps.push(op({ op: "cut", ranges: spans }));
        else notes.push("Skipped a cut that would have removed everything.");
        break;
      case "keep":
        if (picked.length) steps.push(op({ op: "keep", ranges: spans }));
        break;
      case "short":
        if (picked.length)
          found.push({ score: val ?? 5, step: op({ op: "short", name: text || "Short", ranges: spans }) });
        break;
      case "pauses":
        steps.push({ tool: "pauses", from, to });
        break;
      case "fillers":
        steps.push({ tool: "fillers" });
        break;
      case "retakes":
        steps.push({ tool: "retakes" });
        break;
      case "speed":
        if (val && val >= 0.1) steps.push(op({ op: "speed", from, to, factor: val }));
        break;
      case "zoom":
        if (val) steps.push(op({ op: "zoom", from, to, scale: Math.max(1, val) }));
        break;
      case "volume":
        if (val !== null) steps.push(op({ op: "volume", from, to, gain: val }));
        break;
      case "text":
        if (text)
          steps.push(
            op({
              op: "text",
              text,
              from,
              to: Math.min(to, from + 12),
              place: x.place === "top" || x.place === "bottom" ? x.place : "middle",
            }),
          );
        break;
      case "captions":
        steps.push(op({ op: "captions", style: text === "off" || text === "bold" ? text : "clean" }));
        break;
      case "aspect":
        if (["16:9", "9:16", "1:1", "4:5"].includes(text)) steps.push(op({ op: "aspect", aspect: text as Aspect }));
        break;
      case "look": {
        const k = ({ brightness: "light", contrast: "contrast", saturation: "colour", warmth: "warmth" } as const)[
          text as "brightness"
        ];
        if (k && typeof x.value === "number") steps.push(op({ op: "look", patch: { [k]: x.value } }));
        break;
      }
      case "steady":
        steps.push(op({ op: "steady", on: true }));
        break;
      case "broll":
        if (asset && asset.kind !== "audio")
          steps.push(
            op({
              op: "overlay",
              asset: asset.id,
              from,
              to: Math.min(to, from + 15),
              place: x.place === "corner" ? "corner" : "full",
            }),
          );
        else notes.push(`There's no file called "${text}" to use.`);
        break;
      case "music":
        if (asset && asset.kind !== "image")
          steps.push(op({ op: "music", asset: asset.id, gain: val ?? 0.35, duck: true }));
        else notes.push("Add a music file first.");
        break;
      case "clean":
        steps.push(op({ op: "clean", on: true }));
        break;
      case "scenes":
        steps.push({ tool: "scenes" });
        break;
      case "output":
        steps.push({
          tool: "output",
          output: {
            ...([1080, 1440, 2160, 4320].includes(Number(x.value))
              ? { height: Number(x.value), detail: "ai" as const }
              : {}),
            ...([24, 25, 30, 50, 60].includes(Number(text))
              ? { fps: Number(text), motion: Number(text) >= 50 ? ("ai" as const) : undefined }
              : {}),
          },
        });
        break;
    }
  }
  steps.unshift(
    ...found
      .sort((a, b) => b.score - a.score)
      .slice(0, mostShorts)
      .map((f) => f.step),
  );
  return { say: typeof r?.say === "string" ? r.say.slice(0, 400) : "", steps, notes };
}

/** The transcript as the language model sees it, in parts that fit a free plan's limit. */
export function script(words: Word[], most = 13000): string[] {
  const out: string[] = [];
  let cur = "";
  for (const l of lines(words)) {
    const row = `${l.i} ${l.a.toFixed(1)}-${l.b.toFixed(1)} ${l.text}\n`;
    if (cur && cur.length + row.length > most) {
      out.push(cur);
      cur = "";
    }
    cur += row;
  }
  return cur ? [...out, cur] : out;
}
/** One plan from the answers to each part: steps for the whole video are kept once. */
export function merge(parts: unknown[]): unknown {
  const seen = new Set<string>(),
    steps: unknown[] = [],
    say: string[] = [];
  for (const p of parts as { say?: string; steps?: { do?: string }[] }[]) {
    if (p?.say) say.push(p.say);
    for (const s of Array.isArray(p?.steps) ? p.steps : []) {
      const whole = [
        "fillers",
        "retakes",
        "captions",
        "aspect",
        "look",
        "steady",
        "music",
        "output",
        "clean",
        "scenes",
      ].includes(s?.do ?? "");
      if (whole && seen.has(s.do!)) continue;
      if (whole) seen.add(s.do!);
      steps.push(s);
    }
  }
  return { say: say[0] ?? "", steps };
}

const mmss = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
/** What an operation does, in words. */
export function describe(o: Op, assets: Record<string, Asset>): string {
  const sum = (r: Range[]) => r.reduce((t, [a, b]) => t + b - a, 0).toFixed(1),
    at = (a: number, b: number) => `${mmss(a)} to ${mmss(b)}`,
    n = (id: string) => assets[id]?.name ?? "a file";
  switch (o.op) {
    case "append":
      return `Add ${n(o.asset)}`;
    case "cut":
      return o.ranges.length === 1
        ? `Cut ${at(...o.ranges[0])}`
        : `Make ${o.ranges.length} cuts, ${sum(o.ranges)} s in all`;
    case "keep":
      return `Keep ${sum(o.ranges)} s and cut the rest`;
    case "split":
      return `Split at ${mmss(o.at)}`;
    case "drop":
      return "Delete";
    case "move":
      return "Move a clip";
    case "clip":
      return Object.keys(o.patch).some((k) => k === "in" || k === "out")
        ? "Trim a clip"
        : `Change a clip's ${Object.keys(o.patch)
            .map((k) => ({ gain: "volume", steady: "stabilising", pan: "framing" })[k] ?? k)
            .join(" and ")}`;
    case "speed":
      return `Play ${at(o.from, o.to)} at ${+o.factor.toFixed(2)}×`;
    case "zoom":
      return `Zoom to ${+o.scale.toFixed(2)}× from ${at(o.from, o.to)}`;
    case "volume":
      return o.gain === 0
        ? `Mute ${at(o.from, o.to)}`
        : `Set the volume to ${Math.round(o.gain * 100)}% from ${at(o.from, o.to)}`;
    case "steady":
      return o.on ? "Take out the camera shake" : "Stop stabilising";
    case "clean":
      return o.on ? "Clean up the voice" : "Stop cleaning up the voice";
    case "look":
      return `Adjust the ${Object.keys(o.patch)
        .map((k) => ({ light: "brightness", colour: "colour" })[k] ?? k)
        .join(" and ")}`;
    case "aspect":
      return `Change the shape to ${o.aspect}`;
    case "captions":
      return o.style === "off" ? "Remove captions" : `Add ${o.style} captions`;
    case "text":
      return `Put "${o.text}" on screen at ${mmss(o.from)}`;
    case "overlay":
      return `Show ${n(o.asset)} from ${at(o.from, o.to)}`;
    case "over":
      return "Move or resize a layer";
    case "music":
      return `Add ${n(o.asset)} as music`;
    case "track":
      return "Change the music";
    case "short":
      return `Make "${o.name}", ${sum(o.ranges)} s, vertical`;
    case "open":
      return "Switch cut";
    case "rename":
      return "Rename the project";
  }
}
