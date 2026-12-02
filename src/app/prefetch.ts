// Page code downloaded ahead of time (router.tsx registers the pages,
// AppShell starts prefetchPages after the first page is on screen).

const preloads: { load: () => Promise<unknown>; staff: boolean }[] = [];

/** Adds a page's download; staff: only for admins (the admin panel). */
export function registerPreload(load: () => Promise<unknown>, staff: boolean) {
  preloads.push({ load, staff });
}

/**
 * Downloads the other pages' code in the background, one at a time while the
 * browser is idle, so moving around the site never waits for it. Skipped when
 * the student asked to save data or the connection is very slow.
 */
export function prefetchPages(staff: boolean): () => void {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType ?? "")) return () => undefined;
  const queue = preloads.filter((p) => staff || !p.staff);
  let stopped = false;
  let handle: number | undefined;
  const idle = (fn: () => void) =>
    typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(fn, { timeout: 3000 }) : window.setTimeout(fn, 200);
  const next = () => {
    const item = queue.shift();
    if (stopped || !item) return;
    void item.load().then(
      () => (handle = idle(next)),
      () => undefined,
    );
  };
  handle = window.setTimeout(() => (handle = idle(next)), 1500);
  return () => {
    stopped = true;
    window.clearTimeout(handle);
    if (typeof window.cancelIdleCallback === "function" && handle !== undefined) window.cancelIdleCallback(handle);
  };
}

