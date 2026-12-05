import { useAuth } from "@/app/AuthContext";
import { AvatarPicker } from "@/features/profile/components/AvatarPicker";
import { PasswordChangeForm } from "@/features/profile/components/PasswordChangeForm";
import { UsernameForm } from "@/features/profile/components/UsernameForm";
import { MyReputationCard } from "@/features/reputation/components/MyReputationCard";
import { useLocale } from "@/i18n/LocaleContext";
import { Card } from "@/shared/ui/Card";
import { Button } from "@/shared/ui/Button";
import { LanguageSwitcher } from "@/shared/layout/LanguageSwitcher";
import { requestTour } from "@/features/onboarding/tour";
import { isStaffRole } from "@/features/moderation/api";
import { useTheme, type ThemeChoice } from "@/shared/lib/theme";
import { cn } from "@/shared/lib/cn";
import { useAssistantVisible } from "@/features/chat/components/MascotAssistant";
import { Mascot } from "@/shared/ui/Mascot";
import { AtSign, Award, ChevronDown, Compass, Image as ImageIcon, KeyRound, LogOut, Monitor, Moon, ShieldCheck, Sun } from "lucide-react";
import { useMyReputation } from "@/features/reputation/api";
import type { TranslationKey } from "@/i18n/translations";
import { useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { usePageTitle } from "@/shared/lib/pageTitle";

const THEMES: { value: ThemeChoice; icon: typeof Sun; label: "themeSystem" | "themeLight" | "themeDark" }[] = [
  { value: "system", icon: Monitor, label: "themeSystem" },
  { value: "light", icon: Sun, label: "themeLight" },
  { value: "dark", icon: Moon, label: "themeDark" },
];

/** The account's role in the reader's language (the database keeps "user", "moderator", "admin"). */
const ROLE_KEY: Record<string, TranslationKey> = { user: "roleStudent", moderator: "roleModerator", admin: "roleAdmin" };

/** A settings section folded into one row; a tap opens it. */
function Fold({ icon: Icon, title, hint, children }: { icon: typeof Sun; title: string; hint?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="p-0 md:p-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-5 py-3 text-left md:px-6"
      >
        <Icon className="h-5 w-5 shrink-0 text-label" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-primary">{title}</span>
          {/* Phones: the hint (points, your username) under the title, so a long one never squeezes it. */}
          {hint ? <span className="block truncate text-sm text-label sm:hidden">{hint}</span> : null}
        </span>
        {hint ? <span className="hidden min-w-0 max-w-[40%] truncate text-sm text-label sm:block">{hint}</span> : null}
        <ChevronDown className={cn("h-5 w-5 shrink-0 text-label transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open ? <div className="border-t border-border/60 px-5 pb-5 pt-4 md:px-6 md:pb-6">{children}</div> : null}
    </Card>
  );
}

/** Light / dark / like the system. */
function ThemePicker() {
  const { t } = useLocale();
  const { choice: theme, setChoice: setTheme } = useTheme();
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <span id="theme-label" className="text-sm font-medium text-label">
        {t("themeLabel")}
      </span>
      <div role="radiogroup" aria-labelledby="theme-label" className="inline-flex rounded-xl bg-background-2 p-1">
        {THEMES.map(({ value, icon: Icon, label }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={theme === value}
            onClick={() => setTheme(value)}
            className={cn(
              "tap relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors",
              theme === value ? "bg-surface text-primary shadow-sm" : "text-label hover:text-primary",
            )}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {t(label)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Barys in the corner of every page: on or off (on phones the only way to hide him). */
function AssistantSwitch() {
  const { t } = useLocale();
  const [visible, setVisible] = useAssistantVisible();
  return (
    <div className="mt-4 flex items-center justify-between gap-3">
      <span id="assistant-label" className="flex items-center gap-2 text-sm font-medium text-label">
        <Mascot mood={visible ? "idle" : "sleep"} size="sm" />
        {t("assistantShowLabel")}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={visible}
        aria-labelledby="assistant-label"
        onClick={() => setVisible(!visible)}
        className={cn(
          "tap relative h-6 w-11 shrink-0 rounded-full transition-colors",
          visible ? "bg-brand" : "bg-border",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
            visible && "translate-x-5",
          )}
        />
      </button>
    </div>
  );
}

export function SettingsPage() {
  const { user, logout } = useAuth();
  const { t, plural } = useLocale();
  usePageTitle(t("settings"));
  const { data: rep } = useMyReputation();
  const navigate = useNavigate();

  if (!user) return <Navigate to="/login" replace />;

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <Card>
        <h1 className="text-xl font-bold text-primary">{t("settings")}</h1>
        <dl className="mt-4 space-y-2 text-sm">
          <div>
            <dt className="text-label">{t("emailLabel")}</dt>
            <dd className="break-all font-medium text-primary">{user.email}</dd>
          </div>
          <div>
            <dt className="text-label">{t("roleLabel")}</dt>
            <dd className="font-medium text-primary">{t(ROLE_KEY[user.role] ?? "roleStudent")}</dd>
          </div>
        </dl>
        <div className="mt-4 flex items-center justify-between">
          <span className="text-sm font-medium text-label">{t("languageLabel")}</span>
          <LanguageSwitcher />
        </div>
        <ThemePicker />
        <AssistantSwitch />
        <Button
          variant="secondary"
          size="sm"
          className="mt-4 w-full"
          onClick={() => {
            requestTour();
            navigate("/", { viewTransition: true });
          }}
        >
          <Compass className="h-4 w-4" />
          {t("replayTour")}
        </Button>
        {isStaffRole(user.role) ? (
          <Button asChild variant="secondary" size="sm" className="mt-2 w-full">
            <Link viewTransition to="/admin">
              <ShieldCheck className="h-4 w-4" />
              {t("adminPanel")}
            </Link>
          </Button>
        ) : null}
      </Card>
      {/* Rarely needed: folded into rows, so the page stays short and "Log out" is in reach. */}
      <Fold icon={Award} title={t("myReputation")} hint={rep ? plural(rep.points, "points") : undefined}>
        <MyReputationCard bare />
      </Fold>
      <Fold icon={AtSign} title={t("username")} hint={user.name}>
        <UsernameForm />
      </Fold>
      <Fold icon={ImageIcon} title={t("profilePicture")}>
        <AvatarPicker bare />
      </Fold>
      <Fold icon={KeyRound} title={t("changePassword")}>
        <PasswordChangeForm bare />
      </Fold>
      {/* Red text, neutral background (as in iOS/Telegram): leaving isn't destructive, so no red fill. */}
      <Button variant="secondary" className="w-full text-error hover:bg-error/10" onClick={logout}>
        <LogOut className="h-4 w-4" />
        {t("logOut")}
      </Button>
    </div>
  );
}
