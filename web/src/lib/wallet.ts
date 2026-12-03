/** React binding for the wallet store. */
import { useEffect, useSyncExternalStore } from "react";
import { isMobile, okxDeepLink, type WalletState } from "../engine/wallet";
import { wallet } from "./app";

export function useWallet(): WalletState {
  return useSyncExternalStore(wallet.subscribe, wallet.getState, wallet.getState);
}

/** Mount once, in App: starts discovery and re-reads the wallet when the page becomes visible again. */
export function useWalletLifecycle() {
  useEffect(() => {
    wallet.start();
    const onVis = () => {
      if (!document.hidden) void wallet.refresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      wallet.stop();
    };
  }, []);
}

/**
 * Start wallet discovery from a component that needs a wallet while tournaments are not deployed (TapeSend). start() is
 * idempotent and also restores a remembered connection silently; useWalletLifecycle stops it when tournaments go live.
 */
export function useWalletDiscovery() {
  useEffect(() => wallet.start(), []);
}

/** Link to open this page in OKX Wallet, on phones without an injected wallet; otherwise null. */
export function mobileDeepLink(state: WalletState): string | null {
  if (typeof window === "undefined" || state.options.length > 0 || !isMobile(navigator.userAgent)) return null;
  return okxDeepLink(window.location);
}
