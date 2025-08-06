"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Building2, Users, Briefcase, Activity, Edit, UserCog } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { EditFirmModal } from "@/components/modals/edit-firm-modal"
import { EditDealerModal } from "@/components/modals/edit-dealer-modal"
import { EditDistributorModal } from "@/components/modals/edit-distributor-modal"
import { EditCustomerModal } from "@/components/modals/edit-customer-modal"
import { CreateDealerModal } from "@/components/modals/create-dealer-modal"
import { CreateDistributorModal } from "@/components/modals/create-distributor-modal"
import { Badge } from "@/components/ui/badge"

interface Firm {
  id: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  website?: string;
  type: string;
  registrationDate: string;
  status: "active" | "inactive";
  employeeCount: number;
  adminName: string;
}

interface Distributor {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  firmId: string;
  firmName: string;
  status: "active" | "inactive";
  createdAt: string;
}

interface Dealer {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: "active" | "inactive";
  createdAt: string;
}

interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: "active" | "inactive";
  createdAt: string;
}

export function MasterAdminDashboard() {
  const { user, logout } = useAuth()
  const [firms, setFirms] = useState<Firm[]>([])
  const [distributors, setDistributors] = useState<Distributor[]>([])
  const [dealers, setDealers] = useState<Dealer[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])

  const [showCreateDealer, setShowCreateDealer] = useState(false)
  const [showCreateDistributor, setShowCreateDistributor] = useState(false)
  const [editingFirm, setEditingFirm] = useState<Firm | null>(null);
  const [editingDistributor, setEditingDistributor] = useState<Distributor | null>(null);
  const [editingDealer, setEditingDealer] = useState<Dealer | null>(null);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);

  useEffect(() => {
    fetchFirms()
    fetchDistributors()
    fetchDealers()
    fetchCustomers()
  }, [])

  const fetchFirms = async () => {
    try {
      const response = await fetch("/api/master-admin/firms")
      if (response.ok) setFirms(await response.json())
    } catch (error) {
      console.error("Error fetching firms:", error)
    }
  }

  const fetchDistributors = async () => {
    try {
      const response = await fetch("/api/master-admin/distributors")
      if (response.ok) setDistributors(await response.json())
    } catch (error) {
      console.error("Error fetching distributors:", error)
    }
  }

  const fetchDealers = async () => {
    try {
      const response = await fetch("/api/master-admin/dealers")
      if (response.ok) setDealers(await response.json())
    } catch (error) {
      console.error("Error fetching dealers:", error)
    }
  }

  const fetchCustomers = async () => {
    try {
      const response = await fetch("/api/master-admin/customers")
      if (response.ok) setCustomers(await response.json())
    } catch (error) {
      console.error("Error fetching customers:", error)
    }
  }

  const totalEmployees = firms.reduce((sum, firm) => sum + firm.employeeCount, 0)

  return (
    <div className="min-h-screen bg-gray-900">
      <header className="bg-gray-800 shadow-sm border-b border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4">
            <div>
              <h1 className="text-2xl font-bold text-white">Master Admin Dashboard</h1>
              <p className="text-sm text-gray-300">System Overview - Welcome, {user?.name}</p>
            </div>
            <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">
              <LogOut className="h-4 w-4 mr-2" />
              Logout
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-6 mb-8">
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Firms</CardTitle><Building2 className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{firms.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Distributors</CardTitle><Briefcase className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{distributors.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Dealers</CardTitle><UserCog className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{dealers.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Customers</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{customers.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Employees</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{totalEmployees}</div></CardContent></Card>
        </div>

        <Tabs defaultValue="firms" className="space-y-6">
          <TabsList className="bg-gray-800 border-gray-700">
            <TabsTrigger value="firms" className="data-[state=active]:bg-red-600">Firms</TabsTrigger>
            <TabsTrigger value="distributors" className="data-[state=active]:bg-red-600">Distributors</TabsTrigger>
            <TabsTrigger value="dealers" className="data-[state=active]:bg-red-600">Dealers</TabsTrigger>
            <TabsTrigger value="customers" className="data-[state=active]:bg-red-600">Customers</TabsTrigger>
          </TabsList>

          <TabsContent value="firms" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Registered Firms</h2>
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
                      <Badge variant="secondary" className="capitalize bg-gray-600">{firm.type}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-2">
                    <p className="text-sm text-gray-300"><strong>Owner:</strong> {firm.adminName}</p>
                    <p className="text-sm text-gray-300"><strong>Contact:</strong> {firm.phone}</p>
                    <p className="text-sm text-gray-300"><strong>Address:</strong> {firm.address}</p>
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-gray-400">Employees: {firm.employeeCount}</span>
                    </div>
                    <p className="text-xs text-gray-500 pt-2">Registered: {new Date(firm.registrationDate).toLocaleDateString()}</p>
                  </CardContent>
                  <div className="p-4 pt-0">
                    <Button onClick={() => setEditingFirm(firm)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Firm</Button>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="distributors" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Registered Distributors</h2>
              <Button onClick={() => setShowCreateDistributor(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Distributor</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {distributors.map((distributor) => (
                <Card key={distributor.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start">
                      <div>
                        <CardTitle className="text-white">{distributor.name}</CardTitle>
                        <CardDescription className="text-gray-400">{distributor.email}</CardDescription>
                      </div>
                      <Badge variant={distributor.status === "active" ? "default" : "secondary"} className={distributor.status === "active" ? "bg-green-600" : "bg-gray-600"}>{distributor.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-1">
                    <p className="text-sm text-gray-300"><strong>Firm:</strong> {distributor.firmName}</p>
                    <p className="text-sm text-gray-300"><strong>Phone:</strong> {distributor.phone}</p>
                    <p className="text-xs text-gray-500 pt-2">Created: {new Date(distributor.createdAt).toLocaleDateString()}</p>
                  </CardContent>
                  <div className="p-4 pt-0">
                    <Button onClick={() => setEditingDistributor(distributor)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Distributor</Button>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="dealers" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Registered Dealers</h2>
              <Button onClick={() => setShowCreateDealer(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Dealer</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {dealers.map((dealer) => (
                <Card key={dealer.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start">
                      <div>
                        <CardTitle className="text-white">{dealer.name}</CardTitle>
                        <CardDescription className="text-gray-400">{dealer.email}</CardDescription>
                      </div>
                      <Badge variant={dealer.status === "active" ? "default" : "secondary"} className={dealer.status === "active" ? "bg-green-600" : "bg-gray-600"}>{dealer.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-1">
                    <p className="text-sm text-gray-300"><strong>Phone:</strong> {dealer.phone}</p>
                    <p className="text-xs text-gray-500 pt-2">Registered: {new Date(dealer.createdAt).toLocaleDateString()}</p>
                  </CardContent>
                  <div className="p-4 pt-0">
                    <Button onClick={() => setEditingDealer(dealer)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Dealer</Button>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="customers" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Registered Customers</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {customers.map((customer) => (
                <Card key={customer.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start">
                      <div>
                        <CardTitle className="text-white">{customer.name}</CardTitle>
                        <CardDescription className="text-gray-400">{customer.email}</CardDescription>
                      </div>
                      <Badge variant={customer.status === "active" ? "default" : "secondary"} className={customer.status === "active" ? "bg-green-600" : "bg-gray-600"}>{customer.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-1">
                    <p className="text-sm text-gray-300"><strong>Phone:</strong> {customer.phone}</p>
                    <p className="text-xs text-gray-500 pt-2">Registered: {new Date(customer.createdAt).toLocaleDateString()}</p>
                  </CardContent>
                  <div className="p-4 pt-0">
                    <Button onClick={() => setEditingCustomer(customer)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Customer</Button>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>
        </Tabs>
      </main>

      {/* Modals */}
      {showCreateDealer && <CreateDealerModal onClose={() => setShowCreateDealer(false)} onSubmit={() => { setShowCreateDealer(false); fetchDealers(); fetchFirms(); }} />}
      {showCreateDistributor && <CreateDistributorModal onClose={() => setShowCreateDistributor(false)} onSubmit={() => { setShowCreateDistributor(false); fetchDistributors(); fetchFirms(); }} />}

      {editingFirm && <EditFirmModal firm={editingFirm} onClose={() => setEditingFirm(null)} onSubmit={() => { setEditingFirm(null); fetchFirms(); }} />}
      {editingDistributor && <EditDistributorModal admin={editingDistributor} onClose={() => setEditingDistributor(null)} onSubmit={() => { setEditingDistributor(null); fetchDistributors(); }} />}
      {editingDealer && <EditDealerModal dealer={editingDealer} onClose={() => setEditingDealer(null)} onSubmit={() => { setEditingDealer(null); fetchDealers(); }} />}
      {editingCustomer && <EditCustomerModal customer={editingCustomer} onClose={() => setEditingCustomer(null)} onSubmit={() => { setEditingCustomer(null); fetchCustomers(); }} />}
    </div>
  )
}
