"use client";

import { useAuth } from "@/components/auth-provider";
import { LoginForm } from "@/components/login-form";
import { MasterAdminDashboard } from "@/components/dashboards/master-admin-lazy";
import { FirmAdminDashboard } from "@/components/dashboards/firm-admin-dashboard";
import { EmployeeDashboard } from "@/components/dashboards/employee-dashboard";
import { CustomerDashboard } from "@/components/dashboards/customer-dashboard";
import { ServiceCenterDashboard } from "@/components/dashboards/service-center-dashboard"; // Import the new dashboard
import { EngineerDashboard } from "@/components/dashboards/engineer-dashboard";
import { BranchDashboard } from "@/components/dashboards/branch-dashboard";
import { OwnerDashboard } from "@/components/dashboards/owner-dashboard";
import { dashboardKeyFor } from "@/components/owner/routing";
import { isSingleFirm } from "@/lib/edition";

export default function Home() {
  const { user, loading } = useAuth();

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

  // Single-firm: the owner gets the owner dashboard and there is no master-admin dashboard (components/owner/routing.ts).
  switch (dashboardKeyFor(user.role, isSingleFirm())) {
    case "master-admin":
      return MasterAdminDashboard ? <MasterAdminDashboard /> : <LoginForm />;
    case "owner":
      return <OwnerDashboard />;
    case "firm-admin":
      return <FirmAdminDashboard />;
    case "employee":
      return <EmployeeDashboard />;
    case "customer":
      return <CustomerDashboard />;
    case "service-center":
      return <ServiceCenterDashboard />;
    case "engineer":
      return <EngineerDashboard />;
    case "branch-manager":
      return <BranchDashboard />;
    default:
      return <LoginForm />;
  }
}