/**
 * Serve a site that is published in a container, read from the chain, the way the TapeKit gateway does: its path rules,
 * its response headers (CSP included), sha256 checked on every file. For looking at a site on a fork before it exists on
 * mainnet. It is NOT the gateway: no Service Worker, one RPC, no activation check.
 *
 *   pnpm exec tsx scripts/rehearsal-site.ts --circuit 1 [--rpc http://127.0.0.1:8549] [--port 8560]
 */
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import * as site from "./publish-deweb.ts";

// TapeKit sw-gateway/serve.js SITE_CSP, as the live gateway sent it on 2026-11-24.
const SITE_CSP =
  "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline' blob: data: https:; " +
  "img-src 'self' blob: data: https:; font-src 'self' blob: data: https:; media-src 'self' blob: data: https:; " +
  "connect-src 'self' blob: data: https: wss:; frame-src 'self' https:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; " +
  "form-action 'self' https:; frame-ancestors 'self'";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? d : process.argv[i + 1]!;
};
const c = await site.connect({ rpc: arg("rpc", "http://127.0.0.1:8549"), circuit: BigInt(arg("circuit", "1")) });
const paths = new Set(await site.listPaths(c));
const fallback = await c.pub.readContract({ address: site.REGISTRY, abi: site.registryAbi, functionName: "fallbackPath", args: [c.container] });
const port = Number(arg("port", "8560"));

createServer(async (req, res) => {
  try {
    const p = site.resolvePath(new URL(req.url!, "http://x").pathname, paths, fallback);
    if (!p) {
      res.writeHead(404).end("not found");
      return;
    }
    const info = await site.fileInfo(c, p);
    const bytes = await site.readFile(c, p, info.size);
    if (`0x${createHash("sha256").update(bytes).digest("hex")}` !== info.sha) {
      res.writeHead(502).end("sha256 mismatch");
      return;
    }
    res.writeHead(200, {
      "content-type": info.contentType, "content-length": bytes.length, "cache-control": "no-cache", "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer", "content-security-policy": SITE_CSP, "x-tape-sha256": info.sha,
    });
    res.end(bytes);
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
}).listen(port, "127.0.0.1", () => console.log(`PID ${process.pid}: ${paths.size} files from ${c.container} at http://127.0.0.1:${port}/ (fallback ${fallback})`));
