import { useLocale } from "@/i18n/LocaleContext";
import type { TranslationKey } from "@/i18n/translations";
import { LanguageSwitcher } from "@/shared/layout/LanguageSwitcher";
import { Logo } from "@/shared/layout/Logo";
import { ThemeToggle } from "@/shared/layout/ThemeToggle";
import { GraduationCap, MapPin, MessageSquare, MessagesSquare, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

const FEATURES: { icon: LucideIcon; key: TranslationKey }[] = [
  { icon: MessageSquare, key: "authFeatureAi" },
  { icon: MessagesSquare, key: "authFeatureForum" },
  { icon: MapPin, key: "authFeatureMap" },
  { icon: GraduationCap, key: "authFeatureCourses" },
];

// Login, sign-up, code and password pages. One card: a quiet panel saying
// what the site is (computers: a list beside the form; phones: one line above
// it), then the page's form. Only the site's own colours.
export function AuthLayout({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  return (
    <div className="relative flex min-h-dvh flex-col bg-background">
      <header className="flex items-center justify-end gap-1 px-4 py-3 md:px-8 md:py-4">
        <LanguageSwitcher />
        <ThemeToggle />
      </header>
      <div className="flex flex-1 items-start justify-center px-4 pb-10 md:items-center">
        <div className="w-full max-w-[420px] overflow-hidden rounded-2xl border border-border bg-surface shadow-md [view-transition-name:page] md:flex md:max-w-[880px]">
          <aside className="bg-background-2 px-6 py-5 md:flex md:w-[44%] md:flex-col md:px-8 md:py-9">
            <Logo to="/login" />
            <p className="mt-3 text-lg font-bold leading-snug text-primary md:mt-7 md:text-[22px]">
              {t("authPanelTitle")}
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-label md:hidden">{t("authPanelLine")}</p>
            <ul className="mt-6 hidden flex-col gap-4 text-sm text-label md:flex">
              {FEATURES.map(({ icon: Icon, key }) => (
                <li key={key} className="flex items-start gap-3">
                  <Icon className="mt-px h-[18px] w-[18px] shrink-0 text-primary" aria-hidden />
                  <span>{t(key)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-auto hidden pt-8 text-xs text-label md:block">{t("authOnlySdu")}</p>
          </aside>
          <div className="min-w-0 flex-1 p-6 md:p-9">{children}</div>
        </div>
      </div>
    </div>
  );
}
