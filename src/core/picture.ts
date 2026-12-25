/** Draws one moment of a sequence. The viewer and the export both use this, so what you see is what you get. */
import { SIZE, at, type Asset, type Over, type Seq, type Word } from "./model";
import { captions } from "./speech";
import type { Frame } from "./media";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export const size = (aspect: Seq["aspect"], short: number): [number, number] => {
  const r = SIZE[aspect],
    e = (x: number) => 2 * Math.round(x / 2);
  return r >= 1 ? [e(short * r), e(short)] : [e(short), e(short / r)];
};
export const FONT = '"Barlow Semi Condensed", "Arial Narrow", Arial, sans-serif';
let cache: { words: unknown; list: ReturnType<typeof captions> } | null = null;

function cover(c: Ctx, f: Frame, x: number, y: number, w: number, h: number, zoom = 1, pan = 0) {
  const k = Math.max(w / f.w, h / f.h) * zoom,
    sw = w / k,
    sh = h / k;
  c.drawImage(f.image, ((f.w - sw) / 2) * (1 + pan), (f.h - sh) / 2, sw, sh, x, y, w, h);
}
export function draw(
  c: Ctx,
  W: number,
  H: number,
  s: Seq,
  assets: Record<string, Asset>,
  t: number,
  main: Frame | null,
  top: Map<string, Frame | null>,
  words: Word[],
) {
  const u = Math.min(W, H) / 1080;
  c.save();
  c.fillStyle = "#000";
  c.fillRect(0, 0, W, H);
  const p = at(s, t);
  if (main && p) {
    const l = s.look,
      plain = l.light === 1 && l.contrast === 1 && l.colour === 1 && !l.warmth;
    c.imageSmoothingQuality = "high";
    c.save();
    if (!plain && "filter" in c) c.filter = `brightness(${l.light}) contrast(${l.contrast}) saturate(${l.colour})`;
    const a = assets[p.clip.asset],
      st = p.clip.steady && a?.stab;
    if (st) {
      const i = Math.min(st.length / 3 - 1, Math.round(p.source * a.fps)) * 3;
      c.translate(W / 2 + st[i] * W, H / 2 + st[i + 1] * W);
      c.rotate(st[i + 2]);
      c.scale(STEADY, STEADY);
      c.translate(-W / 2, -H / 2);
    }
    cover(c, main, 0, 0, W, H, p.clip.zoom, p.clip.pan);
    c.restore();
    if (l.warmth) {
      c.save();
      c.globalCompositeOperation = "soft-light";
      c.globalAlpha = Math.abs(l.warmth) * 0.55;
      c.fillStyle = l.warmth > 0 ? "#ff9b2f" : "#2f8cff";
      c.fillRect(0, 0, W, H);
      c.restore();
    }
  }
  for (const o of s.overs) {
    if (t < o.start || t >= o.start + o.dur) continue;
    if (o.kind === "text") title(c, o, W, H, u, t);
    else {
      const f = top.get(o.id);
      if (f)
        o.place === "corner"
          ? cover(c, f, W * 0.66, H * 0.05, W * 0.3, (W * 0.3 * f.h) / f.w)
          : cover(c, f, 0, 0, W, H);
    }
  }
  if (s.captions !== "off" && words.length) {
    if (cache?.words !== words) cache = { words, list: captions(words, s.aspect === "9:16" ? 4 : 7) };
    const cap = cache.list.find((x) => t >= x.a - 0.05 && t < x.b);
    if (cap) caption(c, cap.words, W, H, u, t, s);
  }
  c.restore();
}
export const STEADY = 1.1;
function fold(c: Ctx, text: string, w: number) {
  const out: string[] = [];
  let l = "";
  for (const x of text.split(/\s+/)) {
    const n = l ? `${l} ${x}` : x;
    if (l && c.measureText(n).width > w) {
      out.push(l);
      l = x;
    } else l = n;
  }
  return l ? [...out, l] : out;
}
function title(c: Ctx, o: Over, W: number, H: number, u: number, t: number) {
  const z = 78 * u,
    a = Math.min(1, (t - o.start) / 0.2, (o.start + o.dur - t) / 0.2);
  c.save();
  c.globalAlpha = Math.max(0, a);
  c.font = `600 ${z}px ${FONT}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  const ls = fold(c, o.text ?? "", W * 0.84),
    lh = z * 1.12,
    y =
      o.place === "top"
        ? H * 0.08 + lh / 2
        : o.place === "bottom"
          ? H * 0.86 - lh * (ls.length - 0.5)
          : H / 2 - (lh * (ls.length - 1)) / 2;
  ls.forEach((l, i) => {
    c.lineWidth = z * 0.14;
    c.lineJoin = "round";
    c.strokeStyle = "rgba(0,0,0,.75)";
    c.strokeText(l, W / 2, y + i * lh);
    c.fillStyle = "#fff";
    c.fillText(l, W / 2, y + i * lh);
  });
  c.restore();
}
function caption(c: Ctx, ws: Word[], W: number, H: number, u: number, t: number, s: Seq) {
  const bold = s.captions === "bold",
    z = (bold ? 84 : 52) * u,
    text = ws.map((w) => w.text.trim());
  c.save();
  c.font = `${bold ? 700 : 500} ${z}px ${FONT}`;
  c.textBaseline = "middle";
  c.textAlign = "left";
  c.lineJoin = "round";
  const max = W * 0.86,
    gap = c.measureText(" ").width,
    rows: { w: number; items: { i: number; x: number }[] }[] = [{ w: 0, items: [] }];
  text.forEach((x, i) => {
    const w = c.measureText(x).width;
    let r = rows.at(-1)!;
    if (r.items.length && r.w + gap + w > max) rows.push((r = { w: 0, items: [] }));
    const at = r.items.length ? r.w + gap : 0;
    r.items.push({ i, x: at });
    r.w = at + w;
  });
  const lh = z * 1.22,
    base = H * (s.aspect === "9:16" ? 0.72 : 0.9) - lh * (rows.length - 1);
  rows.forEach((r, k) => {
    const x0 = (W - r.w) / 2,
      y = base + k * lh;
    if (!bold) {
      c.fillStyle = "rgba(0,0,0,.72)";
      c.fillRect(x0 - z * 0.3, y - lh / 2, r.w + z * 0.6, lh);
    }
    for (const { i, x } of r.items) {
      if (bold) {
        c.lineWidth = z * 0.2;
        c.strokeStyle = "#000";
        c.strokeText(text[i], x0 + x, y);
      }
      c.fillStyle = bold && t >= ws[i].a - 0.03 && t < (ws[i + 1]?.a ?? 1e9) ? "#ffd400" : "#fff";
      c.fillText(text[i], x0 + x, y);
    }
  });
  c.restore();
}
