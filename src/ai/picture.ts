import { model, sheet, toImage, toTensor } from "./onnx";
import type { Frame } from "../core/media";

/** Four times the size with Real-ESRGAN, in overlapping tiles so any size fits in memory. */
export async function enlarge(f: Frame, tile = 192, pad = 10): Promise<OffscreenCanvas> {
  const { ort, session } = await model("realesr-general-x4v3"),
    src = sheet(f.w, f.h),
    out = sheet(f.w * 4, f.h * 4);
  src.x.drawImage(f.image, 0, 0);
  for (let y = 0; y < f.h; y += tile)
    for (let x = 0; x < f.w; x += tile) {
      const x0 = Math.max(0, x - pad),
        y0 = Math.max(0, y - pad),
        w = Math.min(f.w, x + tile + pad) - x0,
        h = Math.min(f.h, y + tile + pad) - y0;
      const r = await session.run({
          [session.inputNames[0]]: new ort.Tensor("float32", toTensor(src.x.getImageData(x0, y0, w, h)), [1, 3, h, w]),
        }),
        o = r[session.outputNames[0]],
        d = toImage((await o.getData()) as Float32Array, w * 4, h * 4);
      o.dispose();
      out.x.putImageData(
        d,
        x0 * 4,
        y0 * 4,
        (x - x0) * 4,
        (y - y0) * 4,
        Math.min(tile, f.w - x) * 4,
        Math.min(tile, f.h - y) * 4,
      );
    }
  return out.c;
}
const small = sheet(32, 18);
/** Two frames this different are a cut, not movement. */
export function isCut(a: CanvasImageSource, b: CanvasImageSource) {
  const g = (i: CanvasImageSource) => {
      small.x.drawImage(i, 0, 0, 32, 18);
      return small.x.getImageData(0, 0, 32, 18).data;
    },
    p = g(a).slice(),
    q = g(b);
  let s = 0;
  for (let i = 0; i < p.length; i += 4)
    s += Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]);
  return s / (32 * 18 * 3) > 42;
}
/** The moment between two frames, drawn by RIFE from how things moved. */
export async function between(
  a: CanvasImageSource,
  b: CanvasImageSource,
  w: number,
  h: number,
  t: number,
): Promise<OffscreenCanvas> {
  const { ort, session } = await model("rife-4.25-lite"),
    k = Math.min(1, 1080 / Math.min(w, h)),
    iw = Math.round(w * k),
    ih = Math.round(h * k),
    W = Math.ceil(iw / 64) * 64,
    H = Math.ceil(ih / 64) * 64;
  const load = (i: CanvasImageSource) => {
    const s = sheet(W, H);
    s.x.drawImage(i, 0, 0, iw, ih);
    if (W > iw) s.x.drawImage(s.c, iw - 1, 0, 1, ih, iw, 0, W - iw, ih);
    if (H > ih) s.x.drawImage(s.c, 0, ih - 1, W, 1, 0, ih, W, H - ih);
    return new ort.Tensor("float32", toTensor(s.x.getImageData(0, 0, W, H)), [1, 3, H, W]);
  };
  const r = await session.run({
      img0: load(a),
      img1: load(b),
      timestep: new ort.Tensor("float32", new Float32Array([t]), [1, 1, 1, 1]),
    }),
    d = toImage((await r.frame.getData()) as Float32Array, W, H);
  r.frame.dispose();
  const out = sheet(iw, ih);
  out.x.putImageData(d, 0, 0);
  return out.c;
}
