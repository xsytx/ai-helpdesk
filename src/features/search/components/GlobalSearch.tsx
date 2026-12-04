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
      // e.code: the K key on any layout (on a Russian or Kazakh one e.key is "л").
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === "KeyK" || e.key.toLowerCase() === "k")) {
        // Not over another open dialog: its Escape and Tab handling would fight this one's.
        const other = [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !el.closest("[data-global-search]"));
        if (other) return;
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
