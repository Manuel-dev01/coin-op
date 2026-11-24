/** Whether a practice run on (cabinet, seed) may be shared. Without tournament contracts there is nothing to protect. */
import { useEffect, useState } from "react";
import { canShare } from "../engine/leak";
import { chainClock, deployment, seedBook } from "./app";
import { useWallet } from "./wallet";

export type ShareGuard = "allowed" | "checking" | "blocked" | "unknown";

export const practiceShareable = (cabinet: string, seed: number) =>
  canShare({ kind: "practice", cabinet, seed }, chainClock.observed(), seedBook);

export function useShareGuard(cabinet: string, seed: number, when: boolean): ShareGuard {
  const { account } = useWallet();
  const [s, set] = useState<ShareGuard>("checking");
  useEffect(() => {
    if (!when) return;
    if (!deployment()) return set("allowed");
    let live = true;
    set("checking");
    import("./arena")
      .then((m) => m.primeLiveSeeds(account))
      .then(
        () => live && set(practiceShareable(cabinet, seed) ? "allowed" : "blocked"),
        () => live && set(practiceShareable(cabinet, seed) ? "unknown" : "blocked"),
      );
    return () => {
      live = false;
    };
  }, [cabinet, seed, when, account]);
  return s;
}
