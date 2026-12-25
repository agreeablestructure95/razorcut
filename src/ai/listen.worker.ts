/** Speech to text with Whisper, off the main thread. The sound never leaves the computer; only the model is downloaded, once. */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
const wasm = env.backends.onnx.wasm!;
wasm.wasmPaths = {
  mjs: new URL("/runtime/speech/ort-wasm-simd-threaded.asyncify.mjs", self.location.origin).href,
  wasm: new URL("/runtime/speech/ort-wasm-simd-threaded.asyncify.wasm", self.location.origin).href,
};
wasm.numThreads = self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;
let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
const load = (gpu: boolean) =>
  (asr ??= pipeline("automatic-speech-recognition", "onnx-community/whisper-base_timestamped", {
    device: gpu ? "webgpu" : "wasm",
    dtype: gpu ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8",
    progress_callback: (p: { status: string; loaded?: number; total?: number; file?: string }) => {
      if (p.status === "progress" && p.total) postMessage({ load: { file: p.file, loaded: p.loaded, total: p.total } });
    },
  }) as Promise<AutomaticSpeechRecognitionPipeline>);
onmessage = async ({
  data,
}: MessageEvent<{ id: number; audio: Float32Array; gpu: boolean; language?: string; words: boolean }>) => {
  try {
    const run = await load(data.gpu),
      r = (await run(data.audio, {
        return_timestamps: data.words ? "word" : false,
        language: data.language,
        task: "transcribe",
      } as never)) as { text: string; chunks?: { text: string; timestamp: [number, number | null] }[] };
    postMessage({
      id: data.id,
      text: r.text.trim(),
      words: (r.chunks ?? [])
        .map((c) => ({ text: c.text.trim(), a: c.timestamp[0], b: c.timestamp[1] ?? c.timestamp[0] + 0.3 }))
        .filter((w) => w.text),
    });
  } catch (e) {
    asr = null;
    postMessage({ id: data.id, error: (e as Error).message });
  }
};
