"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  apiFetch,
  getStoredOrganizationId,
  refreshAccessToken,
  setAccessToken,
  setActiveOrganizationId,
  setSessionCookieFlag,
} from "@/lib/api-client";
import type { AuthUser, MembershipSummary, TokenResponse } from "@/lib/types";

type Theme = "light" | "dark";

interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside AppProviders");
  return ctx;
}

interface AuthContextValue {
  user: AuthUser | null;
  activeOrganizationId: string | null;
  activeMembership: MembershipSummary | null;
  isLoading: boolean;
  setActiveOrganization: (orgId: string) => void;
  applyAuthSession: (data: TokenResponse) => void;
  reloadUser: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AppProviders");
  return ctx;
}

const themeListeners = new Set<() => void>();

function subscribeTheme(callback: () => void) {
  themeListeners.add(callback);
  return () => {
    themeListeners.delete(callback);
  };
}

function getClientThemeSnapshot(): Theme {
  const saved = window.localStorage.getItem("linkpilot_theme");
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function getServerThemeSnapshot(): Theme {
  return "light";
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  const theme = useSyncExternalStore(
    subscribeTheme,
    getClientThemeSnapshot,
    getServerThemeSnapshot
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const toggleTheme = useCallback(() => {
    const next: Theme = getClientThemeSnapshot() === "dark" ? "light" : "dark";
    window.localStorage.setItem("linkpilot_theme", next);
    document.documentElement.classList.toggle("dark", next === "dark");
    themeListeners.forEach((listener) => listener());
  }, []);

  const syncOrganizationSelection = useCallback((authUser: AuthUser) => {
    const stored = getStoredOrganizationId();
    const hasStored = authUser.memberships.some(
      (m) => m.organization_id === stored
    );
    const chosen = hasStored
      ? stored
      : authUser.memberships[0]?.organization_id ?? null;
    setActiveOrganizationId(chosen);
    setActiveOrgIdState(chosen);
  }, []);

  const applyAuthSession = useCallback(
    (data: TokenResponse) => {
      setAccessToken(data.access_token);
      setSessionCookieFlag(true);
      setUser(data.user);
      syncOrganizationSelection(data.user);
      setIsLoading(false);
    },
    [syncOrganizationSelection]
  );

  const setActiveOrganization = useCallback(
    (orgId: string) => {
      setActiveOrganizationId(orgId);
      setActiveOrgIdState(orgId);
      queryClient.invalidateQueries();
    },
    [queryClient]
  );

  const reloadUser = useCallback(async () => {
    const me = await apiFetch<AuthUser>("/auth/me", {
      includeOrgHeader: false,
    });
    setUser(me);
    syncOrganizationSelection(me);
  }, [syncOrganizationSelection]);

  const logout = useCallback(async () => {
    try {
      await apiFetch("/auth/logout", {
        method: "POST",
        includeOrgHeader: false,
      });
    } catch {
      // Clear local session state even if network call fails
    }
    setAccessToken(null);
    setActiveOrganizationId(null);
    setSessionCookieFlag(false);
    setUser(null);
    setActiveOrgIdState(null);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    let active = true;
    (async () => {
      const refreshed = await refreshAccessToken();
      if (!active) return;
      if (refreshed) {
        applyAuthSession(refreshed);
      } else {
        setSessionCookieFlag(false);
        setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applyAuthSession]);

  const activeMembership = useMemo(() => {
    if (!user || !activeOrgId) return null;
    return (
      user.memberships.find((m) => m.organization_id === activeOrgId) ?? null
    );
  }, [user, activeOrgId]);

  const themeValue = useMemo(
    () => ({ theme, toggleTheme }),
    [theme, toggleTheme]
  );

  const authValue = useMemo(
    () => ({
      user,
      activeOrganizationId: activeOrgId,
      activeMembership,
      isLoading,
      setActiveOrganization,
      applyAuthSession,
      reloadUser,
      logout,
    }),
    [
      user,
      activeOrgId,
      activeMembership,
      isLoading,
      setActiveOrganization,
      applyAuthSession,
      reloadUser,
      logout,
    ]
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeContext.Provider value={themeValue}>
        <AuthContext.Provider value={authValue}>
          {children}
        </AuthContext.Provider>
      </ThemeContext.Provider>
    </QueryClientProvider>
  );
}
