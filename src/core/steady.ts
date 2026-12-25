/** Takes the shake out of handheld footage: measures how the camera moved, then moves the picture the other way. */
export interface Move {
  x: number;
  y: number;
  r: number;
} // since the frame before, in pixels and radians
export function grey(d: Uint8ClampedArray) {
  const o = new Float32Array(d.length / 4);
  for (let i = 0, j = 0; i < o.length; i++, j += 4) o[i] = 0.3 * d[j] + 0.59 * d[j + 1] + 0.11 * d[j + 2];
  return o;
}
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1] ?? 0;
};

export function movement(a: Float32Array, b: Float32Array, w: number, h: number, B = 14, R = 9): Move {
  const v: { cx: number; cy: number; x: number; y: number }[] = [];
  for (let gy = 0; gy < 5; gy++)
    for (let gx = 0; gx < 8; gx++) {
      const x0 = Math.round(R + 1 + ((w - 2 * R - 2 - B) * gx) / 7),
        y0 = Math.round(R + 1 + ((h - 2 * R - 2 - B) * gy) / 4);
      let m = 0,
        q = 0;
      for (let y = 0; y < B; y++)
        for (let x = 0; x < B; x++) {
          const p = a[(y0 + y) * w + x0 + x];
          m += p;
          q += p * p;
        }
      if (q / (B * B) - (m / (B * B)) ** 2 < 30) continue; // nothing here to follow
      const cost = (dx: number, dy: number) => {
        let s = 0;
        for (let y = 0; y < B; y++)
          for (let x = 0; x < B; x++) {
            const e = a[(y0 + y) * w + x0 + x] - b[(y0 + y + dy) * w + x0 + x + dx];
            s += e * e;
          }
        return s;
      };
      // a rough look on a coarse grid first, then a careful one around the best place
      const rough = (dx: number, dy: number) => {
        let s = 0;
        for (let y = 0; y < B; y += 2)
          for (let x = 0; x < B; x += 2) {
            const e = a[(y0 + y) * w + x0 + x] - b[(y0 + y + dy) * w + x0 + x + dx];
            s += e * e;
          }
        return s;
      };
      let best = Infinity,
        bx = 0,
        by = 0,
        rx = 0,
        ry = 0;
      for (let dy = -R + 1; dy < R; dy += 2)
        for (let dx = -R + 1; dx < R; dx += 2) {
          const c = rough(dx, dy);
          if (c < best) {
            best = c;
            rx = dx;
            ry = dy;
          }
        }
      best = Infinity;
      for (let dy = Math.max(-R, ry - 2); dy <= Math.min(R, ry + 2); dy++)
        for (let dx = Math.max(-R, rx - 2); dx <= Math.min(R, rx + 2); dx++) {
          const c = cost(dx, dy);
          if (c < best) {
            best = c;
            bx = dx;
            by = dy;
          }
        }
      if (Math.abs(bx) === R || Math.abs(by) === R) continue;
      const sub = (l: number, r: number) => {
        const d = l - 2 * best + r;
        return d > 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / d)) : 0;
      };
      v.push({
        cx: x0 + B / 2 - w / 2,
        cy: y0 + B / 2 - h / 2,
        x: bx + sub(cost(bx - 1, by), cost(bx + 1, by)),
        y: by + sub(cost(bx, by - 1), cost(bx, by + 1)),
      });
    }
  if (v.length < 6) return { x: 0, y: 0, r: 0 };
  let x = median(v.map((p) => p.x)),
    y = median(v.map((p) => p.y)),
    r = 0;
  for (let k = 0; k < 3; k++) {
    // people and cars move too: keep the blocks that agree
    const near = v.filter((p) => Math.hypot(p.x - (x - r * p.cy), p.y - (y + r * p.cx)) < (k ? 1 : 2.5));
    if (near.length < 5) break;
    let sx = 0,
      sy = 0,
      cx = 0,
      cy = 0;
    for (const p of near) {
      sx += p.x;
      sy += p.y;
      cx += p.cx;
      cy += p.cy;
    }
    const n = near.length;
    cx /= n;
    cy /= n;
    let num = 0,
      den = 0;
    for (const p of near) {
      num += (p.cx - cx) * p.y - (p.cy - cy) * p.x;
      den += (p.cx - cx) ** 2 + (p.cy - cy) ** 2;
    }
    r = den ? num / den : 0;
    x = sx / n + r * cy;
    y = sy / n - r * cx;
  }
  return { x, y, r };
}
/** How different two small grey frames are. A new shot jumps; movement inside one doesn't. */
export const jump = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i += 3) s += Math.abs(a[i] - b[i]);
  return s / (a.length / 3);
};
export const shots = (diffs: number[], fps: number) =>
  diffs.flatMap((d, i) => {
    const near = diffs
        .slice(Math.max(0, i - 12), i + 13)
        .filter((_, k) => k !== Math.min(i, 12))
        .sort((x, y) => x - y),
      usual = near[near.length >> 1] ?? 0;
    return d > 16 && d > usual * 4 + 6 ? [(i + 1) / fps] : [];
  });
/** Correction for each frame, as shares of the width, within what a small crop can hide. */
export function correction(moves: Move[], w: number, fps: number, room = 0.045): number[] {
  const n = moves.length + 1,
    path = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  moves.forEach((m, i) => {
    path[0][i + 1] = path[0][i] + m.x;
    path[1][i + 1] = path[1][i] + m.y;
    path[2][i + 1] = path[2][i] + m.r;
  });
  const s = Math.max(2, fps * 0.5),
    R = Math.ceil(s * 3),
    g = Array.from({ length: R + 1 }, (_, i) => Math.exp(-(i * i) / (2 * s * s)));
  const ease = path.map((p) =>
    Float64Array.from(p, (_, i) => {
      let a = 0,
        b = 0;
      for (let k = -R; k <= R; k++) {
        const j = Math.min(n - 1, Math.max(0, i + k)),
          q = g[Math.abs(k)];
        a += p[j] * q;
        b += q;
      }
      return a / b;
    }),
  );
  const lim = (v: number, m: number) => m * Math.tanh(v / m),
    out: number[] = [];
  for (let i = 0; i < n; i++)
    out.push(
      lim((ease[0][i] - path[0][i]) / w, room),
      lim((ease[1][i] - path[1][i]) / w, room * 0.6),
      lim(ease[2][i] - path[2][i], 0.02),
    );
  return out.map((v) => Math.round(v * 1e5) / 1e5);
}
