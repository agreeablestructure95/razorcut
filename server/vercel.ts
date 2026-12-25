import type { IncomingMessage, ServerResponse } from "node:http";
import plan from "./plan";

/** Vercel hands over Node's request and response; the planner speaks the web's. */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const p of req) {
    size += (p as Buffer).length;
    if (size > 100_000) {
      res.writeHead(413).end();
      return;
    }
    parts.push(p as Buffer);
  }
  const ip =
    String(req.headers["x-real-ip"] ?? req.headers["x-forwarded-for"] ?? "")
      .split(",")[0]
      .trim() || "unknown";
  const r = await plan(
    new Request("http://localhost/api/plan", {
      method: req.method,
      headers: { "content-type": "application/json", "x-real-ip": ip },
      body: req.method === "POST" ? Buffer.concat(parts) : undefined,
    }),
  );
  res.writeHead(r.status, Object.fromEntries(r.headers)).end(await r.text());
}
