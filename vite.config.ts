import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import plan from "./server/plan.ts";

const headers = { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "credentialless" }; // lets the AI models use every core
const api: Plugin = {
  name: "api",
  configureServer: (s) => void s.middlewares.use("/api/plan", serve),
  configurePreviewServer: (s) => void s.middlewares.use("/api/plan", serve),
};
async function serve(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) {
  const parts: Buffer[] = [];
  for await (const p of req) parts.push(p as Buffer);
  const r = await plan(
    new Request("http://localhost/api/plan", {
      method: req.method,
      headers: { "content-type": "application/json" },
      body: req.method === "POST" ? Buffer.concat(parts) : undefined,
    }),
  );
  res.writeHead(r.status, { "content-type": "application/json" }).end(await r.text());
}
const lean: Plugin = {
  name: "lean",
  generateBundle: (_, b) => {
    for (const f of Object.keys(b)) if (/ort-wasm.*\.wasm$/.test(f)) delete b[f];
  },
}; // served from /runtime instead
export default defineConfig({
  plugins: [react(), api, lean],
  worker: { format: "es", plugins: () => [lean] },
  server: { headers },
  preview: { headers },
  build: { target: "es2023", chunkSizeWarningLimit: 1500 },
  optimizeDeps: { exclude: ["onnxruntime-web"] },
});
