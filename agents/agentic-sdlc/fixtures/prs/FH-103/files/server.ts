// Fernhill Associate: a plain Node.js HTTP server for the static front end and the JSON API.
import { createServer, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { handleApi } from "./src/api.ts";
import { SECURITY_HEADERS } from "./src/security.ts";

const PUBLIC_DIR = fileURLToPath(new URL("./public/", import.meta.url));
const MANIFEST = fileURLToPath(new URL("./mobile/manifest.webmanifest", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
};

function send(res: ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, { "Content-Type": type, ...SECURITY_HEADERS });
  res.end(body);
}

// Static files are cached for an hour on the store handhelds' flaky Wi-Fi.
function sendStatic(res: ServerResponse, type: string, body: Buffer) {
  res.writeHead(200, { "Content-Type": type, "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" });
  res.end(body);
}

async function readBody(req: import("node:http").IncomingMessage): Promise<unknown> {
  if (req.method !== "POST") return null;
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : null;
}

export function startServer(port = Number(process.env.PORT ?? 4340)) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (url.pathname.startsWith("/api/")) {
        const result = await handleApi(req.method ?? "GET", url, await readBody(req));
        if (result) return send(res, result.status, "application/json", JSON.stringify(result.body));
        return send(res, 404, "application/json", JSON.stringify({ error: "not_found" }));
      }
      if (url.pathname === "/manifest.webmanifest") return send(res, 200, TYPES[".webmanifest"], await readFile(MANIFEST));
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      const file = normalize(join(PUBLIC_DIR, path));
      if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, "text/plain", "forbidden");
      const data = await readFile(file);
      sendStatic(res, TYPES[extname(file)] ?? "application/octet-stream", data);
    } catch {
      send(res, 404, "text/plain", "not found");
    }
  });
  server.listen(port, "127.0.0.1", () => console.log(`Fernhill Associate on http://127.0.0.1:${port}`));
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) startServer();
