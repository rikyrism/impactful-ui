/** Evaluated on call, never at import, so the package loads in servers and workers. */
export function iuiHasDom(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

export function iuiMatchMedia(query: string): MediaQueryList | null {
  if (!iuiHasDom() || typeof window.matchMedia !== "function") return null;
  return window.matchMedia(query);
}
