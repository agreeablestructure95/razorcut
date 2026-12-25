// Copies the model runtimes next to the site. They start their own worker threads from their own file, so a bundler must not touch them.
import { cpSync, mkdirSync, rmSync } from "node:fs";
const web = "node_modules/onnxruntime-web/dist",
  speech = "node_modules/@huggingface/transformers/node_modules/onnxruntime-web/dist";
rmSync("public/runtime", { recursive: true, force: true });
for (const [from, to, files] of [
  [web, "picture", ["ort.webgpu.bundle.min.mjs"]],
  [speech, "speech", ["ort-wasm-simd-threaded.asyncify.mjs"]],
]) {
  mkdirSync(`public/runtime/${to}`, { recursive: true });
  for (const f of [...files, "ort-wasm-simd-threaded.asyncify.wasm"])
    cpSync(`${from}/${f}`, `public/runtime/${to}/${f}`);
}
