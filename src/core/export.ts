/** Renders the finished film, on this computer. */
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  StreamTarget,
  WebMOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  type VideoCodec,
} from "mediabunny";
import { sheet } from "../ai/onnx";
import { between, enlarge, isCut } from "../ai/picture";
import { at, duration, heard, type Asset, type Seq } from "./model";
import { Reel, sources, type Frame } from "./media";
import { draw, size } from "./picture";
import { mix } from "./sound";
import { correction, grey, jump, movement, shots, type Move } from "./steady";

export interface Settings {
  height: number;
  fps: number;
  detail: "fast" | "ai";
  motion: "blend" | "ai" | "off";
}
export interface Progress {
  done: number;
  total: number;
  stage: string;
  left?: number;
}
export class Stopped extends Error {}

/** What this browser can write at a size, best supported first. */
export async function codecs(w: number, h: number) {
  const bitrate = QUALITY_HIGH,
    video = await getFirstEncodableVideoCodec(["avc", "hevc", "av1", "vp9"], { width: w, height: h, bitrate }),
    audio = await getFirstEncodableAudioCodec(video === "vp9" ? ["opus"] : ["aac", "opus"], {
      numberOfChannels: 2,
      sampleRate: 48000,
    });
  return video ? { video: video as VideoCodec, audio, ext: video === "vp9" ? "webm" : "mp4" } : null;
}

/** Goes through a video once, small, for how the camera moves and where shots change. */
export async function watch(
  a: Asset,
  on: (p: Progress) => void,
  stop: AbortSignal,
): Promise<{ stab: number[]; scenes: number[] }> {
  const track = sources.get(a.id)!.video!,
    moves: Move[] = [],
    diffs: number[] = [];
  let last: Float32Array | null = null,
    n = 0;
  const total = Math.round(a.dur * a.fps);
  const small = sheet(160, Math.round((160 * a.h) / a.w));
  for await (const { canvas } of new CanvasSink(track, { width: 160, fit: "contain", poolSize: 2 }).canvases()) {
    if (stop.aborted) throw new Stopped();
    small.x.drawImage(canvas, 0, 0);
    const g = grey(small.x.getImageData(0, 0, small.c.width, small.c.height).data);
    if (last) {
      const d = jump(last, g);
      diffs.push(d);
      moves.push(d > 40 ? { x: 0, y: 0, r: 0 } : movement(last, g, small.c.width, small.c.height));
    }
    last = g;
    if (++n % 30 === 0) {
      on({ done: n, total, stage: "Watching for movement and new shots" });
      await new Promise((r) => setTimeout(r));
    }
  }
  return { stab: correction(moves, 160, a.fps), scenes: shots(diffs, a.fps) };
}

export async function render(
  s: Seq,
  assets: Record<string, Asset>,
  set: Settings,
  on: (p: Progress) => void,
  stop: AbortSignal,
  file?: FileSystemWritableFileStream,
): Promise<{ blob?: Blob; ext: string; w: number; h: number; seconds: number }> {
  const [W, H] = size(s.aspect, set.height),
    use = await codecs(W, H);
  if (!use)
    throw new Error(
      `This browser can't write video at ${W} × ${H}. Try a smaller size, or Chrome on a computer with a newer graphics chip.`,
    );
  const canvas = new OffscreenCanvas(W, H),
    ctx = canvas.getContext("2d", { alpha: false })!,
    words = heard(s, assets),
    end = duration(s),
    total = Math.max(1, Math.round(end * set.fps)),
    t0 = performance.now();
  const target = file ? new StreamTarget(file as unknown as WritableStream, { chunked: true }) : new BufferTarget(),
    out = new Output({
      format:
        use.ext === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: file ? false : "in-memory" }),
      target,
    });
  const picture = new CanvasSource(canvas, {
    codec: use.video,
    bitrate: Math.round(W * H * set.fps * (use.video === "avc" ? 0.1 : 0.07)),
    keyFrameInterval: 2,
  });
  out.addVideoTrack(picture, { frameRate: set.fps });
  const loud = use.audio && [...s.clips, ...s.music].some((c) => sources.get(c.asset)?.audio),
    sound = loud ? new AudioBufferSource({ codec: use.audio!, bitrate: 192_000 }) : null;
  if (sound) out.addAudioTrack(sound);
  const reels = new Map<string, Reel>(),
    reel = (k: string, a: string) => {
      let r = reels.get(k);
      if (!r) reels.set(k, (r = new Reel(a)));
      return r;
    };
  let held: { key: string; frame: Frame } | null = null;
  /** The source frame for a moment, with movement filled in and detail added if asked for. */
  const main = async (t: number): Promise<Frame | null> => {
    const p = at(s, t);
    if (!p) return null;
    let f = await reel(p.clip.asset, p.clip.asset).at(p.source);
    if (!f) return null;
    let key = `${p.clip.asset} ${f.t}`;
    const gap = f.next ? f.next.t - f.t : 0,
      k = gap > 0 ? (p.source - f.t) / gap : 0;
    if (
      set.motion !== "off" &&
      f.next &&
      k > 0.06 &&
      k < 0.94 &&
      f.next.t < p.clip.out &&
      !isCut(f.image, f.next.image)
    ) {
      key += ` ${k.toFixed(2)}`;
      if (held?.key === key) return held.frame;
      if (set.motion === "ai") {
        const c = await between(f.image, f.next.image, f.w, f.h, k);
        f = { image: c, w: c.width, h: c.height, t: f.t };
      } else {
        const c = new OffscreenCanvas(f.w, f.h),
          x = c.getContext("2d")!;
        x.drawImage(f.image, 0, 0);
        x.globalAlpha = k;
        x.drawImage(f.next.image, 0, 0);
        f = { image: c, w: f.w, h: f.h, t: f.t };
      }
    }
    if (held?.key === key) return held.frame;
    const need = Math.max(W / f.w, H / f.h) * p.clip.zoom;
    if (set.detail === "ai" && need > 1.05 && !sources.get(p.clip.asset)?.image) {
      const c = await enlarge(f);
      f = { image: c, w: c.width, h: c.height, t: f.t };
    }
    held = { key, frame: f };
    return f;
  };
  try {
    await out.start();
    const voice = sound ? mix(s, assets, words) : null;
    let heardTo = 0;
    for (let i = 0; i < total; i++) {
      if (stop.aborted) throw new Stopped();
      const t = i / set.fps;
      while (voice && heardTo <= t + 0.5 && heardTo < end) {
        const r = await voice.next();
        if (r.done) {
          heardTo = Infinity;
          break;
        }
        await sound!.add(r.value);
        heardTo += r.value.duration;
      }
      const top = new Map<string, Frame | null>();
      for (const o of s.overs)
        if (o.asset && t >= o.start && t < o.start + o.dur)
          top.set(o.id, await reel(o.id, o.asset).at(o.in + t - o.start));
      draw(ctx, W, H, s, assets, t, await main(t), top, words);
      await picture.add(t, 1 / set.fps);
      if (i % 5 === 0 || i === total - 1) {
        const sec = (performance.now() - t0) / 1000;
        on({ done: i + 1, total, stage: "Rendering", left: i > 8 ? (sec / (i + 1)) * (total - i - 1) : undefined });
        if (i % 15 === 0) await new Promise((r) => setTimeout(r));
      }
    }
    on({ done: total, total, stage: "Finishing the file" });
    await out.finalize();
  } catch (e) {
    await out.cancel().catch(() => {});
    throw e;
  } finally {
    for (const r of reels.values()) void r.close();
  }
  return {
    blob: target instanceof BufferTarget ? new Blob([target.buffer!], { type: `video/${use.ext}` }) : undefined,
    ext: use.ext,
    w: W,
    h: H,
    seconds: (performance.now() - t0) / 1000,
  };
}
