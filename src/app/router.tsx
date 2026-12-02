import { HomePage } from "@/pages/HomePage";
import { LoginPage } from "@/pages/LoginPage";
import { ErrorPage, NotFoundPage } from "@/pages/ErrorPages";
import { AppShell } from "@/shared/layout/AppShell";
import { PageLoading } from "@/shared/ui/PageLoading";
import { lazy, Suspense, type ComponentType } from "react";
import { Navigate, createBrowserRouter } from "react-router-dom";
import { ProtectedRoute } from "./ProtectedRoute";
import { registerPreload } from "./prefetch";

/**
 * Loads a page's code when it's first opened, or earlier through
 * prefetchPages. The login and home pages are imported directly above,
 * since nearly every visit starts on one of them. A page already downloaded
 * renders at once, without the loading placeholder flashing in between.
 */
function lazyPage<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K, opts: { prefetch?: "all" | "staff" } = {}) {
  let ready: ComponentType | undefined;
  let pending: Promise<ComponentType> | undefined;
  const preload = () => (pending ??= load().then((m) => (ready = m[name])).catch((err: unknown) => {
    pending = undefined; // a failed download (offline) is tried again on the next visit
    throw err;
  }));
  const Lazy = lazy(async (): Promise<{ default: ComponentType }> => ({ default: ready ?? (await preload()) }));
  if (opts.prefetch) registerPreload(preload, opts.prefetch === "staff");
  function Page() {
    const Ready = ready;
    if (Ready) return <Ready />;
    return (
      <Suspense fallback={<PageLoading />}>
        <Lazy />
      </Suspense>
    );
  }
  return <Page />;
}

export const router = createBrowserRouter([
  {
    // A crash anywhere shows a friendly error page instead of a blank screen.
    errorElement: <ErrorPage />,
    children: [
      { path: "/login", element: <LoginPage /> },
      { path: "/shared/:token", element: lazyPage(() => import("@/pages/SharedChatPage"), "SharedChatPage") },
      { path: "/signup", element: lazyPage(() => import("@/pages/SignUpPage"), "SignUpPage") },
      {
        path: "/forgot-password",
        element: lazyPage(() => import("@/pages/ForgotPasswordPage"), "ForgotPasswordPage"),
      },
      { path: "/verify", element: lazyPage(() => import("@/pages/VerifyCodePage"), "VerifyCodePage") },
      {
        path: "/reset-password",
        element: lazyPage(() => import("@/pages/ResetPasswordPage"), "ResetPasswordPage"),
      },
      {
        element: <ProtectedRoute />,
        children: [
          {
            element: <AppShell />,
            children: [
              {
                // Inside the app a crash replaces only the page; the sidebar stays.
                errorElement: <ErrorPage />,
                children: [
                  { index: true, element: <HomePage /> },
                  // One route for a new chat (/chat) and a saved one (/chat/12), so the page
                  // keeps its state (and a running question) when switching chats.
                  { path: "chat/:conversationId?", element: lazyPage(() => import("@/pages/ChatPage"), "ChatPage", { prefetch: "all" }) },
                  { path: "forum", element: lazyPage(() => import("@/pages/ForumPage"), "ForumPage", { prefetch: "all" }) },
                  { path: "users/:userId", element: lazyPage(() => import("@/pages/ProfilePage"), "ProfilePage", { prefetch: "all" }) },
                  {
                    path: "forum/:threadId",
                    element: lazyPage(() => import("@/pages/ThreadDetailPage"), "ThreadDetailPage", { prefetch: "all" }),
                  },
                  {
                    path: "navigation",
                    element: lazyPage(() => import("@/pages/MapsPage"), "MapsPage", { prefetch: "all" }),
                  },
                  { path: "courses", element: lazyPage(() => import("@/pages/CoursesPage"), "CoursesPage", { prefetch: "all" }) },
                  { path: "courses/:code", element: lazyPage(() => import("@/pages/CoursePage"), "CoursePage", { prefetch: "all" }) },
                  {
                    // Admin panel; moderation is its first section.
                    path: "admin",
                    element: lazyPage(() => import("@/pages/ModerationPage"), "ModerationPage", { prefetch: "staff" }),
                  },
                  { path: "moderation", element: <Navigate to="/admin" replace /> },
                  { path: "faq", element: lazyPage(() => import("@/pages/FaqPage"), "FaqPage", { prefetch: "all" }) },
                  {
                    path: "settings",
                    element: lazyPage(() => import("@/pages/SettingsPage"), "SettingsPage", { prefetch: "all" }),
                  },
                  { path: "*", element: <NotFoundPage /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
]);
