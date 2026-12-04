import { lazy, Suspense, useEffect, useState } from "react";

// The search box over the whole site, opened with Ctrl+K / ⌘K (a shortcut
// only: a box or magnifier in the header looked out of place): forum questions, FAQ answers, places on the map and courses at
// once. The dialog's code (with the places list) loads on the first opening.
const SearchDialog = lazy(() => import("./SearchDialog"));

const OPEN_EVENT = "ai_helpdesk:open-search";

/** Opens the search box. */
export function openGlobalSearch() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const SEARCH_SHORTCUT = isMac ? "⌘K" : "Ctrl K";

/** Mounted once in the app shell: the shortcut, and the dialog itself. */
export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  // Once opened, the dialog stays mounted (closed), so "Ask on the forum"
  // can show the new-question form after the search box is gone.
  const [used, setUsed] = useState(false);

  useEffect(() => {
    const show = () => {
      setUsed(true);
      setOpen(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener(OPEN_EVENT, show);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_EVENT, show);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  if (!used) return null;
  return (
    <Suspense fallback={null}>
      <SearchDialog open={open} onClose={() => setOpen(false)} />
    </Suspense>
  );
}
