"use client"

import { useAuth } from "@/components/auth-provider"
import { LoginForm } from "@/components/login-form"
import { MasterAdminDashboard } from "@/components/dashboards/master-admin-dashboard"
import { FirmAdminDashboard } from "@/components/dashboards/firm-admin-dashboard"
import { EmployeeDashboard } from "@/components/dashboards/employee-dashboard"
import { DealerDashboard } from "@/components/dashboards/dealer-dashboard" // Import the new dashboard


export default function Home() {
  const { user, loading } = useAuth()

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="text-white">Loading...</div>
      </div>
    )
  }

  if (!user) {
    return <LoginForm />
  }

  switch (user.role) {
    case "masterAdmin":
      return <MasterAdminDashboard />
    case "firmAdmin":
      return <FirmAdminDashboard />
    case "employee":
      return <EmployeeDashboard />
    case "dealer":
      return <DealerDashboard /> // Render the new dashboard
    default:
      return <LoginForm />
  }
}
