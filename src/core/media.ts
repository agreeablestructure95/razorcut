/** Reading files. Nothing is uploaded: files are read, decoded and kept in this browser's own storage. */
import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  CanvasSink,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
} from "mediabunny";
import { uid, type Asset } from "./model";

export interface Source {
  file: Blob;
  url?: string;
  video?: InputVideoTrack;
  audio?: InputAudioTrack;
  image?: ImageBitmap;
  thumbs?: HTMLCanvasElement[];
}
export const sources = new Map<string, Source>();
export const PEAKS = 25; // loudness samples a second, for the waveform

export async function open(file: Blob, name: string, known?: Asset): Promise<Asset> {
  const id = known?.id ?? uid("a");
  if (file.type.startsWith("image/")) {
    const image = await createImageBitmap(file);
    sources.set(id, { file, image });
    return known ?? { id, name, kind: "image", dur: 4, w: image.width, h: image.height, fps: 0 };
  }
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  if (!(await input.canRead())) throw new Error(`${name} isn't a video, sound or picture this browser can open.`);
  const video = (await input.getPrimaryVideoTrack()) ?? undefined,
    audio = (await input.getPrimaryAudioTrack()) ?? undefined;
  if (video && !(await video.canDecode()))
    throw new Error(
      `This browser can't decode the picture in ${name} (${video.codec ?? "unknown format"}). Convert it to H.264 first.`,
    );
  const sound = audio && (await audio.canDecode()) ? audio : undefined;
  if (!video && !sound) throw new Error(`There's nothing playable in ${name}.`);
  sources.set(id, { file, video, audio: sound });
  if (known) return known;
  const dur = await input.computeDuration(),
    fps = video ? Math.round((await video.computePacketStats(120)).averagePacketRate * 1000) / 1000 : 0;
  return {
    id,
    name,
    kind: video ? "video" : "audio",
    dur,
    w: video?.displayWidth ?? 0,
    h: video?.displayHeight ?? 0,
    fps,
  };
}
export async function peaks(id: string, dur: number, on: (p: number[], done: boolean) => void) {
  const track = sources.get(id)?.audio;
  if (!track) return;
  const out = new Array<number>(Math.ceil(dur * PEAKS)).fill(0);
  let last = 0;
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
    const d = buffer.getChannelData(0),
      step = buffer.sampleRate / PEAKS;
    for (let i = 0; i < d.length; i += 4) {
      const k = Math.floor(timestamp * PEAKS + i / step);
      if (k >= 0 && k < out.length) out[k] = Math.max(out[k], Math.abs(d[i]));
    }
    if (timestamp - last > 60) {
      last = timestamp;
      on([...out], false);
    }
  }
  on(
    out.map((x) => Math.round(x * 1000) / 1000),
    true,
  );
}
export async function thumbs(id: string, dur: number, count = Math.min(60, Math.max(4, Math.ceil(dur / 3)))) {
  const s = sources.get(id);
  if (!s?.video || s.thumbs) return;
  s.thumbs = [];
  const sink = new CanvasSink(s.video, { height: 72, fit: "contain" }),
    times = Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * dur);
  for await (const f of sink.canvasesAtTimestamps(times)) {
    const c = document.createElement("canvas"),
      k = f?.canvas;
    if (k) {
      c.width = k.width;
      c.height = k.height;
      c.getContext("2d")!.drawImage(k, 0, 0);
    }
    s.thumbs.push(c);
  }
}

export interface Frame {
  image: CanvasImageSource;
  w: number;
  h: number;
  t: number;
  next?: { image: CanvasImageSource; t: number };
}
/** Frames of one source in order. Going forward reads on; anything else seeks. */
export class Reel {
  private it?: AsyncGenerator<{ canvas: HTMLCanvasElement | OffscreenCanvas; timestamp: number; duration: number }>;
  private cur?: { canvas: HTMLCanvasElement | OffscreenCanvas; timestamp: number };
  private nxt?: typeof this.cur;
  private ended = false;
  constructor(
    private id: string,
    private maxHeight = Infinity,
  ) {}
  async at(t: number): Promise<Frame | null> {
    const s = sources.get(this.id);
    if (!s) return null;
    if (s.image) return { image: s.image, w: s.image.width, h: s.image.height, t: 0 };
    if (!s.video) return null;
    if (!this.cur || t < this.cur.timestamp - 1e-3 || t > this.cur.timestamp + 1.5) await this.seek(s.video, t);
    while (this.nxt && this.nxt.timestamp <= t + 1e-3) {
      this.cur = this.nxt;
      await this.step();
    }
    const c = this.cur;
    return c
      ? {
          image: c.canvas,
          w: c.canvas.width,
          h: c.canvas.height,
          t: c.timestamp,
          next: this.nxt && { image: this.nxt.canvas, t: this.nxt.timestamp },
        }
      : null;
  }
  private async step() {
    const r = this.ended ? null : await this.it!.next();
    if (!r || r.done) {
      this.ended = true;
      this.nxt = undefined;
    } else this.nxt = r.value;
  }
  private async seek(video: InputVideoTrack, t: number) {
    await this.close();
    const h = Math.min(video.displayHeight, this.maxHeight),
      small = h < video.displayHeight;
    this.it = new CanvasSink(video, {
      poolSize: 4,
      ...(small ? { height: 2 * Math.round(h / 2), fit: "contain" as const } : {}),
    }).canvases(t);
    this.ended = false;
    await this.step();
    this.cur = this.nxt;
    await this.step();
  }
  async close() {
    const it = this.it;
    this.it = this.cur = this.nxt = undefined;
    await it?.return(undefined);
  }
}
