import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const mime = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export async function serveStatic(req, res, url, publicDir) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" });
    res.end("Method not allowed");
    return;
  }
  const requested = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  const candidate = path.resolve(publicDir, requested || "index.html");
  if (!candidate.startsWith(`${path.resolve(publicDir)}${path.sep}`) && candidate !== path.resolve(publicDir, "index.html")) {
    res.writeHead(400);
    res.end("Invalid path");
    return;
  }
  let file = candidate;
  try {
    const details = await stat(file);
    if (!details.isFile()) throw new Error("Not a file");
  } catch {
    if (path.extname(requested)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    file = path.join(publicDir, "index.html");
  }
  try {
    const contents = await readFile(file);
    res.writeHead(200, {
      "content-type": mime[path.extname(file)] ?? "application/octet-stream",
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : contents);
  } catch {
    res.writeHead(503);
    res.end("Local app assets are not installed. Restore the bundled public/ directory.");
  }
}
