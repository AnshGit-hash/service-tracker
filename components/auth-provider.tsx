"use client";

import type React from "react";
import { createContext, useContext, useState, useEffect } from "react";
import { jwtDecode } from "jwt-decode";
import { EntitlementsProvider } from "@/components/entitlements/entitlements-provider";
import { clearEntitlementsCache, writeEntitlementsCache } from "@/components/entitlements/cache";

// --- UPDATED INTERFACE ---
interface User {
  id: string;
  name: string;
  email: string;
  role: "masterAdmin" | "firmAdmin" | "employee" | "customer" | "service-center" | "engineer" | "branchManager";
  firmId?: string;
  firmName?: string;
  // On-site service center of an engineer / branch manager.
  branchId?: string | null;
  branchName?: string | null;
  phone?: string;
  // Added these two fields to fix the TypeScript errors in the dashboard
  isGracePeriod?: boolean;
  gracePeriodEndDate?: string;
  masterOverride?: boolean;
  impersonatedBy?: {
    id: string;
    name: string;
    email?: string | null;
    phone?: string | null;
  } | null;
  // Per-employee module access set by firm admin. Undefined = full access
  // (legacy accounts / firmAdmin / roles this doesn't apply to).
  permissions?: string[];
}

// Define the structure for the login function's return value
interface LoginResult {
  success: boolean;
  action?: 'select_user';
  choices?: any[];
  error?: string;
}

// Update the login function signature in the context type
interface AuthContextType {
  user: User | null;
  login: (payload: { identifier: string; password: string; selectedUserId?: string }) => Promise<LoginResult>;
  /** Applies a session already established elsewhere (e.g. OTP login, which posts to its own routes then hands the resulting token/user here) — same effect as a successful password login. */
  applySession: (token: string, user: User, entitlements?: unknown) => void;
  logout: () => void;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function isTokenExpired(token: string | null): boolean {
  if (!token) return true;
  try {
    const decoded: { exp: number } = jwtDecode(token);
    return decoded.exp * 1000 < Date.now();
  } catch {
    return true;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem("auth_token");
    const userData = localStorage.getItem("user_data");
    let timer: NodeJS.Timeout;

    if (token && userData) {
      if (isTokenExpired(token)) {
        logout();
      } else {
        try {
          setUser(JSON.parse(userData));
          const decoded: { exp: number } = jwtDecode(token);
          const timeout = decoded.exp * 1000 - Date.now();
          timer = setTimeout(() => {
            logout();
            console.warn("Your session has expired. Please log in again.");
          }, timeout);
        } catch {
          logout();
        }
      }
    }
    setLoading(false);

    return () => {
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, []);

  const applySession = (token: string, user: User, entitlements?: unknown) => {
    // Entitlements from the login response: hand them to EntitlementsProvider via its cache
    // before the user is set, so the first render already has them. Absent (older server) =>
    // the provider fetches /api/me/entitlements, and falls back to "everything on".
    if (entitlements && user?.id) writeEntitlementsCache(user.id, entitlements);
    setUser(user);
    localStorage.setItem("auth_token", token);
    localStorage.setItem("user_data", JSON.stringify(user));

    const decoded: { exp: number } = jwtDecode(token);
    const timeout = decoded.exp * 1000 - Date.now();
    setTimeout(() => {
      logout();
      console.warn("Your session has expired. Please log in again.");
    }, timeout);
  };

  const login = async (payload: { identifier: string; password: string; selectedUserId?: string }): Promise<LoginResult> => {
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (response.ok) {
        // Case 1: Ambiguity detected, API returns choices
        if (data.action === 'select_user') {
          return { success: false, action: 'select_user', choices: data.choices };
        }

        // Case 2: Successful login, API returns token
        if (data.token) {
          applySession(data.token, data.user, data.entitlements);
          return { success: true };
        }
      }
      // Case 3: Login failed, API returns an error message
      return { success: false, error: data.error };
    } catch (error) {
      console.error("Login error:", error);
      return { success: false, error: "An unknown error occurred." };
    }
  };

  const logout = () => {
    // The session cookie is httpOnly, so only the server can expire it.
    fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setUser(null);
    localStorage.removeItem("auth_token");
    localStorage.removeItem("user_data");
    clearEntitlementsCache();
  };

  return (
    <AuthContext.Provider value={{ user, login, applySession, logout, loading }}>
      <EntitlementsProvider>{children}</EntitlementsProvider>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
