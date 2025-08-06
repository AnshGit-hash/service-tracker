"use client"

import { useAuth } from "@/components/auth-provider"
import { LoginForm } from "@/components/login-form"
import { MasterAdminDashboard } from "@/components/dashboards/master-admin-dashboard"
import { DistributorDashboard } from "@/components/dashboards/distributor-dashboard"
import { EmployeeDashboard } from "@/components/dashboards/employee-dashboard"
import { DealerDashboard } from "@/components/dashboards/dealer-dashboard" // Import the new dashboard
import { CustomerDashboard } from "@/components/dashboards/customer-dashboard"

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
    case "distributor":
      return <DistributorDashboard />
    case "employee":
      return <EmployeeDashboard />
    case "dealer":
      return <DealerDashboard /> // Render the new dashboard
    case "customer": // **NEW**: Add the case for customers
      return <CustomerDashboard />
    default:
      return <LoginForm />
  }
}
