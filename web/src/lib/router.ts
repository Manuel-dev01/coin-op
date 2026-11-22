/**
 * Minimal hash router (DeWEB and the TapeKit gateway serve static files only).
 * Routes look like  #/cabinet/demo-dot?seed=1234  or  #/replay/demo-dot/<base64url>
 */
import { useEffect, useState } from "react";

export type Route = { parts: string[]; query: URLSearchParams };

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, "");
  const [path = "", qs = ""] = h.split("?", 2);
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  return { parts, query: new URLSearchParams(qs) };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseHash(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export const href = (...parts: (string | number)[]) => "#/" + parts.map((p) => encodeURIComponent(String(p))).join("/");

export function navigate(to: string) {
  window.location.hash = to.replace(/^#/, "");
}

/** Absolute URL for sharing (keeps whatever path the static host serves us from). */
export function shareUrl(hashPath: string): string {
  const { origin, pathname, search } = window.location;
  return `${origin}${pathname}${search}${hashPath}`;
}
