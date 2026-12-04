import { clearDrafts } from "@/shared/lib/drafts";
import { rememberBan, restrictionFrom } from "@/features/moderation/restrictions";
import type { User } from "@/entities/user";
import { fetchMe, toUser } from "@/features/auth/api";
import { getAuthToken, getErrorStatus, SESSION_ENDED_EVENT, setAuthToken, TOKEN_KEY } from "@/shared/api/client";
import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { safeStorage } from "@/shared/lib/storage";

const USER_KEY = "ai_helpdesk_user";

interface AuthContextValue {
  user: User | null;
  isAuthenticated: boolean;
  login: (user: User, token: string) => void;
  logout: () => void;
  /** The same account with new details (e.g. a new avatar). */
  updateUser: (user: User) => void;
  /** Ask the server about this account again (a mute or ban just changed). */
  refreshMe: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredUser(): User | null {
  const raw = safeStorage.get(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(() =>
    getAuthToken() ? readStoredUser() : null,
  );

  // Cached data (chat history, likes, moderation queue...) belongs to one
  // account: drop it whenever the account changes.
  const login = useCallback((nextUser: User, token: string) => {
    setAuthToken(token);
    safeStorage.set(USER_KEY, JSON.stringify(nextUser));
    queryClient.clear();
    setUser(nextUser);
  }, [queryClient]);

  const logout = useCallback(() => {
    clearDrafts();
    setAuthToken(null);
    safeStorage.remove(USER_KEY);
    queryClient.clear();
    setUser(null);
  }, [queryClient]);

  const updateUser = useCallback((next: User) => {
    safeStorage.set(USER_KEY, JSON.stringify(next));
    setUser(next);
  }, []);

  // The login is shared by every tab of this site. When another tab logs in
  // as someone else or logs out, follow it at once — otherwise this tab
  // would keep showing the old account while its requests use the new login.
  const userRef = useRef(user);
  userRef.current = user;

  // Ask the backend who the current login belongs to. Drop the session if the
  // token is no longer valid (expired, or left over from the old demo login)
  // or the account no longer exists. An answer about a login that has since
  // changed (e.g. another tab logged in as someone else) is ignored, so it
  // can never pair the new login with the old account's name.
  const refreshMe = useCallback(() => {
    const token = getAuthToken();
    if (!token) return;
    fetchMe()
      .then((me) => {
        if (getAuthToken() !== token) return;
        const next = toUser(me);
        safeStorage.set(USER_KEY, JSON.stringify(next));
        if (next.id !== userRef.current?.id) queryClient.clear();
        setUser(next);
      })
      .catch((err) => {
        if (getAuthToken() !== token) return;
        const status = getErrorStatus(err);
        const ban = restrictionFrom(err);
        if (ban) rememberBan(ban);
        if (status === 401 || status === 404 || ban) logout();
      });
  }, [logout, queryClient]);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  // A request was refused because this login ended (password changed on
  // another device, a ban): confirm with /api/me, which logs out.
  useEffect(() => {
    window.addEventListener(SESSION_ENDED_EVENT, refreshMe);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, refreshMe);
  }, [refreshMe]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== TOKEN_KEY && e.key !== USER_KEY) return;
      const next = getAuthToken() ? readStoredUser() : null;
      if (next?.id !== userRef.current?.id) queryClient.clear();
      setUser(next);
      // The login itself changed: confirm the account with the server.
      if (e.key === TOKEN_KEY || e.key === null) refreshMe();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [queryClient, refreshMe]);

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      login,
      logout,
      updateUser,
      refreshMe,
    }),
    [user, login, logout, updateUser, refreshMe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
