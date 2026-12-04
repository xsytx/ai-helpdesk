import { useLocale } from "@/i18n/LocaleContext";
import { cn } from "@/shared/lib/cn";
import { Link } from "react-router-dom";

type LogoProps = {
  className?: string;
  showText?: boolean;
  /** Extra classes for the "SDU Helpdesk" text (e.g. hide it on narrow phones). */
  textClassName?: string;
  to?: string;
};

export function Logo({ className, showText = true, textClassName, to = "/" }: LogoProps) {
  const { t } = useLocale();
  return (
    <Link
      viewTransition
      to={to}
      // Named even when the text is hidden (narrow phones, showText false).
      aria-label={t("brand")}
      className={cn("tap relative flex items-center gap-2.5 whitespace-nowrap", className)}
    >
      <img
        src="/logo-icon.webp"
        alt=""
        width={36}
        height={36}
        className="h-9 w-9 shrink-0 object-contain dark:hidden"
        decoding="async"
      />
      {/* Navy on a dark page would vanish: white wings (the diamond stays
          orange), like the boot screen, instead of a light tile. */}
      <img
        src="/logo-icon-dark.webp"
        alt=""
        width={36}
        height={36}
        className="hidden h-9 w-9 shrink-0 object-contain dark:block"
        decoding="async"
      />
      {showText ? (
        <span className={cn("text-lg font-semibold text-primary", textClassName)}>{t("brand")}</span>
      ) : null}
    </Link>
  );
}
