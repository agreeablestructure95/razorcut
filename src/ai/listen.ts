import { AudioBufferSink } from "mediabunny";
import { sources } from "../core/media";
import type { Asset, Word } from "../core/model";
import { hasGpu } from "./onnx";
type Reply = {
  id?: number;
  text?: string;
  words?: Word[];
  error?: string;
  load?: { file: string; loaded: number; total: number };
};
let worker: Worker | null = null,
  n = 0;
const waiting = new Map<number, { ok: (r: Reply) => void; no: (e: Error) => void }>(),
  files = new Map<string, { loaded: number; total: number }>();
let onLoad: ((share: number) => void) | null = null;
function start() {
  if (worker) return worker;
  worker = new Worker(new URL("./listen.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (data.load) {
      files.set(data.load.file, data.load);
      const v = [...files.values()];
      onLoad?.(v.reduce((s, f) => s + f.loaded, 0) / v.reduce((s, f) => s + f.total, 0));
      return;
    }
    const w = waiting.get(data.id!);
    waiting.delete(data.id!);
    data.error ? w?.no(new Error(data.error)) : w?.ok(data);
  };
  worker.onerror = () => {
    for (const w of waiting.values())
      w.no(new Error("Speech recognition stopped working. Reload the page and try again."));
    waiting.clear();
    worker = null;
  };
  return worker;
}
async function hear(audio: Float32Array, words: boolean, language?: string) {
  const id = ++n,
    gpu = await hasGpu();
  return new Promise<Reply>((ok, no) => {
    waiting.set(id, { ok, no });
    start().postMessage({ id, audio, gpu, words, language }, [audio.buffer]);
  });
}

async function mono(bufs: { buffer: AudioBuffer; timestamp: number }[], from: number, to: number) {
  const c = new OfflineAudioContext(1, Math.max(1, Math.ceil((to - from) * 16000)), 16000);
  for (const { buffer, timestamp } of bufs) {
    const s = c.createBufferSource();
    s.buffer = buffer;
    s.connect(c.destination);
    const at = timestamp - from;
    if (at >= 0) s.start(at);
    else if (-at < buffer.duration) s.start(0, -at);
  }
  return (await c.startRendering()).getChannelData(0);
}
/** Splits at the quietest moment near the end of each half minute, so no word is cut in two. */
export async function transcribe(
  a: Asset,
  on: (stage: string, share: number, words: Word[]) => void,
  stop: AbortSignal,
  language?: string,
): Promise<Word[]> {
  const track = sources.get(a.id)?.audio;
  if (!track) throw new Error(`${a.name} has no sound to transcribe.`);
  const out: Word[] = [],
    sink = new AudioBufferSink(track);
  let from = 0;
  onLoad = (s) => on("Downloading the speech model (once)", s, out);
  while (from < a.dur - 0.2) {
    if (stop.aborted) return out;
    const far = Math.min(a.dur, from + 28),
      bufs = [];
    for await (const b of sink.buffers(from, far)) bufs.push(b);
    let pcm = await mono(bufs, from, far),
      to = far;
    if (far < a.dur) {
      let best = Infinity,
        at = pcm.length;
      for (let i = 18 * 16000; i + 3200 < pcm.length; i += 800) {
        let e = 0;
        for (let j = i; j < i + 3200; j += 4) e += pcm[j] * pcm[j];
        if (e < best) {
          best = e;
          at = i + 1600;
        }
      }
      to = from + at / 16000;
      pcm = pcm.slice(0, at);
    }
    const start = from,
      r = pcm.some((v) => Math.abs(v) > 0.004) ? await hear(new Float32Array(pcm), true, language) : { words: [] };
    let last = start;
    for (const w of r.words ?? []) {
      const x = { text: w.text, a: Math.max(last, start + w.a), b: Math.min(to, start + w.b) };
      if (x.b <= x.a) x.b = x.a + 0.08;
      if (/^[[(].*[\])]$|^♪/.test(x.text)) continue;
      out.push(x);
      last = x.a;
    }
    from = to;
    on("Listening", from / a.dur, out);
  }
  onLoad = null;
  return out;
}
/** One spoken request from the microphone. */
export async function listenFor(
  stream: MediaStream,
  until: Promise<void>,
  onLoading: (s: number) => void,
): Promise<string> {
  const rec = new MediaRecorder(stream),
    parts: Blob[] = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const ended = new Promise<void>((r) => (rec.onstop = () => r()));
  rec.start();
  await until;
  rec.stop();
  await ended;
  stream.getTracks().forEach((t) => t.stop());
  const c = new AudioContext(),
    b = await c.decodeAudioData(await new Blob(parts, { type: rec.mimeType }).arrayBuffer());
  void c.close();
  onLoad = onLoading;
  const pcm = await mono([{ buffer: b, timestamp: 0 }], 0, b.duration);
  if (pcm.length < 4800) return "";
  return (await hear(new Float32Array(pcm), false)).text ?? "";
}
