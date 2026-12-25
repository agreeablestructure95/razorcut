/** What can be worked out from the words and the sound alone, without a language model. */
import type { Range, Word } from "./model";
export interface Line {
  i: number;
  a: number;
  b: number;
  text: string;
}
const bare = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}' ]+/gu, "")
    .trim();

/** Sentences: a full stop, a long pause or thirty words ends one. */
export function lines(words: Word[]): Line[] {
  const out: Line[] = [];
  let cur: Word[] = [];
  const close = () => {
    if (cur.length)
      out.push({ i: out.length + 1, a: cur[0].a, b: cur.at(-1)!.b, text: cur.map((w) => w.text.trim()).join(" ") });
    cur = [];
  };
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    if (!next || /[.!?…।]$/.test(w.text.trim()) || next.a - w.b > 0.9 || cur.length >= 30) close();
  });
  return out;
}
/** Pauses longer than `max`, each shortened to `keep` seconds. */
export function pauses(words: Word[], end: number, max = 0.6, keep = 0.25): Range[] {
  if (!words.length) return [];
  const out: Range[] = [];
  const add = (a: number, b: number, l: number, r: number) => {
    if (b - a > max) out.push([a + l, b - r]);
  };
  add(0, words[0].a, 0, 0.15);
  words.forEach((w, i) => add(w.b, words[i + 1]?.a ?? end, keep / 2 + 0.05, i + 1 < words.length ? keep / 2 : 0));
  return out.filter(([a, b]) => b - a > 0.08);
}
export const FILLER = /^(u+m+|u+h+|e+r+m*|h+m+|a+h+|mm+|uh-huh)$/;
export function fillers(words: Word[]): Range[] {
  return words.flatMap((w, i): Range[] => {
    if (!FILLER.test(bare(w.text))) return [];
    const p = words[i - 1],
      n = words[i + 1];
    return [[p ? Math.max(p.b, w.a - 0.05) : w.a, n ? Math.min(n.a, w.b + 0.08) : w.b]];
  });
}
function alike(a: string[], b: string[]) {
  // share of words in common, in order
  const m = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      m[i][j] = a[i - 1] === b[j - 1] ? m[i - 1][j - 1] + 1 : Math.max(m[i - 1][j], m[i][j - 1]);
  return m[a.length][b.length] / Math.max(1, Math.min(a.length, b.length));
}
/** Takes said again soon after. The last one is kept: people stop when they get it right. */
export function retakes(words: Word[], near = 25): Range[] {
  const ls = lines(words),
    w = ls.map((l) =>
      bare(l.text)
        .split(/\s+/)
        .filter((x) => x && !FILLER.test(x)),
    ),
    out: Range[] = [];
  ls.forEach((l, i) => {
    if (w[i].length < 3) return;
    for (let j = i + 1; j < ls.length && ls[j].a - l.b < near; j++) {
      if (w[j].length < 3) continue;
      const cutShort = w[i].length <= w[j].length,
        s = alike(w[i], w[j]);
      if (
        (s >= 0.8 && Math.abs(w[i].length - w[j].length) <= Math.max(2, w[j].length * 0.35)) ||
        (cutShort && w[i].length >= 3 && s >= 0.9 && w[i][0] === w[j][0] && w[i][1] === w[j][1])
      ) {
        out.push([l.a, ls[i + 1].a]);
        break;
      }
    }
  });
  return out;
}
/** Captions of a few words, never crossing a pause or a sentence. */
export function captions(words: Word[], most = 6, longest = 2.6) {
  const out: { a: number; b: number; words: Word[] }[] = [];
  let cur: Word[] = [];
  const close = () => {
    if (cur.length) out.push({ a: cur[0].a, b: cur.at(-1)!.b, words: cur });
    cur = [];
  };
  words.forEach((w, i) => {
    cur.push(w);
    const n = words[i + 1];
    if (!n || cur.length >= most || n.a - w.b > 0.5 || n.b - cur[0].a > longest || /[.!?।]$/.test(w.text.trim()))
      close();
  });
  out.forEach((c, i) => {
    const n = out[i + 1];
    c.b = n && n.a - c.b < 0.5 ? n.a : c.b + 0.25;
  });
  return out;
}
export function srt(words: Word[]) {
  const t = (s: number) => {
    const ms = Math.round(s * 1000);
    return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
  };
  return captions(words, 9, 4)
    .map((c, i) => `${i + 1}\n${t(c.a)} --> ${t(c.b)}\n${c.words.map((w) => w.text.trim()).join(" ")}\n`)
    .join("\n");
}
/** Moves a cut to the nearest gap between words, so none is clipped. */
export function snap(t: number, words: Word[]) {
  const w = words.find((w) => t > w.a && t < w.b);
  return w ? (t - w.a < w.b - t ? w.a : w.b) : t;
}
