"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Building2, Users, UserCheck, Activity, Edit } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CreateFirmModal } from "@/components/modals/create-firm-modal"
import { CreateFirmAdminModal } from "@/components/modals/create-firm-admin-modal"
// **NEW**: Import the new edit modals
import { EditFirmModal } from "@/components/modals/edit-firm-modal"
import { EditFirmAdminModal } from "@/components/modals/edit-firm-admin-modal"
import { Badge } from "@/components/ui/badge"

interface Firm {
  id: string
  name: string
  address: string
  phone: string
  email: string
  website?: string
  registrationDate: string
  status: "active" | "inactive"
  adminCount: number
  employeeCount: number
}

interface FirmAdmin {
  id: string
  name: string
  email: string
  phone: string
  role: string
  firmId: string
  firmName: string
  status: "active" | "inactive"
  createdAt: string
}

export function MasterAdminDashboard() {
  const { user, logout } = useAuth()
  const [firms, setFirms] = useState<Firm[]>([])
  const [firmAdmins, setFirmAdmins] = useState<FirmAdmin[]>([])
  const [showCreateFirm, setShowCreateFirm] = useState(false)
  const [showCreateFirmAdmin, setShowCreateFirmAdmin] = useState(false)

  // **NEW**: State for handling the edit modals
  const [editingFirm, setEditingFirm] = useState<Firm | null>(null);
  const [editingAdmin, setEditingAdmin] = useState<FirmAdmin | null>(null);

  useEffect(() => {
    fetchFirms()
    fetchFirmAdmins()
  }, [])

  const fetchFirms = async () => {
    try {
      const response = await fetch("/api/master-admin/firms")
      if (response.ok) {
        const data = await response.json()
        setFirms(data)
      }
    } catch (error) {
      console.error("Error fetching firms:", error)
    }
  }

  const fetchFirmAdmins = async () => {
    try {
      const response = await fetch("/api/master-admin/firm-admins")
      if (response.ok) {
        const data = await response.json()
        setFirmAdmins(data)
      }
    } catch (error) {
      console.error("Error fetching firm admins:", error)
    }
  }

  const totalEmployees = firms.reduce((sum, firm) => sum + firm.employeeCount, 0)
  const totalAdmins = firms.reduce((sum, firm) => sum + firm.adminCount, 0)

  return (
    <div className="min-h-screen bg-gray-900">
      {/* Header */}
      <header className="bg-gray-800 shadow-sm border-b border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4">
            <div>
              <h1 className="text-2xl font-bold text-white">Master Admin Dashboard</h1>
              <p className="text-sm text-gray-300">System Overview - Welcome, {user?.name}</p>
            </div>
            <div className="flex items-center space-x-4">
              <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                <LogOut className="h-4 w-4 mr-2" />
                Logout
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Firms</CardTitle><Building2 className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{firms.length}</div><p className="text-xs text-gray-400">Registered firms</p></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Firm Admins</CardTitle><UserCheck className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{totalAdmins}</div><p className="text-xs text-gray-400">Active administrators</p></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Employees</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{totalEmployees}</div><p className="text-xs text-gray-400">Across all firms</p></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">System Status</CardTitle><Activity className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-green-400">Active</div><p className="text-xs text-gray-400">All systems operational</p></CardContent></Card>
        </div>

        {/* Tabs */}
        <Tabs defaultValue="firms" className="space-y-6">
          <TabsList className="bg-gray-800 border-gray-700">
            <TabsTrigger value="firms" className="data-[state=active]:bg-red-600">Firms</TabsTrigger>
            <TabsTrigger value="admins" className="data-[state=active]:bg-red-600">Firm Admins</TabsTrigger>
          </TabsList>

          {/* Firms Tab */}
          <TabsContent value="firms" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Registered Firms</h2>
              <Button onClick={() => setShowCreateFirm(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Firm</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {firms.map((firm) => (
                <Card key={firm.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start">
                      <div>
                        <CardTitle className="text-white">{firm.name}</CardTitle>
                        <CardDescription className="text-gray-400">{firm.email}</CardDescription>
                      </div>
                      <Badge variant={firm.status === "active" ? "default" : "secondary"} className={firm.status === "active" ? "bg-green-600" : "bg-gray-600"}>{firm.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-2">
                    <p className="text-sm text-gray-300"><strong>Contact:</strong> {firm.phone}</p>
                    <p className="text-sm text-gray-300"><strong>Address:</strong> {firm.address}</p>
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-gray-400">Admins: {firm.adminCount}</span>
                      <span className="text-gray-400">Employees: {firm.employeeCount}</span>
                    </div>
                    <p className="text-xs text-gray-500 pt-2">Registered: {new Date(firm.registrationDate).toLocaleDateString()}</p>
                  </CardContent>
                  {/* **NEW**: Edit button for firms */}
                  <div className="p-4 pt-0">
                    <Button onClick={() => setEditingFirm(firm)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Firm</Button>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          {/* Firm Admins Tab */}
          <TabsContent value="admins" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Firm Administrators</h2>
              <Button onClick={() => setShowCreateFirmAdmin(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Create Firm Admin</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {firmAdmins.map((admin) => (
                <Card key={admin.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start">
                      <div>
                        <CardTitle className="text-white">{admin.name}</CardTitle>
                        <CardDescription className="text-gray-400">{admin.email}</CardDescription>
                      </div>
                      <Badge variant={admin.status === "active" ? "default" : "secondary"} className={admin.status === "active" ? "bg-green-600" : "bg-gray-600"}>{admin.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-1">
                    <p className="text-sm text-gray-300"><strong>Firm:</strong> {admin.firmName}</p>
                    <p className="text-sm text-gray-300"><strong>Phone:</strong> {admin.phone}</p>
                    <p className="text-xs text-gray-500 pt-2">Created: {new Date(admin.createdAt).toLocaleDateString()}</p>
                  </CardContent>
                  {/* **NEW**: Edit button for firm admins */}
                  <div className="p-4 pt-0">
                    <Button onClick={() => setEditingAdmin(admin)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Admin</Button>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>
        </Tabs>
      </main>

      {/* Modals */}
      {showCreateFirm && (
        <CreateFirmModal
          onClose={() => setShowCreateFirm(false)}
          onSubmit={() => {
            setShowCreateFirm(false)
            fetchFirms()
          }}
        />
      )}
      {showCreateFirmAdmin && (
        <CreateFirmAdminModal
          firms={firms}
          onClose={() => setShowCreateFirmAdmin(false)}
          onSubmit={() => {
            setShowCreateFirmAdmin(false)
            fetchFirmAdmins()
            fetchFirms() // Also refetch firms to update admin counts
          }}
        />
      )}

      {/* **NEW**: Render the edit modals */}
      {editingFirm && (
        <EditFirmModal
          firm={editingFirm}
          onClose={() => setEditingFirm(null)}
          onSubmit={() => {
            setEditingFirm(null);
            fetchFirms();
          }}
        />
      )}
      {editingAdmin && (
        <EditFirmAdminModal
          admin={editingAdmin}
          onClose={() => setEditingAdmin(null)}
          onSubmit={() => {
            setEditingAdmin(null);
            fetchFirmAdmins();
          }}
        />
      )}
    </div>
  )
}
