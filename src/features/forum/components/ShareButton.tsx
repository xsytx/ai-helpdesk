import { useLocale } from "@/i18n/LocaleContext";
import { copyText } from "@/shared/lib/clipboard";
import { cn } from "@/shared/lib/cn";
import { Check, Share2 } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * Shares a question: on a phone the system's share sheet (Telegram, WhatsApp…),
 * elsewhere the link is copied ("Link copied" for a moment).
 */
export function ShareButton({ path, title, label, className, compact }: {
  path: string;
  title: string;
  label?: string;
  className?: string;
  /** Phones: the icon only (the label stays for screen readers), so it fits the action row. */
  compact?: boolean;
}) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const share = async () => {
    const url = new URL(path, window.location.origin).toString();
    const phone = window.matchMedia("(pointer: coarse)").matches;
    if (phone && typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch (err) {
        // Closed the sheet: nothing to do. Anything else: copy instead.
        if ((err as DOMException)?.name === "AbortError") return;
      }
    }
    setCopied(await copyText(url));
  };

  return (
    <button
      type="button"
      onClick={() => void share()}
      aria-label={copied ? t("faqLinkCopied") : (label ?? t("shareQuestion"))}
      title={copied ? t("faqLinkCopied") : (label ?? t("shareQuestion"))}
      className={cn(
        "tap relative inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors hover:bg-background-2",
        copied ? "text-green-700 dark:text-green-400" : "text-label hover:text-primary",
        className,
      )}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Share2 className="h-3.5 w-3.5" />}
      <span className={compact ? "max-sm:sr-only" : undefined}>{copied ? t("faqLinkCopied") : t("share")}</span>
    </button>
  );
}
