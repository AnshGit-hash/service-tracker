"use client";

import { useAuth } from "@/components/auth-provider";
import { LoginForm } from "@/components/login-form";
import { MasterAdminDashboard } from "@/components/dashboards/master-admin-dashboard";
import { DistributorDashboard } from "@/components/dashboards/distributor-dashboard";
import { EmployeeDashboard } from "@/components/dashboards/employee-dashboard";
import { DealerDashboard } from "@/components/dashboards/dealer-dashboard";
import { CustomerDashboard } from "@/components/dashboards/customer-dashboard";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { jwtDecode } from "jwt-decode";

function isTokenExpired(token: string | null): boolean {
  if (!token) return true;
  try {
    const decoded: { exp: number } = jwtDecode(token);
    return decoded.exp * 1000 < Date.now();
  } catch {
    return true;
  }
}

export default function Home() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    const token = localStorage.getItem("token"); // or from cookie
    if (!token || isTokenExpired(token)) {
      localStorage.removeItem("token");
      alert("Your session has expired. Please log in again.");
      router.push("/login");
    }
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="text-white">Loading...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginForm />;
  }

  switch (user.role) {
    case "masterAdmin":
      return <MasterAdminDashboard />;
    case "distributor":
      return <DistributorDashboard />;
    case "employee":
      return <EmployeeDashboard />;
    case "dealer":
      return <DealerDashboard />;
    case "customer":
      return <CustomerDashboard />;
    default:
      return <LoginForm />;
  }
}
