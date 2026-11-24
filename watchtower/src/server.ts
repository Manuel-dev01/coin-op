/** Read-only status server: an EN/中文 page, /status.json and /receipts/<claimId>.json. GET only, no input beyond the path. */
import { createServer, type Server } from "node:http";
import { toJson, type Receipt, type Store } from "./store";

type Snapshot = {
  mode: string; hub: string; chainId: number; wallet: string | null; lastPass: { at: string; ok: boolean; block: string } | null;
  counts: Record<string, number>; receipts: Receipt[]; rpcs: { host: string; up: boolean }[];
  tournaments: { tid: string; cabinetId: string; finalized: boolean; fullyPaid: boolean; claims: number; challengeDeadline: string }[];
  alerts: { at: string; level: string; msg: string }[];
};

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STATUS: Record<string, string> = {
  verified: "verified / 已验证", voided: "voided / 已作废", fraud: "fraud, not voided yet / 作弊，尚未作废",
  disagree: "SIM AND CHAIN DISAGREE / 模拟器与链上不一致", error: "NOT verified / 未验证",
};

export function page(s: Snapshot): string {
  const rows = s.receipts.map((r) => {
    const verdict = r.verdict ? `${r.verdict}${r.badChunk === null ? "" : ` @${r.badChunk}`}` : "-";
    return `<tr class="${esc(r.status)}"><td><a href="receipts/${esc(r.claimId)}.json">#${esc(r.claimId)}</a></td><td>${esc(r.tid)}</td><td><code>${esc(r.player)}</code></td><td>${esc(r.score)}</td><td>${esc(STATUS[r.status] ?? r.status)}</td><td>${esc(verdict)}</td><td>${esc(r.gas?.total ?? "-")}</td></tr>`;
  });
  const tids = s.tournaments.map((t) => `<tr><td>${esc(t.tid)}</td><td>${esc(t.cabinetId)}</td><td>${esc(t.claims)}</td><td>${esc(t.challengeDeadline)}</td><td>${t.finalized ? (t.fullyPaid ? "paid / 已支付" : "finalized / 已结算") : "-"}</td></tr>`);
  const alerts = s.alerts.slice(-20).reverse().map((a) => `<li><b>${esc(a.level)}</b> ${esc(a.at)} ${esc(a.msg)}</li>`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="30"><title>COIN-OP watchtower</title>
<style>:root{color-scheme:dark light}body{font:15px/1.5 system-ui;margin:0 auto;max-width:1000px;padding:16px}.w{overflow-x:auto}table{border-collapse:collapse;width:100%}td,th{padding:4px 8px;border-bottom:1px solid #8884;text-align:left}.fraud,.disagree,.error{color:#e5484d}.voided{opacity:.75}code{font-size:12px}</style></head><body>
<h1>COIN-OP watchtower / 瞭望塔</h1>
<p>Every claim is re-run twice: on the bit-exact simulator, and on the chip's own step() on X Layer. / 每个成绩都会重跑两次：比特级一致的模拟器，以及 X Layer 上芯片自身的 step()。</p>
<p>mode / 模式: <b>${esc(s.mode)}</b> · chain ${esc(s.chainId)} · hub <code>${esc(s.hub)}</code><br>last pass / 上次检查: ${esc(s.lastPass ? `${s.lastPass.at} block ${s.lastPass.block} ${s.lastPass.ok ? "OK" : "FAILED / 失败"}` : "-")} · RPC: ${s.rpcs.map((r) => `${esc(r.host)} ${r.up ? "up" : "DOWN"}`).join(", ")}</p>
<p>${Object.entries(s.counts).map(([k, v]) => `${esc(k)}: <b>${esc(v)}</b>`).join(" · ")}</p>
<h2>Claims / 成绩</h2><div class="w"><table><tr><th>claim</th><th>tid</th><th>player / 玩家</th><th>score / 分数</th><th>status / 状态</th><th>verdict / 判定</th><th>gas (estimate / 估算)</th></tr>${rows.join("")}</table></div>
<h2>Tournaments / 锦标赛</h2><div class="w"><table><tr><th>tid</th><th>cabinet</th><th>claims</th><th>challenge deadline (unix)</th><th></th></tr>${tids.join("")}</table></div>
<h2>Alerts / 警报</h2><ul>${alerts.join("") || "<li>-</li>"}</ul>
<p><a href="status.json">status.json</a> · check any claim yourself / 自行验证: <code>coinop verify &lt;claimId&gt;</code></p></body></html>`;
}

export function startServer(opts: { port: number; host: string; snapshot: () => unknown; store: Store }): Promise<Server> {
  const server = createServer((req, res) => {
    const send = (code: number, type: string, body: string) => {
      res.writeHead(code, { "content-type": type, "cache-control": "no-store", "access-control-allow-origin": "*", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    try {
      if (req.method !== "GET" && req.method !== "HEAD") return send(405, "text/plain", "read-only");
      const path = (req.url ?? "/").split("?")[0]!;
      if (path === "/") return send(200, "text/html; charset=utf-8", page(opts.snapshot() as Snapshot));
      if (path === "/status.json") return send(200, "application/json", toJson(opts.snapshot()));
      const m = /^\/receipts\/(\d{1,20})\.json$/.exec(path);
      const r = m && opts.store.receipt(m[1]!);
      return r ? send(200, "application/json", toJson(r)) : send(404, "text/plain", "not found");
    } catch {
      return send(500, "text/plain", "error");
    }
  });
  return new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(opts.port, opts.host, () => ok(server));
  });
}
