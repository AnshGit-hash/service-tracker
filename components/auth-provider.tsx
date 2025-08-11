"use client";

import type React from "react";
import { createContext, useContext, useState, useEffect } from "react";
import { jwtDecode } from "jwt-decode";

interface User {
  id: string;
  name: string;
  email: string;
  role: "masterAdmin" | "distributor" | "employee" | "dealer" | "customer";
  firmId?: string;
  firmName?: string;
  phone?: string;
}

interface AuthContextType {
  user: User | null;
  login: (identifier: string, password: string) => Promise<boolean>;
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

  // Auto-logout timeout reference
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

          // schedule auto logout at exact expiry
          const decoded: { exp: number } = jwtDecode(token);
          const timeout = decoded.exp * 1000 - Date.now();

          timer = setTimeout(() => {
            logout();
            alert("Your session has expired. Please log in again.");
          }, timeout);
        } catch {
          localStorage.removeItem("auth_token");
          localStorage.removeItem("user_data");
          setUser(null);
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


  /** Login */
  const login = async (identifier: string, password: string): Promise<boolean> => {
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      });

      if (response.ok) {
        const data = await response.json();

        setUser(data.user);
        localStorage.setItem("auth_token", data.token);
        localStorage.setItem("user_data", JSON.stringify(data.user));

        // schedule auto logout immediately
        const decoded: { exp: number } = jwtDecode(data.token);
        const timeout = decoded.exp * 1000 - Date.now();
        setTimeout(() => {
          logout();
          alert("Your session has expired. Please log in again.");
        }, timeout);

        return true;
      }
      return false;
    } catch (error) {
      console.error("Login error:", error);
      return false;
    }
  };

  /** Logout */
  const logout = () => {
    setUser(null);
    localStorage.removeItem("auth_token");
    localStorage.removeItem("user_data");
  };

  return (
    <AuthContext.Provider value={{ user, login, logout, loading }}>
      {children}
    </AuthContext.Provider>
  );
}

// Hook
export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
