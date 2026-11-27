/**
 * Tournament data and actions for the UI. Loaded lazily (it pulls in viem). Screens use the hooks; all rules live in
 * src/engine.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hexToBytes } from "@coin-op/sim";
import { cabinets } from "../cabinets";
import { CHAIN } from "../config/deployments";
import { AttemptStore, type Attempt } from "../engine/attempts";
import { backupFileName, importBackup, makeBackup, type ImportResult } from "../engine/backup";
import { circuitFor, type CabinetDef } from "../engine/cabinet";
import { ChainReader, seedFor, type OnchainCabinet, type TournamentSummary, type TournamentView } from "../engine/chain";
import { ClaimVault, type ClaimScope, type KV, type RevealArgs } from "../engine/claim";
import { ClaimFlow, FlowError, scopeKey, type PreparedCommit, type Sender, type TxResult } from "../engine/claimFlow";
import { canShare } from "../engine/leak";
import { replayToFragment, unpackInputLog } from "../engine/replay";
import { Rpc, type Hex } from "../engine/rpc";
import { derivePlayer, phaseOf, type Address, type Phase, type PlayerState } from "../engine/tournament";
import { WalletError } from "../engine/wallet";
import { chainClock, deployment, leakGuard, observeChainTime, origin, seedBook, storageRisk, store, wallet } from "./app";
import { useWallet } from "./wallet";

// ------------------------------------------------------------------ singletons

/** Reports blocked storage as a thrown error, so the vault refuses instead of pretending. */
const NO_STORE: KV = {
  getItem: () => null,
  setItem: () => {
    throw new Error("storage is not available");
  },
};
type Arena = { reader: ChainReader; vault: ClaimVault; flow: ClaimFlow; attempts: AttemptStore; local: boolean };
let arenaInstance: Arena | null = null;

/** null while the contracts are not deployed. */
export function arena(): Arena | null {
  const d = deployment();
  if (!d) return null;
  if (!arenaInstance) {
    const rpc = new Rpc(d.rpc, { guard: (b) => leakGuard.check(b) });
    const reader = new ChainReader(rpc, { chainId: CHAIN.id, hub: d.hub, engine: d.engine }, observeChainTime);
    const vault = new ClaimVault(store ?? NO_STORE);
    arenaInstance = { reader, vault, flow: new ClaimFlow({ reader, vault, guard: leakGuard }), attempts: new AttemptStore(store), local: d.local };
  }
  return arenaInstance;
}

/** The bundled cabinet that is this on-chain circuit, if any. DEMO cabinets never match. */
export function cabinetFor(c: Pick<OnchainCabinet, "processor" | "circuitId">): CabinetDef | undefined {
  return cabinets.find(
    (d) => !d.demo && d.onchain && d.onchain.processor.toLowerCase() === c.processor.toLowerCase() && BigInt(d.onchain.circuitId) === c.circuitId,
  );
}

const keyOf = (a: Arena, tid: bigint) => `${a.reader.addr.chainId}:${a.reader.addr.hub}:${tid}`.toLowerCase();

/** Remember the seeds of running tournaments so that practice runs on them are not shareable. */
function rememberSeeds(a: Arena, s: Pick<TournamentSummary, "t" | "cabinet">, timestamp: bigint, player: Address | null) {
  const def = cabinetFor(s.cabinet);
  if (!def || !s.t.seeded || timestamp > s.t.end) return;
  if (s.t.perPlayerSeed && !player) return;
  seedBook.remember(def.id, seedFor(s.t, player), keyOf(a, s.t.tid), s.t.end);
}

// ------------------------------------------------------------------ clock

/** Chain time (extrapolated between reads), ticking once a second. null until the first read. */
export function useChainNow(): bigint | null {
  const [now, setNow] = useState(() => chainClock.now());
  useEffect(() => {
    const id = setInterval(() => setNow(chainClock.now()), 1000);
    setNow(chainClock.now());
    return () => clearInterval(id);
  }, []);
  return now;
}

// ------------------------------------------------------------------ polling

export type Loadable<T> = { data: T | null; error: string | null; loading: boolean; refresh: () => Promise<void> };

/** Polls while the page is visible. Keeps the last data on error, and drops results of an outdated request. */
function usePolled<T>(load: (() => Promise<T>) | null, key: string, everyMs: number): Loadable<T> {
  const [s, set] = useState<{ key: string; data: T | null; error: string | null; loading: boolean }>({ key, data: null, error: null, loading: !!load });
  const ref = useRef(load);
  ref.current = load;
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const f = ref.current;
    if (!f) return;
    const n = ++seq.current;
    try {
      const data = await f();
      if (n === seq.current) set({ key, data, error: null, loading: false });
    } catch (e) {
      if (n === seq.current) set((o) => ({ key, data: o.key === key ? o.data : null, error: (e as Error).message, loading: false }));
    }
  }, [key]);
  useEffect(() => {
    set((o) => (o.key === key ? o : { key, data: null, error: null, loading: true }));
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (!document.hidden) await refresh();
      if (!stop) timer = setTimeout(loop, everyMs);
    };
    void loop();
    const onVis = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      seq.current++; // ignore what is still in flight
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [key, everyMs, refresh]);
  return { data: s.key === key ? s.data : null, error: s.error, loading: s.key === key ? s.loading : true, refresh };
}

export function useTournaments(): Loadable<{ total: number; items: TournamentSummary[]; timestamp: bigint }> & { live: boolean } {
  const a = arena();
  const { account } = useWallet();
  const r = usePolled(
    a
      ? async () => {
          const l = await a.reader.list();
          for (const s of l.items) rememberSeeds(a, s, l.timestamp, account);
          return l;
        }
      : null,
    "list",
    20_000,
  );
  return { ...r, live: a !== null };
}

// ------------------------------------------------------------------ one tournament

export type TournamentCtx = {
  a: Arena;
  view: TournamentView;
  now: bigint;
  phase: Phase;
  player: PlayerState | null;
  account: Address | null;
  scope: ClaimScope | null;
  def: CabinetDef | undefined;
  /** The run on this device that matches the on-chain commitment (local lookup; null = not here). */
  myRun: RevealArgs | null;
  /** Replay link for my own run; null until the close was read from the chain. */
  myReplay: string | null;
  refresh: () => Promise<void>;
};

export function useTournament(tid: bigint | null): Loadable<TournamentCtx> & { live: boolean } {
  const a = arena();
  const { account } = useWallet();
  const load = a && tid !== null
    ? async () => {
        const view = await a.reader.view(tid, account);
        rememberSeeds(a, view, view.timestamp, account);
        if (account) a.flow.syncGuard(a.flow.scope(tid, account), view.t.end, view.timestamp, view.player!.seed);
        return view;
      }
    : null;
  const r = usePolled(load, `${tid}:${account}`, 8_000);
  const now = useChainNow();

  // Re-read at once when a deadline passes, so that states do not rest on extrapolated time for long.
  const phaseNow = r.data && now !== null ? phaseOf(r.data.t, now, r.data.legs) : null;
  const { refresh } = r;
  const lastPhase = useRef<string | null>(null);
  useEffect(() => {
    if (lastPhase.current && phaseNow && lastPhase.current !== phaseNow) void refresh();
    lastPhase.current = phaseNow;
  }, [phaseNow, refresh]);

  const data = useMemo<TournamentCtx | null>(() => {
    const view = r.data;
    if (!a || !view || now === null) return null;
    const scope = account && view.player ? a.flow.scope(view.t.tid, account) : null;
    // A claim can only be opened by the contract after a block past `end`; until we read one, stay in the old state.
    const player = view.player ? derivePlayer(view.t, view.player, view.legs, now) : null;
    const myRun = scope && view.player ? a.flow.findRun(scope, view.player.commitment.hash) : null;
    const def = cabinetFor(view.cabinet);
    const open = canShare({ kind: "tournament", end: view.t.end }, chainClock.observed(), seedBook);
    const myReplay =
      open && myRun && def && view.player
        ? replayToFragment({ seed: view.player.seed, log: unpackInputLog(hexToBytes(myRun.inputsPacked), myRun.nTicks) })
        : null;
    return { a, view, now, phase: phaseOf(view.t, now, view.legs), player, account, scope, def, myRun, myReplay, refresh };
    // `now` is stepped every second; everything else is cheap to recompute
  }, [a, r.data, now, account, refresh]);

  return { data, error: r.error, loading: r.loading || (!!r.data && now === null), refresh, live: a !== null };
}

/** Does the bundled netlist equal the one the verifier runs? Checked before a tournament run can be played. */
export function useNetlistCheck(ctx: TournamentCtx | null): "checking" | "match" | "mismatch" | "noCabinet" | "error" {
  const [r, set] = useState<"checking" | "match" | "mismatch" | "noCabinet" | "error">("checking");
  const def = ctx?.def;
  const a = ctx?.a;
  const processor = ctx?.view.cabinet.processor;
  const circuitId = ctx?.view.cabinet.circuitId;
  useEffect(() => {
    if (!a || !processor || circuitId === undefined) return;
    if (!def) return set("noCabinet");
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const run = () =>
      a.reader.netlist(processor, circuitId).then(
        (n) => live && set(n === def.netlistHex.toLowerCase() ? "match" : "mismatch"),
        () => {
          if (!live) return;
          set("error");
          timer = setTimeout(run, 5000);
        },
      );
    set("checking");
    void run();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [a, def, processor, circuitId]);
  return r;
}

/** The cabinet as this tournament plays it: maxTicks snapshotted in the tournament, tickHz from the listing. */
export function useTournamentDef(ctx: TournamentCtx | null): CabinetDef | null {
  const def = ctx?.def ?? null;
  const maxTicks = ctx?.view.t.maxTicks;
  const tickHz = ctx?.view.cabinet.tickHz;
  return useMemo(() => (def && maxTicks && tickHz ? { ...def, maxTicks, tickHz } : null), [def, maxTicks, tickHz]);
}

// ------------------------------------------------------------------ attempts

export function useAttempts(ctx: TournamentCtx | null) {
  const [n, bump] = useState(0);
  const scope = ctx?.scope ?? null;
  const a = ctx?.a;
  const k = scope ? scopeKey(scope) : "";
  const seed = ctx?.view.player?.seed;
  const list = useMemo<Attempt[]>(
    () => (a && scope ? a.attempts.list(scope).filter((x) => x.seed === seed) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [a, k, seed, n],
  );
  const add = useCallback(
    (x: { seed: number; score: number; over: boolean; log: readonly number[] }) => {
      if (!a || !scope) return null;
      const at = a.attempts.add(scope, x);
      leakGuard.protect(scopeKey(scope), { inputsPacked: at.packed, nTicks: at.nTicks, seed: at.seed });
      bump((v) => v + 1);
      return at;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [a, k],
  );
  return { list, add };
}

// ------------------------------------------------------------------ actions

/** Message keys under `flow.*` / `werr.*` / `tx.*` in the dictionary. */
export type UiError = { key: string; detail?: string };
export type ActionState = { busy: null | "wallet" | "confirming"; tx: Hex | null; result: TxResult | null; error: UiError | null };
const IDLE: ActionState = { busy: null, tx: null, result: null, error: null };

export function uiError(e: unknown): UiError {
  if (e instanceof FlowError) return e.code === "reverted" ? { key: "flow.reverted", detail: e.revert ?? e.message } : { key: `flow.${e.code}`, detail: e.code === "badRun" || e.code === "vault" ? e.message : undefined };
  if (e instanceof WalletError) return { key: `werr.${e.code}`, detail: e.code === "failed" ? e.message : undefined };
  return { key: "flow.rpc", detail: (e as Error)?.message };
}

/** Runs one action at a time, after making sure the wallet is on X Layer. */
export function useAction(onDone?: () => unknown) {
  const [s, set] = useState<ActionState>(IDLE);
  const busy = useRef(false);
  const run = useCallback(
    async (f: (w: Sender, onTx: (h: Hex) => void) => Promise<TxResult>): Promise<TxResult | null> => {
      if (busy.current) return null;
      const account = wallet.getState().account;
      if (!account) {
        set({ ...IDLE, error: { key: "werr.disconnected" } });
        return null;
      }
      busy.current = true;
      set({ ...IDLE, busy: "wallet" });
      try {
        await wallet.ensureChain();
        const r = await f({ account, send: (tx) => wallet.send(tx) }, (tx) => set((o) => ({ ...o, busy: "confirming", tx })));
        set((o) => ({ busy: null, tx: ("tx" in r && r.tx) || o.tx, result: r, error: r.kind === "walletError" ? { key: `werr.${r.code}`, detail: r.code === "failed" ? r.message : undefined } : null }));
        return r;
      } catch (e) {
        set((o) => ({ ...o, busy: null, error: uiError(e) }));
        return null;
      } finally {
        busy.current = false;
        await onDone?.();
      }
    },
    [onDone],
  );
  return { ...s, run, reset: useCallback(() => set(IDLE), []) };
}

/** Re-executes the attempt, stores run and salt, returns what to commit. Nothing is sent. */
export async function prepareCommit(ctx: TournamentCtx, attempt: Attempt): Promise<{ ok: PreparedCommit } | { error: UiError }> {
  const { a, view, account, def } = ctx;
  if (!origin.allowed) return { error: { key: "origin.wrong" } };
  if (!account || !view.player || !def) return { error: { key: "werr.disconnected" } };
  try {
    const ok = a.flow.prepareCommit({
      t: view.t,
      player: account,
      seed: view.player.seed,
      circuit: circuitFor(def),
      attempt: { seed: attempt.seed, log: a.attempts.log(attempt) },
      storage: await storageRisk(),
    });
    return { ok };
  } catch (e) {
    return { error: uiError(e) };
  }
}

export function useStorageRisk() {
  const [r, set] = useState<Awaited<ReturnType<typeof storageRisk>> | null>(null);
  useEffect(() => {
    let live = true;
    void storageRisk().then((x) => live && set(x));
    return () => {
      live = false;
    };
  }, []);
  return r;
}

// ------------------------------------------------------------------ backups

const SAVED = "coinop.backup.v1";
function savedSet(): Set<string> {
  try {
    const v: unknown = JSON.parse(store?.getItem(SAVED) ?? "[]");
    return new Set(Array.isArray(v) ? (v as string[]) : []);
  } catch {
    return new Set();
  }
}
/** Did the player say the backup for this commit hash is saved? */
export const backupSaved = (hash: Hex) => savedSet().has(hash);
export function markBackupSaved(hash: Hex) {
  const s = savedSet().add(hash);
  try {
    store?.setItem(SAVED, JSON.stringify([...s].slice(-200)));
  } catch {
    /* asked again next time */
  }
}

/** Text of the backup. It contains the run: to be saved by the player, never sent anywhere. */
export function backupText(ctx: TournamentCtx): { name: string; text: string } | null {
  if (!ctx.scope) return null;
  try {
    return { name: backupFileName(ctx.scope), text: makeBackup(ctx.a.vault, ctx.scope) };
  } catch {
    return null;
  }
}
export function restoreBackup(ctx: TournamentCtx, text: string): ImportResult {
  if (!ctx.scope) return { ok: false, error: "otherWallet" };
  return importBackup(ctx.a.vault, ctx.scope, text);
}

// ------------------------------------------------------------------ practice sharing

/** Read the running tournaments once, so a practice run on one of their seeds is recognised. Throws if unreachable. */
export async function primeLiveSeeds(account: Address | null): Promise<void> {
  const a = arena();
  if (!a) return;
  const l = await a.reader.list();
  for (const s of l.items) rememberSeeds(a, s, l.timestamp, account);
}
