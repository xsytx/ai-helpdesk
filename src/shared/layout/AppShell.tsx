import { useAuth } from "@/app/AuthContext";
import { prefetchPages } from "@/app/prefetch";
import { useLocale } from "@/i18n/LocaleContext";
import { UserAvatar } from "@/features/profile/components/UserAvatar";
import { isStaffRole, usePendingModerationCount } from "@/features/moderation/api";
import { NotificationBell } from "@/features/notifications/components/NotificationBell";
import { MascotAssistant } from "@/features/chat/components/MascotAssistant";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { ThemeToggle } from "./ThemeToggle";
import { GlobalSearch } from "@/features/search/components/GlobalSearch";
import { Logo } from "./Logo";
import { useEffect } from "react";
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigate } from "react-router-dom";
import { useMoveLegacyAvatar } from "@/features/profile/api";
import {
  BookOpen,
  MapPin,
  MessageSquare,
  Plus,
  Settings,
  GraduationCap,
  Home,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/Button";

const desktopNav = [
  { to: "/", key: "home" as const, icon: Home },
  { to: "/forum", key: "forum" as const, icon: MessageSquare },
  { to: "/faq", key: "faq" as const, icon: BookOpen },
  { to: "/navigation", key: "navigation" as const, icon: MapPin },
  { to: "/courses", key: "courses" as const, icon: GraduationCap },
  { to: "/settings", key: "settings" as const, icon: Settings },
];

const adminNav = { to: "/admin", key: "adminPanel" as const, icon: ShieldCheck };

export function AppShell() {
  const { user } = useAuth();
  const { t } = useLocale();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const displayName = user?.name ?? "Student";
  const isStaff = isStaffRole(user?.role);
  const pending = usePendingModerationCount().data ?? 0;
  // Avatars used to live only in the browser: move one to the account once.
  useMoveLegacyAvatar();
  // The other pages download in the background, so opening them never waits.
  useEffect(() => prefetchPages(isStaff), [isStaff]);
  // Moderators and admins get the moderation queue just above "Settings".
  const nav = isStaff ? [...desktopNav.slice(0, -1), adminNav, ...desktopNav.slice(-1)] : desktopNav;

  return (
    <div className="flex min-h-dvh flex-col bg-page md:flex-row">
      {/* Keyboard users: the first Tab offers to jump past the sidebar and header. */}
      <a
        href="#main"
        onClick={(e) => {
          // Focus the page without "#main" in the address (a hash there means "jump to a post").
          e.preventDefault();
          document.getElementById("main")?.focus();
        }}
        className="fixed left-3 top-3 z-[90] -translate-y-[200%] rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-lg focus:translate-y-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        {t("skipToContent")}
      </a>
      <aside className="hidden w-56 shrink-0 flex-col gap-4 border-r border-border/40 bg-surface px-4 py-5 md:flex">
        <Logo />
        <Button
          variant="secondary"
          className="w-full justify-start bg-background-2 font-semibold text-primary hover:bg-background-2-hover"
          data-tour="new-chat"
          onClick={() => navigate("/chat", { viewTransition: true })}
        >
          <Plus className="h-4 w-4" />
          {t("newChat")}
        </Button>
        <nav className="flex flex-col gap-1">
          {nav.map(({ to, key, icon: Icon }) => (
            <NavLink
              viewTransition
              key={to}
              end={to === "/"}
              // The admin panel opens on its dashboard; with posts waiting, straight on the moderation queue.
              to={to === "/admin" && pending > 0 ? "/admin?section=moderation" : to}
              data-tour={to === "/settings" ? "settings" : to === "/navigation" ? "maps" : to === "/courses" ? "courses" : undefined}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-primary/80 transition-colors hover:bg-background-2",
                  isActive && "bg-background-2 text-primary",
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">{t(key)}</span>
              {to === "/admin" && pending > 0 ? (
                <span
                  className="ml-auto rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-5 text-white"
                  aria-label={`${pending}`}
                >
                  {pending}
                </span>
              ) : null}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="flex min-h-dvh flex-1 flex-col">
        <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-border/40 bg-surface/95 px-4 py-3 backdrop-blur md:px-6">
          <div className="min-w-0 md:hidden">
            {/* Narrow phones: the icon only, so the language, theme, bell and avatar fit. */}
            <Logo textClassName="max-[400px]:hidden" />
          </div>
          <div className="hidden flex-1 md:block" />
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <ThemeToggle />
            <NotificationBell />
            {user ? (
              // data-tour: on phones (no sidebar) the tour's "settings" step points here.
              <Link viewTransition to={`/users/${user.id}`} aria-label={t("myProfile")} title={t("myProfile")} data-tour="settings" className="tap relative rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                <UserAvatar name={displayName} />
              </Link>
            ) : (
              <UserAvatar name={displayName} />
            )}
          </div>
        </header>

        {/* Phones: room at the end of a page so its last lines scroll above Barys
            (bottom right); the chat page has no Barys and sizes itself to the screen. */}
        <main
          id="main"
          tabIndex={-1}
          className={cn(
            "flex-1 overflow-auto outline-none [view-transition-name:page] px-4 py-5 md:px-6 md:pb-6",
            pathname.startsWith("/chat") ? "pb-[calc(5.25rem+env(safe-area-inset-bottom))]" : "pb-40",
          )}
        >
          <Outlet />
        </main>
        {/* A new page opens at the top; back/forward returns to where you were. Keyed
            by path, so a search or filter in the address (?q=, ?tags=) doesn't jump. */}
        <ScrollRestoration getKey={(location) => location.pathname} />
        <MascotAssistant />
        <GlobalSearch />

        <nav
          className="fixed inset-x-0 bottom-0 z-40 flex items-end border-t border-border/50 bg-surface px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 md:hidden"
          aria-label={t("mainNavigation")}
        >
          <MobileTab to="/" label={t("home")} icon={Home} />
          <MobileTab to="/forum" label={t("forum")} icon={MessageSquare} tour="forum-tab" />
          <button
            type="button"
            onClick={() => navigate("/chat", { viewTransition: true })}
            className="flex min-w-0 flex-1 flex-col items-center gap-0.5 px-0.5"
            data-tour="new-chat"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-background-2 text-primary shadow-sm">
              <Plus className="h-5 w-5" />
            </span>
            <span className="whitespace-nowrap text-[10px] font-semibold text-primary">{t("newChat")}</span>
          </button>
          {/* Maps instead of FAQ here: the FAQ is also on the home page. Courses
              instead of Settings: the avatar above opens your profile, which
              has the Settings button. */}
          <MobileTab to="/navigation" label={t("navigation")} icon={MapPin} tour="maps" />
          <MobileTab to="/courses" label={t("courses")} icon={GraduationCap} tour="courses" />
        </nav>
      </div>
    </div>
  );
}

function MobileTab({
  to,
  label,
  icon: Icon,
  tour,
}: {
  to: string;
  label: string;
  icon: typeof Home;
  tour?: string;
}) {
  return (
    <NavLink
      viewTransition
      to={to}
      data-tour={tour}
      className={({ isActive }) =>
        cn(
          // Five equal columns, labels on one line: "Жаңа чат" wrapped on 320px phones.
          "flex min-w-0 flex-1 flex-col items-center gap-0.5 whitespace-nowrap px-0.5 py-1 text-[10px] font-semibold text-primary/60",
          isActive && "text-primary",
        )
      }
    >
      <Icon className="h-5 w-5" />
      {label}
    </NavLink>
  );
}
