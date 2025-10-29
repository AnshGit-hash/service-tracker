// components/dashboards/master-admin-dashboard.tsx
"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Building2, Users, Briefcase, Activity, Edit, UserCog, Wrench, Calendar as CalendarIcon } from "lucide-react" // Import CalendarIcon
import { useAuth } from "@/components/auth-provider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { EditFirmModal } from "@/components/modals/edit-firm-modal" // Keep if used for general edits
import { EditCustomerModal } from "@/components/modals/edit-customer-modal"
import { CreateFirmAdminModal } from "@/components/modals/create-firm-admin-modal"
import { CreateServiceCenterModal } from "@/components/modals/create-service-center-modal"
import { Badge } from "@/components/ui/badge"
import { EditFirmAdminModal } from "../modals/edit-firm-admin-modal"
import { ManageSubscriptionModal } from "@/components/modals/manage-subscription-modal" // Import the new modal

// Updated Firm interface
interface Firm {
  id: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  website?: string;
  type: string;
  registrationDate: string;
  employeeCount: number;
  adminName: string;
  subscriptionTier: 'basic' | 'advanced';
  subscriptionStatus: 'active' | 'inactive' | 'trialing' | 'past_due'; // Use Firm model status types
  subscriptionExpiryDate?: string; // Comes as string/null from API
}

// Updated ServiceCenter interface
interface ServiceCenter {
  id: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  website?: string;
  type: string;
  registrationDate: string;
  status: "active" | "inactive"; // Admin status
  adminName: string;
  subscriptionTier: 'basic' | 'advanced';
  subscriptionStatus: 'active' | 'inactive' | 'trialing' | 'past_due';
  subscriptionExpiryDate?: string;
}

interface FirmAdmin {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: 'firmAdmin';
  firmName: string;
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
  const [serviceCenters, setServiceCenters] = useState<ServiceCenter[]>([])
  const [firmAdmins, setFirmAdmins] = useState<FirmAdmin[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])

  const [showCreateFirmAdmin, setShowCreateFirmAdmin] = useState(false)
  const [showCreateServiceCenter, setShowCreateServiceCenter] = useState(false)
  const [editingFirm, setEditingFirm] = useState<Firm | null>(null); // Keep if general edit is needed
  const [managingSubscriptionFirm, setManagingSubscriptionFirm] = useState<Firm | ServiceCenter | null>(null); // State for the new modal
  const [editingFirmAdmin, setEditingFirmAdmin] = useState<FirmAdmin | null>(null);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);

  useEffect(() => {
    fetchAllData()
  }, [])

  const fetchAllData = () => {
    fetchFirms()
    fetchServiceCenters()
    fetchFirmAdmins()
    fetchCustomers()
  }

  const fetchFirms = async () => {
    try {
      const response = await fetch("/api/master-admin/firms")
      if (response.ok) setFirms(await response.json())
      else console.error("Failed to fetch firms:", response.statusText);
    } catch (error) {
      console.error("Error fetching firms:", error)
    }
  }

  const fetchServiceCenters = async () => {
    try {
      const response = await fetch("/api/master-admin/service-centers")
      if (response.ok) setServiceCenters(await response.json())
      else console.error("Failed to fetch service centers:", response.statusText);
    } catch (error) {
      console.error("Error fetching service centers:", error)
    }
  }

  const fetchFirmAdmins = async () => {
    try {
      const response = await fetch("/api/master-admin/admins");
      if(response.ok) {
        const data = await response.json();
        setFirmAdmins(data.sort((a: FirmAdmin, b: FirmAdmin) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
      } else {
        console.error("Failed to fetch firm admins:", response.statusText);
      }
    } catch (error) {
      console.error("Error fetching firm admins:", error)
    }
  }

  const fetchCustomers = async () => {
    try {
      const response = await fetch("/api/master-admin/customers")
      if (response.ok) setCustomers(await response.json())
      else console.error("Failed to fetch customers:", response.statusText);
    } catch (error) {
      console.error("Error fetching customers:", error)
    }
  }

  // Removed handleSubscriptionChange as modal handles API call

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
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Service Centers</CardTitle><Wrench className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{serviceCenters.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Admins</CardTitle><UserCog className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{firmAdmins.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Customers</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{customers.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Employees</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{totalEmployees}</div></CardContent></Card>
        </div>

        <Tabs defaultValue="firms" className="space-y-6">
          <TabsList className="bg-gray-800 border-gray-700">
            <TabsTrigger value="firms" className="data-[state=active]:bg-red-600">Firms</TabsTrigger>
            <TabsTrigger value="service-centers" className="data-[state=active]:bg-red-600">Service Centers</TabsTrigger>
            <TabsTrigger value="firmAdmins" className="data-[state=active]:bg-red-600">Firm Admins</TabsTrigger>
            <TabsTrigger value="customers" className="data-[state=active]:bg-red-600">Customers</TabsTrigger>
          </TabsList>

          <TabsContent value="firms" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Registered Firms</h2>
              {/* Add Firm button now redirects to Firm Admins tab */}
               <Button onClick={() => setShowCreateFirmAdmin(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Firm</Button>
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
                     {/* --- Subscription Display Block --- */}
                    <div className="space-y-1 pt-2 border-t border-gray-700/50 mt-2">
                        <div className="flex items-center justify-between">
                            <span className="text-sm text-gray-400">Subscription:</span>
                            <Badge
                                variant={firm.subscriptionStatus === 'active' ? 'default' : firm.subscriptionStatus === 'inactive' ? 'destructive' : 'secondary'}
                                className={`capitalize ${firm.subscriptionStatus === 'active' ? 'bg-green-600' : firm.subscriptionStatus === 'inactive' ? 'bg-red-600' : 'bg-yellow-600'}`}
                            >
                                {firm.subscriptionStatus}
                            </Badge>
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-sm text-gray-400">Tier:</span>
                            <span className="text-sm font-medium text-white capitalize">{firm.subscriptionTier}</span>
                        </div>
                        {firm.subscriptionExpiryDate && (
                            <div className="flex items-center justify-between">
                                <span className="text-sm text-gray-400">Expires:</span>
                                <span className="text-sm font-medium text-white">
                                    {new Date(firm.subscriptionExpiryDate).toLocaleDateString()}
                                </span>
                            </div>
                        )}
                    </div>
                     {/* --- END Subscription Display Block --- */}
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-gray-400">Employees: {firm.employeeCount}</span>
                    </div>
                    <p className="text-xs text-gray-500 pt-2">Registered: {new Date(firm.registrationDate).toLocaleDateString()}</p>
                  </CardContent>
                   <div className="p-4 pt-0 flex gap-2">
                     <Button onClick={() => setManagingSubscriptionFirm(firm)} variant="outline" className="flex-1 border-yellow-600 text-yellow-400 hover:bg-yellow-600/20 bg-transparent">
                         <CalendarIcon className="h-4 w-4 mr-2" />Manage Subscription
                     </Button>
                     {/* Optional: Add a separate Edit button for other details if needed */}
                      <Button onClick={() => setEditingFirm(firm)} variant="outline" className="flex-1 border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                         <Edit className="h-4 w-4 mr-2" />Edit Details
                     </Button> 
                   </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="service-centers" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Registered Service Centers</h2>
              <Button onClick={() => setShowCreateServiceCenter(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Service Center</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {serviceCenters.map((sc) => (
                <Card key={sc.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start">
                      <div>
                        <CardTitle className="text-white">{sc.name}</CardTitle>
                        <CardDescription className="text-gray-400">{sc.email}</CardDescription>
                      </div>
                      {/* Display Admin Status Here */}
                      <Badge variant={sc.status === "active" ? "default" : "secondary"} className={sc.status === "active" ? "bg-green-600" : "bg-gray-600"}>{sc.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-2">
                    <p className="text-sm text-gray-300"><strong>Admin:</strong> {sc.adminName}</p>
                    <p className="text-sm text-gray-300"><strong>Contact:</strong> {sc.phone}</p>
                    <p className="text-sm text-gray-300"><strong>Address:</strong> {sc.address}</p>
                     {/* --- Subscription Display Block --- */}
                     <div className="space-y-1 pt-2 border-t border-gray-700/50 mt-2">
                        <div className="flex items-center justify-between">
                            <span className="text-sm text-gray-400">Subscription:</span>
                            <Badge
                                variant={sc.subscriptionStatus === 'active' ? 'default' : sc.subscriptionStatus === 'inactive' ? 'destructive' : 'secondary'}
                                className={`capitalize ${sc.subscriptionStatus === 'active' ? 'bg-green-600' : sc.subscriptionStatus === 'inactive' ? 'bg-red-600' : 'bg-yellow-600'}`}
                            >
                                {sc.subscriptionStatus}
                            </Badge>
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-sm text-gray-400">Tier:</span>
                            <span className="text-sm font-medium text-white capitalize">{sc.subscriptionTier}</span>
                        </div>
                        {sc.subscriptionExpiryDate && (
                            <div className="flex items-center justify-between">
                                <span className="text-sm text-gray-400">Expires:</span>
                                <span className="text-sm font-medium text-white">
                                    {new Date(sc.subscriptionExpiryDate).toLocaleDateString()}
                                </span>
                            </div>
                        )}
                    </div>
                    {/* --- END Subscription Display Block --- */}
                    <p className="text-xs text-gray-500 pt-2">Registered: {new Date(sc.registrationDate).toLocaleDateString()}</p>
                  </CardContent>
                  <div className="p-4 pt-0">
                    <Button onClick={() => setManagingSubscriptionFirm(sc)} variant="outline" className="w-full border-yellow-600 text-yellow-400 hover:bg-yellow-600/20 bg-transparent">
                        <CalendarIcon className="h-4 w-4 mr-2" />Manage Subscription
                    </Button>
                     {/* Optional: Add separate edit button if needed */}
                     {/* <Button onClick={() => setEditingFirm(sc as any)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent mt-2"><Edit className="h-4 w-4 mr-2" />Edit Details</Button> */}
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="firmAdmins" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Firm Administrators</h2>
              {/* Add Firm Admin button redirects */}
               <Button onClick={() => setShowCreateFirmAdmin(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Firm Admin</Button>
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
                    <p className="text-sm text-gray-300"><strong>Role:</strong> <span className="capitalize">{admin.role}</span></p>
                    <p className="text-sm text-gray-300"><strong>Firm:</strong> {admin.firmName}</p>
                    <p className="text-sm text-gray-300"><strong>Phone:</strong> {admin.phone}</p>
                    <p className="text-xs text-gray-500 pt-2">Created: {new Date(admin.createdAt).toLocaleDateString()}</p>
                  </CardContent>
                  <div className="p-4 pt-0">
                    <Button onClick={() => setEditingFirmAdmin(admin)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Admin</Button>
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
      {showCreateFirmAdmin && <CreateFirmAdminModal onClose={() => setShowCreateFirmAdmin(false)} onSubmit={() => { setShowCreateFirmAdmin(false); fetchAllData(); }} />}
      {showCreateServiceCenter && <CreateServiceCenterModal onClose={() => setShowCreateServiceCenter(false)} onSubmit={() => { setShowCreateServiceCenter(false); fetchAllData(); }} />}

      {/* Render the new subscription modal */}
      {managingSubscriptionFirm && (
        <ManageSubscriptionModal
          firm={managingSubscriptionFirm}
          onClose={() => setManagingSubscriptionFirm(null)}
          onSubmit={() => {
            fetchAllData(); // Refresh lists after subscription update
          }}
        />
      )}

      {/* Keep EditFirmModal if needed for general firm edits */}
       {editingFirm && <EditFirmModal firm={editingFirm} onClose={() => setEditingFirm(null)} onSubmit={() => { setEditingFirm(null); fetchFirms(); fetchServiceCenters(); }} />} 

      {editingFirmAdmin &&
        <EditFirmAdminModal admin={editingFirmAdmin} onClose={() => setEditingFirmAdmin(null)} onSubmit={() => { setEditingFirmAdmin(null); fetchFirmAdmins(); }} />
      }

      {editingCustomer && <EditCustomerModal customer={editingCustomer} onClose={() => setEditingCustomer(null)} onSubmit={() => { setEditingCustomer(null); fetchCustomers(); }} />}
    </div>
  )
}