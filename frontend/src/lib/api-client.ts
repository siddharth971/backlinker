import type { TokenResponse } from "./types";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL || "/api/v1";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown[];

  constructor(
    message: string,
    status: number,
    code = "api_error",
    details: unknown[] = []
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

let inMemoryAccessToken: string | null = null;
let activeOrgId: string | null = null;
let refreshPromise: Promise<TokenResponse | null> | null = null;

export function setAccessToken(token: string | null) {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setActiveOrganizationId(orgId: string | null) {
  activeOrgId = orgId;
  if (typeof window !== "undefined") {
    if (orgId) {
      window.localStorage.setItem("linkpilot_active_org_id", orgId);
    } else {
      window.localStorage.removeItem("linkpilot_active_org_id");
    }
  }
}

export function getStoredOrganizationId(): string | null {
  if (activeOrgId) return activeOrgId;
  if (typeof window !== "undefined") {
    return window.localStorage.getItem("linkpilot_active_org_id");
  }
  return null;
}

export function setSessionCookieFlag(active: boolean) {
  if (typeof document === "undefined") return;
  if (active) {
    document.cookie = "linkpilot_session=1; path=/; SameSite=Lax; max-age=1209600";
  } else {
    document.cookie = "linkpilot_session=; path=/; SameSite=Lax; max-age=0";
  }
}

export async function refreshAccessToken(): Promise<TokenResponse | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
      });
      if (!res.ok) {
        setAccessToken(null);
        setSessionCookieFlag(false);
        return null;
      }
      const data = (await res.json()) as TokenResponse;
      setAccessToken(data.access_token);
      setSessionCookieFlag(true);
      return data;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

interface FetchOptions extends RequestInit {
  skipAuth?: boolean;
  includeOrgHeader?: boolean;
  retryOnUnauthorized?: boolean;
}

export async function apiFetch<T>(
  path: string,
  options: FetchOptions = {}
): Promise<T> {
  const {
    skipAuth = false,
    includeOrgHeader = true,
    retryOnUnauthorized = true,
    headers: customHeaders,
    ...rest
  } = options;

  const headers = new Headers(customHeaders);
  if (!headers.has("Content-Type") && rest.body && !(rest.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (!skipAuth && inMemoryAccessToken) {
    headers.set("Authorization", `Bearer ${inMemoryAccessToken}`);
  }
  const orgId = getStoredOrganizationId();
  if (includeOrgHeader && orgId) {
    headers.set("X-Organization-Id", orgId);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers,
    credentials: "include",
  });

  if (res.status === 401 && !skipAuth && retryOnUnauthorized) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      return apiFetch<T>(path, { ...options, retryOnUnauthorized: false });
    }
  }

  const contentType = res.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await res.json() : await res.text();

  if (!res.ok) {
    if (isJson && payload && typeof payload === "object" && "error" in payload) {
      const err = (payload as { error: { code?: string; message?: string; details?: unknown[] } }).error;
      throw new ApiError(
        err.message || "Request failed.",
        res.status,
        err.code || "api_error",
        err.details || []
      );
    }
    throw new ApiError(
      typeof payload === "string" && payload ? payload : `HTTP ${res.status}`,
      res.status
    );
  }

  return payload as T;
}
