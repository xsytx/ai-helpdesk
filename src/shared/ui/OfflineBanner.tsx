import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, WifiOff } from "lucide-react";
import { useLocale } from "@/i18n/LocaleContext";
import { cn } from "@/shared/lib/cn";

type Connection = "online" | "offline" | "back";

/**
 * A card under the header while the browser is offline ("No internet
 * connection"); when the connection returns it turns green ("Back online")
 * for 2 s and hides. Opening the site with no internet at all shows
 * public/offline.html instead (the service worker, public/sw.js).
 * Clicks pass through it: it only informs.
 */
export function OfflineBanner() {
  const { t } = useLocale();
  const [state, setState] = useState<Connection>(() => (navigator.onLine ? "online" : "offline"));
  // The last message stays in place while the card fades out.
  const [shown, setShown] = useState<Exclude<Connection, "online">>("offline");

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const goOffline = () => {
      clearTimeout(timer);
      setState("offline");
      setShown("offline");
    };
    const goOnline = () => {
      setState((prev) => {
        if (prev !== "offline") return prev;
        setShown("back");
        clearTimeout(timer);
        timer = setTimeout(() => setState("online"), 2000);
        return "back";
      });
    };
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  const visible = state !== "online";
  const back = shown === "back";
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "pointer-events-none fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4.25rem)] z-[70] mx-auto flex max-w-sm items-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg",
        "transition duration-200 motion-reduce:transition-none",
        back ? "border-green-200 bg-green-50 text-green-700" : "border-border bg-surface text-primary",
        visible ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0",
      )}
    >
      {visible || back ? (
        <>
          {back ? <Check className="h-4 w-4 shrink-0" aria-hidden /> : <WifiOff className="h-4 w-4 shrink-0 text-orange-600" aria-hidden />}
          <span>{back ? t("offlineBackOnline") : t("offlineNoConnection")}</span>
        </>
      ) : null}
    </div>,
    document.body,
  );
}
