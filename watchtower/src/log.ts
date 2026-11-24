/** Logging and alerts. Everything printed or stored goes through `redact`, so a key can never leak through an error text. */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Level = "warn" | "critical";
export type Alert = { at: string; level: Level; key: string; msg: string };

const secrets = new Set<string>();

/** Register a secret. It and its 0x-less / other-case forms are replaced by *** in every later output. */
export function addSecret(s: string): void {
  const bare = s.trim().replace(/^0x/i, "");
  if (bare.length >= 8) for (const v of [bare, bare.toLowerCase(), bare.toUpperCase()]) secrets.add(v);
}

export function redact(s: string): string {
  for (const x of secrets) s = s.split(x).join("***");
  return s;
}

export function errText(e: unknown): string {
  const x = e as { shortMessage?: string; message?: string };
  return redact(String(x?.shortMessage ?? x?.message ?? e)).slice(0, 600);
}

export class Log {
  readonly recent: Alert[] = [];
  private readonly last = new Map<string, number>();

  constructor(
    private readonly opts: { alertFile?: string; webhook?: string; quiet?: boolean; repeatMs?: number } = {},
  ) {
    if (opts.alertFile) mkdirSync(dirname(opts.alertFile), { recursive: true });
  }

  info(msg: string): void {
    if (!this.opts.quiet) console.log(`${new Date().toISOString()} ${redact(msg)}`);
  }

  /** The same key is repeated at most once per `repeatMs` (default 60 s), so a lasting fault keeps shouting without flooding. */
  alert(level: Level, key: string, msg: string): void {
    const now = Date.now();
    const prev = this.last.get(key);
    if (prev !== undefined && now - prev < (this.opts.repeatMs ?? 60_000)) return;
    this.last.set(key, now);
    const a: Alert = { at: new Date(now).toISOString(), level, key, msg: redact(msg) };
    this.recent.push(a);
    if (this.recent.length > 200) this.recent.shift();
    console.error(`${a.at} *** ${level.toUpperCase()} *** [${key}] ${a.msg}`);
    if (this.opts.alertFile) {
      try {
        appendFileSync(this.opts.alertFile, JSON.stringify(a) + "\n");
      } catch (e) {
        console.error(`alert file: ${errText(e)}`);
      }
    }
    if (this.opts.webhook) {
      fetch(this.opts.webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: `COIN-OP watchtower ${level}: ${a.msg}`, ...a }),
        signal: AbortSignal.timeout(10_000),
      }).catch((e) => console.error(`alert webhook: ${errText(e)}`));
    }
  }
}
