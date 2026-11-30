/**
 * Link ghosts (designs App 2 · 13-16). A ghost is a finished practice run, carried in a link as the replay fragment
 * (engine/replay.ts: seed + input log). Nothing in the link is trusted: the score is recomputed by running the chip on
 * the fragment's seed and inputs, and a friend plays the same seed with the ghost's Machine stepping in lockstep.
 *
 *   #/ghost/<cabinetId>/<replayFragment>[?n=<name>]      friend's landing (14)
 *   #/ghost/<cabinetId>/<replayFragment>/play[?n=...]    playing against it (15), then the result (16)
 *
 * `n` is a name the sender typed: at most 16 characters, shown as unverified plain text.
 */
import { DEWEB } from "../config/deployments";
import { href, shareUrl } from "../lib/router";
import { circuitFor, type CabinetDef } from "./cabinet";
import type { Cab1Out } from "./cab1";
import { Machine, runReplay } from "./machine";
import { replayFromFragment, type Replay } from "./replay";

export class GhostError extends Error {}

export const GHOST_NAME_MAX = 16;

/** The lobby site, used for links built outside a browser (e.g. a TapeSend message composed by a script). */
export const LOBBY_URL = DEWEB.lobbySiteId === null ? null : `https://${DEWEB.lobbySiteId}-2-${DEWEB.processorNumber}.tapekit.org/`;

/** Untrusted display name: control and bidi characters removed, whitespace collapsed, at most 16 characters. */
export function cleanGhostName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, "").replace(/\s+/g, " ").trim();
  const chars = Array.from(s).slice(0, GHOST_NAME_MAX).join("").trim();
  return chars || null;
}

/** Hash route of a ghost: `#/ghost/<cabinetId>/<fragment>` (plus `?n=` when a name is given). */
export function ghostHash(cabinetId: string, fragment: string, name?: string | null): string {
  const n = cleanGhostName(name);
  return href("ghost", cabinetId, fragment) + (n ? `?n=${encodeURIComponent(n)}` : "");
}

/**
 * Absolute ghost link. In a browser it keeps the origin and path we are served from (lib/router shareUrl); elsewhere,
 * or when `base` is given, it is `base` (default: the lobby site) + the hash route.
 */
export function ghostUrl(cabinetId: string, fragment: string, name?: string | null, base?: string): string {
  const h = ghostHash(cabinetId, fragment, name);
  if (base !== undefined) return base.replace(/#.*$/, "") + h;
  if (typeof window !== "undefined" && window.location) return shareUrl(h);
  if (!LOBBY_URL) throw new GhostError("no lobby site to link to");
  return LOBBY_URL + h;
}

export type GhostScore = { score: number; nTicks: number; over: boolean };

/**
 * Re-run (seed, inputs) on the cabinet's chip and return its score. Throws GhostError unless the log is exactly one
 * finished round: at least one tick, no more than maxTicks, and no inputs after the round ended (OVER or time up).
 */
export function scoreGhost(def: CabinetDef, replay: Replay): GhostScore {
  const n = replay.log.length;
  if (n < 1) throw new GhostError("the run has no ticks");
  if (n > def.maxTicks) throw new GhostError(`the run has ${n} ticks; ${def.id} rounds have at most ${def.maxTicks}`);
  const run = runReplay(circuitFor(def), def.maxTicks, replay.seed, replay.log, false);
  if (run.ticks !== n) throw new GhostError(`inputs continue after the round ended at tick ${run.ticks}`);
  if (!run.over && run.ticks < def.maxTicks) throw new GhostError(`the run stops at tick ${run.ticks} before the round ended`);
  return { score: run.score, nTicks: run.ticks, over: run.over };
}

export type Ghost = GhostScore & { replay: Replay; fragment: string };

/** Decode and score a fragment. Any malformed or non-canonical fragment is a GhostError. */
export function parseGhost(def: CabinetDef, fragment: string): Ghost {
  let replay: Replay;
  try {
    replay = replayFromFragment(fragment);
  } catch (e) {
    throw new GhostError((e as Error).message);
  }
  return { ...scoreGhost(def, replay), replay, fragment };
}

/**
 * The ghost's own Machine, stepped in lockstep with the player's: `at(t)` advances it to gameplay tick t (0 = reset)
 * with the ghost's logged inputs. Going back (a rematch) restarts it from the seed.
 */
export class GhostRunner {
  private m: Machine;
  constructor(readonly def: CabinetDef, readonly ghost: Ghost) {
    this.m = new Machine(circuitFor(def), def.maxTicks, ghost.replay.seed);
  }

  private at(t: number): Machine {
    if (t < this.m.log.length) this.m = new Machine(circuitFor(this.def), this.def.maxTicks, this.ghost.replay.seed);
    const log = this.ghost.replay.log;
    while (this.m.log.length < t && !this.m.finished) this.m.tick(log[this.m.log.length]!);
    return this.m;
  }

  /** The ghost's outputs at tick t, or null once its round ended before t. */
  outAt(t: number): Cab1Out | null {
    const m = this.at(t);
    return m.log.length < t ? null : m.out;
  }

  scoreAt(t: number): number {
    return this.at(t).score;
  }

  /** true when the ghost's round ended before tick t */
  outBy(t: number): boolean {
    return this.at(t).log.length < t;
  }
}
