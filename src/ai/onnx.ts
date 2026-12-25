/** Runs the picture models on this computer's own graphics chip, or slowly on its processor if there's none. */
import type * as Ort from "onnxruntime-web/webgpu";
let ready: Promise<{ ort: typeof Ort; gpu: boolean }> | null = null;
export const hasGpu = async () => {
  try {
    const a = await navigator.gpu?.requestAdapter();
    return !!a && !a.info?.isFallbackAdapter;
  } catch {
    return false;
  }
};
const runtime = () =>
  (ready ??= (async () => {
    const at = new URL("runtime/picture/", document.baseURI).href,
      ort = (await import(/* @vite-ignore */ `${at}ort.webgpu.bundle.min.mjs`)) as typeof Ort;
    ort.env.wasm.wasmPaths = { wasm: `${at}ort-wasm-simd-threaded.asyncify.wasm` };
    ort.env.logLevel = "error";
    ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;
    return { ort, gpu: await hasGpu() };
  })());
const open = new Map<string, Promise<Ort.InferenceSession>>();
export async function model(name: string) {
  const { ort, gpu } = await runtime();
  let s = open.get(name);
  if (!s)
    open.set(
      name,
      (s = ort.InferenceSession.create(new URL(`models/${name}.onnx`, document.baseURI).href, {
        executionProviders: gpu ? ["webgpu", "wasm"] : ["wasm"],
      })),
    );
  return { ort, gpu, session: await s };
}

export const sheet = (w: number, h: number) => {
  const c = new OffscreenCanvas(w, h);
  return { c, x: c.getContext("2d", { willReadFrequently: true })! };
};
export function toTensor(d: ImageData) {
  const n = d.width * d.height,
    o = new Float32Array(n * 3),
    p = d.data;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    o[i] = p[j] / 255;
    o[i + n] = p[j + 1] / 255;
    o[i + 2 * n] = p[j + 2] / 255;
  }
  return o;
}
export function toImage(o: Float32Array, w: number, h: number) {
  const n = w * h,
    d = new ImageData(w, h),
    p = d.data;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    p[j] = o[i] * 255 + 0.5;
    p[j + 1] = o[i + n] * 255 + 0.5;
    p[j + 2] = o[i + 2 * n] * 255 + 0.5;
    p[j + 3] = 255;
  }
  return d;
}
