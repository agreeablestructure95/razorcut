// Builds the site and its one function in Vercel's output format, so what's deployed is what was tested.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "vite";

const out = ".vercel/output",
  fn = `${out}/functions/api/plan.func`;
rmSync(out, { recursive: true, force: true });
await import("./runtime.mjs");
await build();
mkdirSync(fn, { recursive: true });
cpSync("dist", `${out}/static`, { recursive: true });
await build({
  configFile: false,
  publicDir: false,
  build: {
    ssr: "server/vercel.ts",
    outDir: fn,
    emptyOutDir: false,
    target: "node24",
    rollupOptions: { output: { entryFileNames: "index.mjs" } },
  },
});
writeFileSync(`${fn}/package.json`, '{"type":"module"}');
writeFileSync(
  `${fn}/.vc-config.json`,
  JSON.stringify({
    runtime: "nodejs24.x",
    handler: "index.mjs",
    launcherType: "Nodejs",
    shouldAddHelpers: false,
    maxDuration: 60,
  }),
);
const policy =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob: data: https://huggingface.co https://*.huggingface.co https://*.hf.co; frame-ancestors 'none'";
writeFileSync(
  `${out}/config.json`,
  JSON.stringify({
    version: 3,
    routes: [
      {
        src: "/assets/(.*)",
        headers: { "cache-control": "public, max-age=31536000, immutable" },
        continue: true,
      },
      {
        src: "/(runtime|models|fonts|sample)/(.*)",
        headers: { "cache-control": "public, max-age=604800" },
        continue: true,
      },
      {
        src: "/(.*)",
        headers: {
          "cross-origin-opener-policy": "same-origin",
          "cross-origin-embedder-policy": "credentialless",
          "content-security-policy": policy,
          "x-content-type-options": "nosniff",
          "referrer-policy": "strict-origin-when-cross-origin",
          "permissions-policy": "microphone=(self), camera=(), geolocation=()",
        },
        continue: true,
      },
      { handle: "filesystem" },
    ],
  }),
);
