"use client";

import { useAuth } from "@/components/auth-provider";
import { LoginForm } from "@/components/login-form";
import { MasterAdminDashboard } from "@/components/dashboards/master-admin-dashboard";
import { FirmAdminDashboard } from "@/components/dashboards/firm-admin-dashboard";
import { EmployeeDashboard } from "@/components/dashboards/employee-dashboard";
import { CustomerDashboard } from "@/components/dashboards/customer-dashboard";
import { ServiceCenterDashboard } from "@/components/dashboards/service-center-dashboard";
import { EngineerDashboard } from "@/components/dashboards/engineer-dashboard";
import { BranchDashboard } from "@/components/dashboards/branch-dashboard";

export default function DashboardPage() {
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

  switch (user.role) {
    case "masterAdmin":
      return <MasterAdminDashboard />;
    case "firmAdmin":
      return <FirmAdminDashboard />;
    case "employee":
      return <EmployeeDashboard />;
    case "customer":
      return <CustomerDashboard />;
    case "engineer":
      return <EngineerDashboard />;
    case "service-center":
      return <ServiceCenterDashboard />;
    case "branchManager":
      return <BranchDashboard />;
    default:
      return <LoginForm />;
  }
}