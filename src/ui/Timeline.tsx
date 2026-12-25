import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { PEAKS, sources } from "../core/media";
import { active, apply, duration, length, type Asset, type Op, type Range, type Seq } from "../core/model";
import type { Editor } from "./useEditor";

const RULER = 24,
  TOP = 30,
  MAIN = 74,
  LOW = 30,
  GAP = 6,
  PAD = 14,
  HEIGHT = RULER + TOP + MAIN + LOW + GAP * 4;
const yTop = RULER + GAP,
  yMain = yTop + TOP + GAP,
  yLow = yMain + MAIN + GAP;
type Hit = { kind: "clip" | "over" | "music"; id: string; edge: "l" | "r" | null };
type Drag = Hit & { x: number; op: Op | null; moved: boolean };

export function Timeline({
  ed,
  time,
  seek,
  zoom,
}: {
  ed: Editor;
  time: number;
  seek: (t: number) => void;
  zoom: number;
}) {
  const box = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    head = useRef<HTMLDivElement>(null),
    drag = useRef<Drag | null>(null),
    scrub = useRef(false),
    [width, setWidth] = useState(800),
    [draft, setDraft] = useState<Seq | null>(null),
    [scroll, setScroll] = useState(0);
  const seq = draft ?? ed.shown,
    end = Math.max(1, duration(ed.shown)),
    base = (width - PAD * 2) / end,
    px = base * Math.pow(Math.max(1.0001, 160 / base), zoom),
    wide = Math.max(width, end * px + PAD * 2);
  useLayoutEffect(() => {
    const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const c = canvas.current!,
      d = Math.min(2, devicePixelRatio);
    c.width = width * d;
    c.height = HEIGHT * d;
    const x = c.getContext("2d")!;
    x.scale(d, d);
    paint(x, seq, ed.assets, {
      px,
      scroll,
      width,
      selected: ed.selected,
      marks: ed.peek ? [] : (ed.proposal?.marks ?? []),
    });
  }, [seq, ed.assets, ed.selected, ed.proposal, ed.peek, px, scroll, width]);
  useEffect(() => {
    const x = PAD + time * px - scroll;
    if (head.current) head.current.style.transform = `translateX(${x}px)`;
    const b = box.current!;
    if (!scrub.current && !drag.current && wide > width && (x < 0 || x > width - 40))
      b.scrollLeft = Math.max(0, time * px - width * 0.2);
  }, [time, px, scroll, width, wide]);
  // keep the playhead where it is on screen while zooming
  const was = useRef(px);
  useLayoutEffect(() => {
    const b = box.current!;
    if (was.current !== px) {
      b.scrollLeft = time * px - (time * was.current - b.scrollLeft);
      was.current = px;
    }
  }, [px, time]);

  const where = (e: PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      t: Math.max(0, Math.min(end, (e.clientX - r.left + scroll - PAD) / px)),
    };
  };
  const find = useCallback(
    (x: number, y: number): Hit | null => {
      const at = (kind: Hit["kind"], id: string, a: number, b: number): Hit | null => {
        const l = PAD + a * px - scroll,
          r = PAD + b * px - scroll;
        if (x < l - 3 || x > r + 3) return null;
        const g = Math.min(9, (r - l) / 3);
        return { kind, id, edge: x < l + g ? "l" : x > r - g ? "r" : null };
      };
      if (y >= yMain && y < yMain + MAIN) {
        let s = 0;
        for (const c of ed.shown.clips) {
          const h = at("clip", c.id, s, s + length(c));
          if (h) return h;
          s += length(c);
        }
      }
      if (y >= yTop && y < yTop + TOP)
        for (const o of [...ed.shown.overs].reverse()) {
          const h = at("over", o.id, o.start, o.start + o.dur);
          if (h) return h;
        }
      if (y >= yLow && y < yLow + LOW)
        for (const m of [...ed.shown.music].reverse()) {
          const h = at("music", m.id, m.start, m.start + m.dur);
          if (h) return h;
        }
      return null;
    },
    [ed.shown, px, scroll],
  );
  const down = (e: PointerEvent) => {
    if (e.button) return;
    canvas.current!.setPointerCapture(e.pointerId);
    const p = where(e),
      h = p.y > RULER && !ed.peek ? find(p.x, p.y) : null;
    if (!h) {
      scrub.current = true;
      ed.select(null);
      seek(p.t);
      return;
    }
    ed.select(h.id);
    drag.current = { ...h, x: p.x, op: null, moved: false };
  };
  const move = (e: PointerEvent) => {
    const p = where(e);
    if (scrub.current) return seek(p.t);
    const d = drag.current;
    if (!d) {
      const h = p.y > RULER ? find(p.x, p.y) : null;
      canvas.current!.style.cursor = h ? (h.edge ? "ew-resize" : "grab") : "default";
      return;
    }
    if (!d.moved && Math.abs(p.x - d.x) < 4) return;
    d.moved = true;
    canvas.current!.style.cursor = d.edge ? "ew-resize" : "grabbing";
    const dt = (p.x - d.x) / px;
    let op: Op | null = null;
    const s = ed.shown;
    if (d.kind === "clip") {
      const c = s.clips.find((c) => c.id === d.id)!;
      if (d.edge)
        op = {
          op: "clip",
          id: c.id,
          patch: d.edge === "l" ? { in: Math.max(0, c.in + dt * c.speed) } : { out: c.out + dt * c.speed },
        };
      else {
        let t = 0,
          to = 0;
        for (const k of s.clips) {
          if (k.id !== c.id && p.t > t + length(k) / 2) to++;
          t += length(k);
        }
        op = { op: "move", id: c.id, to };
      }
    }
    if (d.kind === "over") {
      const o = s.overs.find((o) => o.id === d.id)!;
      op = {
        op: "over",
        id: o.id,
        patch:
          d.edge === "l"
            ? {
                start: Math.max(0, Math.min(o.start + dt, o.start + o.dur - 0.2)),
                dur: o.dur - Math.max(-o.start, Math.min(dt, o.dur - 0.2)),
              }
            : d.edge === "r"
              ? {
                  dur: Math.min(
                    o.dur + dt,
                    ed.assets[o.asset ?? ""]?.kind === "video" ? ed.assets[o.asset!].dur - o.in : 1e9,
                  ),
                }
              : { start: Math.min(end - 0.2, o.start + dt) },
      };
    }
    if (d.kind === "music") {
      const m = s.music.find((m) => m.id === d.id)!,
        a = ed.assets[m.asset];
      op = {
        op: "track",
        id: m.id,
        patch:
          d.edge === "l"
            ? (() => {
                const k = Math.max(-Math.min(m.in, m.start), Math.min(dt, m.dur - 0.5));
                return { start: m.start + k, in: m.in + k, dur: m.dur - k };
              })()
            : d.edge === "r"
              ? { dur: Math.max(0.5, Math.min(a.dur - m.in, m.dur + dt)) }
              : { start: Math.max(0, m.start + dt) },
      };
    }
    d.op = op;
    if (op) setDraft(active(apply(ed.history.now, op, ed.assets)));
  };
  const up = (e: PointerEvent) => {
    const d = drag.current;
    scrub.current = false;
    drag.current = null;
    setDraft(null);
    if (d?.op) ed.act(d.op);
    else if (d && !d.moved) seek(where(e).t);
  };

  return (
    <section className="timeline" aria-label="Timeline">
      <div className="reel" ref={box} onScroll={(e) => setScroll(e.currentTarget.scrollLeft)}>
        <div style={{ width: wide, height: HEIGHT }}>
          <div className="stuck" style={{ width }}>
            <canvas
              ref={canvas}
              style={{ width, height: HEIGHT }}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={() => {
                drag.current = null;
                scrub.current = false;
                setDraft(null);
              }}
            />
            <div className="playhead" ref={head} />
          </div>
        </div>
      </div>
    </section>
  );
}

function paint(
  x: CanvasRenderingContext2D,
  s: Seq,
  assets: Record<string, Asset>,
  v: { px: number; scroll: number; width: number; selected: string | null; marks: Range[] },
) {
  const { px, scroll, width } = v,
    X = (t: number) => PAD + t * px - scroll,
    end = duration(s),
    T0 = Math.max(0, (scroll - PAD) / px),
    T1 = (scroll + width) / px;
  x.clearRect(0, 0, width, HEIGHT);
  x.font = '500 12px "Barlow Semi Condensed"';
  x.textBaseline = "middle";
  const gaps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600],
    step = gaps.find((g) => g * px > 62) ?? 3600;
  x.fillStyle = "#3a423e";
  for (let t = Math.floor(T0 / step) * step; t <= T1; t += step) {
    x.fillRect(X(t), RULER - 7, 1, 7);
    for (let k = 1; k < 5; k++) x.fillRect(X(t + (step * k) / 5), RULER - 3, 1, 3);
    x.fillText(
      step < 1
        ? `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`
        : `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, "0")}`,
      X(t) + 4,
      10,
    );
  }
  x.fillStyle = "rgba(28,33,31,.09)";
  x.fillRect(0, yTop, width, TOP);
  x.fillRect(0, yMain, width, MAIN);
  x.fillRect(0, yLow, width, LOW);
  let t = 0;
  for (const c of s.clips) {
    const l = length(c),
      a = X(t),
      w = l * px;
    t += l;
    if (a + w < 0 || a > width) continue;
    const A = assets[c.asset],
      th = sources.get(c.asset)?.thumbs,
      im = sources.get(c.asset)?.image,
      L = Math.max(a, -1),
      R = Math.min(a + w, width + 1);
    x.save();
    x.beginPath();
    x.rect(L, yMain, Math.max(1, R - L - 1), MAIN);
    x.clip();
    x.fillStyle = "#232927";
    x.fillRect(L, yMain, R - L, MAIN);
    const hh = 46,
      tw = A ? Math.max(20, (hh * A.w) / (A.h || 1)) : 60;
    for (let k = Math.max(0, Math.floor(-a / tw)); a + k * tw < R; k++) {
      const src = c.in + (((k + 0.5) * tw) / px) * c.speed,
        f =
          im ??
          th?.[
            Math.min(
              th.length - 1,
              Math.floor((src / A.dur) * Math.ceil(Math.min(60, Math.max(4, Math.ceil(A.dur / 3))))),
            )
          ];
      if (f && f.width) x.drawImage(f, a + k * tw, yMain, tw, hh);
    }
    if (A?.peaks) {
      x.fillStyle = c.gain === 0 ? "#59625e" : "#a9c6bb";
      const y = yMain + hh + (MAIN - hh) / 2;
      for (let q = Math.floor(L); q < R; q++) {
        const i0 = Math.floor((c.in + ((q - a) / px) * c.speed) * PEAKS),
          i1 = Math.max(i0 + 1, Math.floor((c.in + ((q + 1 - a) / px) * c.speed) * PEAKS));
        let m = 0;
        for (let i = i0; i < i1; i++) m = Math.max(m, A.peaks[i] ?? 0);
        const h = Math.max(0.5, Math.min(12, Math.sqrt(m * Math.min(1.5, c.gain || 1)) * 12));
        x.fillRect(q, y - h, 1, h * 2);
      }
    }
    if (c.speed !== 1 && w > 34) {
      x.fillStyle = "#1c211f";
      x.fillRect(a + 4, yMain + 4, 34, 16);
      x.fillStyle = "#fff";
      x.fillText(`${+c.speed.toFixed(2)}×`, a + 8, yMain + 12.5);
    }
    x.restore();
    if (c.id === v.selected) {
      x.strokeStyle = "#f2c200";
      x.lineWidth = 3;
      x.strokeRect(a + 1.5, yMain + 1.5, Math.max(2, w - 4), MAIN - 3);
    }
  }
  const bar = (id: string, a: number, d: number, y: number, h: number, fill: string, label: string) => {
    const l = X(a),
      w = Math.max(3, d * px - 1);
    if (l + w < 0 || l > width) return;
    x.save();
    x.beginPath();
    x.rect(l, y, w, h);
    x.clip();
    x.fillStyle = fill;
    x.fillRect(l, y, w, h);
    x.fillStyle = "#fff";
    x.fillText(label, Math.max(l, 0) + 7, y + h / 2 + 0.5);
    x.restore();
    if (id === v.selected) {
      x.strokeStyle = "#f2c200";
      x.lineWidth = 3;
      x.strokeRect(l + 1.5, y + 1.5, Math.max(1, w - 3), h - 3);
    }
  };
  for (const o of s.overs)
    bar(
      o.id,
      o.start,
      o.dur,
      yTop,
      TOP,
      o.kind === "text" ? "#75508a" : "#1f6f78",
      o.kind === "text" ? (o.text ?? "") : (assets[o.asset ?? ""]?.name ?? ""),
    );
  for (const m of s.music) bar(m.id, m.start, m.dur, yLow, LOW, "#3f6a35", assets[m.asset]?.name ?? "");
  // grease pencil: what the assistant would take out
  for (const [a, b] of v.marks) {
    const l = X(a),
      r = X(b);
    if (r < 0 || l > width) continue;
    let seed = Math.floor(a * 1000) + 3;
    const j = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 5;
    x.fillStyle = "rgba(214,48,28,.34)";
    x.fillRect(l, yMain, Math.max(2, r - l), MAIN);
    x.strokeStyle = "#ff5236";
    x.lineCap = "round";
    x.lineJoin = "round";
    x.lineWidth = 3.2;
    const line = (x0: number, y0: number, x1: number, y1: number) => {
      x.beginPath();
      x.moveTo(x0 + j() / 2, y0);
      x.quadraticCurveTo((x0 + x1) / 2 + j(), (y0 + y1) / 2 + j(), x1 + j() / 2, y1);
      x.stroke();
    };
    line(l, yMain - 4, l, yMain + MAIN + 4);
    if (r - l > 5) line(r, yMain - 4, r, yMain + MAIN + 4);
    for (let q = l; q < r - 6; q += 46) {
      const e = Math.min(r - 2, q + 42);
      line(q + 4, yMain + MAIN - 8, e, yMain + 8);
    }
  }
  if (!s.clips.length) {
    x.fillStyle = "#3a423e";
    x.fillText("Your clips go here", PAD, yMain + MAIN / 2);
  }
  void end;
}
