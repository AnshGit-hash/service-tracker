"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { WarrantyCheckButton } from "@/components/brand-warranty/warranty-check-button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Building2, Users, Wrench, Calendar as CalendarIcon, MessageCircle, CheckCircle, Edit, UserCog, RefreshCw, History, BellRing, UserPlus, Settings, KeyRound } from "lucide-react"
import { WhatsAppSettingsModal } from "@/components/modals/whatsapp-settings-modal"
import { useAuth } from "@/components/auth-provider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { EditFirmModal } from "@/components/modals/edit-firm-modal"
import { EditCustomerModal } from "@/components/modals/edit-customer-modal"
import { CreateFirmAdminModal } from "@/components/modals/create-firm-admin-modal"
import { CreateServiceCenterModal } from "@/components/modals/create-service-center-modal"
import { ApproveRegistrationModal } from "@/components/modals/approve-registration-modal"
import { Badge } from "@/components/ui/badge"
import { EditFirmAdminModal } from "../modals/edit-firm-admin-modal"
import { ManageSubscriptionModal } from "@/components/modals/manage-subscription-modal"
import { TransactionHistoryModal } from "@/components/modals/transaction-history-modal"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useToast } from "@/hooks/use-toast"
import { ProfileSettingsModal } from "@/components/modals/profile-settings-modal"
import { ResetUserPasswordModal } from "@/components/modals/reset-user-password-modal"
import { WhatsAppInboxView } from "@/components/whatsapp-inbox-view"
import { PendingSignupsView } from "@/components/pending-signups-view"
import { masterAdminApi } from "@/components/master-admin/api"
import { PlansView } from "@/components/master-admin/plans-view"
import { AuditView } from "@/components/master-admin/audit-view"
import { LimitAlertsView } from "@/components/master-admin/limit-alerts-view"
import { LicTabTriggers } from "@/components/master-admin/tab-triggers"
import { LicensesTabContent } from "@/components/master-admin/licenses"
import { isSaas } from "@/lib/edition"
import { StateChip } from "@/components/master-admin/shared"
import { ServiceCenterUsersDialog } from "@/components/master-admin/service-center-users-dialog"
import { formatDay } from "@/components/master-admin/logic"
import type { FirmSummary } from "@/components/master-admin/types"

const statusBadgeClass = (status?: string) =>
  status === "active" ? "bg-green-600" : status === "pending" ? "bg-yellow-600" : status === "rejected" ? "bg-red-600" : "bg-gray-600"

// --- Interfaces ---
// Firm rows carry the plan fields from GET /api/master-admin/firms (API.md L2); see components/master-admin/api.ts.
type Firm = FirmSummary & { id: string; name: string; address: string; phone: string; email: string; type: string; registrationDate: string; employeeCount: number; adminName: string }

interface ServiceCenter {
  id: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  website?: string;
  type: string;
  registrationDate: string;
  status: "active" | "inactive" | "pending" | "rejected";
  adminName: string;
  subscriptionTier: 'basic' | 'advanced';
  subscriptionStatus: 'active' | 'inactive' | 'trialing' | 'past_due' | 'pending';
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

interface Inquiry {
    _id: string;
    name: string;
    email: string;
    phone: string;
    message?: string;
    type: 'general_inquiry' | 'registration_request';
    status: 'pending' | 'contacted' | 'resolved';
    firmName?: string;
    address?: string;
    website?: string;
    adminName?: string;
    adminEmail?: string;
    adminPhone?: string;
    role?: string;
    createdAt: string;
}

export function MasterAdminDashboard() {
  const { user, logout } = useAuth()
  const { toast } = useToast()
  
  const [firms, setFirms] = useState<Firm[]>([])
  const [serviceCenters, setServiceCenters] = useState<ServiceCenter[]>([])
  const [firmAdmins, setFirmAdmins] = useState<FirmAdmin[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [inquiries, setInquiries] = useState<Inquiry[]>([])
  const [pendingCount, setPendingCount] = useState(0)
  const alertCount = firms.reduce((n, f) => n + (f.limitAlerts || 0), 0)

  // Modal States
  const [showCreateFirmAdmin, setShowCreateFirmAdmin] = useState(false)
  const [showCreateServiceCenter, setShowCreateServiceCenter] = useState(false)
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false)
  const [showResetPassword, setShowResetPassword] = useState(false)
  const [showWhatsAppSettings, setShowWhatsAppSettings] = useState(false)
  
  const [editingFirm, setEditingFirm] = useState<Firm | null>(null)
  const [managingSubscriptionFirm, setManagingSubscriptionFirm] = useState<Firm | ServiceCenter | null>(null)
  const [managingKind, setManagingKind] = useState<"firm" | "service-center">("firm")
  const [staffServiceCenter, setStaffServiceCenter] = useState<ServiceCenter | null>(null)
  const [historyFirm, setHistoryFirm] = useState<Firm | ServiceCenter | null>(null)
  const [editingFirmAdmin, setEditingFirmAdmin] = useState<FirmAdmin | null>(null)
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null)
  
  const [approvingInquiry, setApprovingInquiry] = useState<Inquiry | null>(null)

  // Loading States
  const [loading, setLoading] = useState(false);

  useEffect(() => { fetchAllData() }, [])

  const fetchAllData = () => {
    setLoading(true);
    Promise.all([
        fetchFirms(),
        fetchServiceCenters(),
        fetchFirmAdmins(),
        fetchCustomers(),
        fetchInquiries()
    ]).finally(() => setLoading(false));
  }

  const fetchFirms = async () => { try { setFirms((await masterAdminApi.listFirms()) as Firm[]) } catch (e) { console.error(e) } }
  const fetchServiceCenters = async () => { try { const res = await fetch("/api/master-admin/service-centers"); if (res.ok) setServiceCenters(await res.json()); } catch (e) { console.error(e) } }
  const fetchFirmAdmins = async () => { try { const res = await fetch("/api/master-admin/admins"); if (res.ok) setFirmAdmins(await res.json()); } catch (e) { console.error(e) } }
  const fetchCustomers = async () => { try { const res = await fetch("/api/master-admin/customers"); if (res.ok) setCustomers(await res.json()); } catch (e) { console.error(e) } }
  const fetchInquiries = async () => { try { const res = await fetch("/api/master-admin/inquiries"); if (res.ok) setInquiries(await res.json()); } catch (e) { console.error(e) } }

  const updateInquiryStatus = async (id: string, status: string) => {
      try {
          const res = await fetch("/api/master-admin/inquiries", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id, status })
          });
          if (res.ok) {
              toast({ title: "Updated", description: "Inquiry status updated." });
              fetchInquiries();
          }
      } catch (e) {
          console.error(e);
          toast({ title: "Error", description: "Failed to update inquiry.", variant: "destructive" });
      }
  }

  const sendPaymentReminder = async (firmId: string, firmName: string) => {
      try {
          const res = await fetch("/api/master-admin/notifications", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ 
                  firmId, 
                  message: `Payment Reminder: Your subscription for ${firmName} is expiring or has expired. Please clear your dues to avoid service interruption.`,
                  type: 'payment_reminder'
              })
          });

          if (res.ok) {
              toast({ title: "Reminder Sent", description: `Payment reminder sent to ${firmName}.` });
          } else {
              throw new Error("Failed to send reminder");
          }
      } catch (error) {
          toast({ title: "Error", description: "Could not send reminder.", variant: "destructive" });
      }
  }

  return (
    <div className="min-h-screen bg-gray-900">
      <header className="bg-gray-800 shadow-sm border-b border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap justify-between items-center gap-3 py-4">
            <div>
              <h1 className="text-2xl font-bold text-white">Master Admin Dashboard</h1>
              <p className="text-sm text-gray-300">System Overview - Welcome, {user?.name}</p>
            </div>
            <div className="flex flex-wrap gap-2">
                <Button onClick={fetchAllData} variant="outline" className="px-3 sm:px-4 border-gray-600 text-white hover:bg-gray-700 bg-transparent" title="Refresh Data">
                    <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </Button>
                <Button onClick={() => setShowResetPassword(true)} variant="outline" className="px-3 sm:px-4 border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                    <KeyRound className="h-4 w-4 sm:mr-2" />
                    Reset Password
                </Button>
                <Button onClick={() => setShowWhatsAppSettings(true)} variant="outline" className="px-3 sm:px-4 border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                    <MessageCircle className="h-4 w-4 sm:mr-2" />
                    WhatsApp
                </Button>
                <WarrantyCheckButton className="px-3 sm:px-4 border-gray-600 text-white hover:bg-gray-700 bg-transparent" />
                <Button onClick={() => setIsProfileModalOpen(true)} variant="outline" className="px-3 sm:px-4 border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                    <Settings className="h-4 w-4 sm:mr-2" />
                    Settings
                </Button>
                <Button onClick={logout} variant="outline" className="px-3 sm:px-4 border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                    <LogOut className="h-4 w-4 sm:mr-2" />
                    Logout
                </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-6 mb-8">
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Firms</CardTitle><Building2 className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{firms.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Service Centers</CardTitle><Wrench className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{serviceCenters.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Admins</CardTitle><UserCog className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{firmAdmins.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Total Customers</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{customers.length}</div></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Pending Inquiries</CardTitle><MessageCircle className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{inquiries.filter(i => i.status === 'pending').length}</div></CardContent></Card>
        </div>

        <Tabs defaultValue="pending-signups" className="space-y-6">
          <TabsList className="bg-gray-800 border-gray-700 flex-wrap h-auto">
            <TabsTrigger value="pending-signups" className="data-[state=active]:bg-red-600">Pending Sign-ups{pendingCount > 0 && <Badge className="ml-2 bg-yellow-600 text-white">{pendingCount}</Badge>}</TabsTrigger>
            <TabsTrigger value="inquiries" className="data-[state=active]:bg-red-600">Inquiries</TabsTrigger>
            <TabsTrigger value="firms" className="data-[state=active]:bg-red-600">Firms</TabsTrigger>
            <LicTabTriggers alertCount={alertCount} />
            {isSaas() && <TabsTrigger value="licenses" className="data-[state=active]:bg-red-600">Licenses</TabsTrigger>}
            <TabsTrigger value="service-centers" className="data-[state=active]:bg-red-600">Service Centers</TabsTrigger>
            <TabsTrigger value="firmAdmins" className="data-[state=active]:bg-red-600">Firm Admins</TabsTrigger>
            <TabsTrigger value="customers" className="data-[state=active]:bg-red-600">Customers</TabsTrigger>
            <TabsTrigger value="whatsapp" className="data-[state=active]:bg-red-600">WhatsApp</TabsTrigger>
          </TabsList>

          <TabsContent value="pending-signups" className="space-y-6">
            <PendingSignupsView onCountChange={setPendingCount} onApproved={fetchAllData} />
          </TabsContent>

          <TabsContent value="inquiries" className="space-y-6">
            <Card className="bg-gray-800 border-gray-700">
                <CardHeader><CardTitle className="text-white">Inquiries & Registrations</CardTitle></CardHeader>
                <CardContent>
                    <Table>
                        <TableHeader>
                            <TableRow className="hover:bg-gray-700/50 border-gray-700"><TableHead className="text-white">Date</TableHead><TableHead className="text-white">Name</TableHead><TableHead className="text-white">Type</TableHead><TableHead className="text-white">Details</TableHead><TableHead className="text-white">Status</TableHead><TableHead className="text-white">Actions</TableHead></TableRow>
                        </TableHeader>
                        <TableBody>
                            {inquiries.map(inq => (
                                <TableRow key={inq._id} className="hover:bg-gray-700/50 border-gray-700">
                                    <TableCell className="text-gray-300">{new Date(inq.createdAt).toLocaleDateString()}</TableCell>
                                    <TableCell className="text-gray-300"><div>{inq.name}</div><div className="text-xs text-gray-500">{inq.phone}</div></TableCell>
                                    <TableCell><Badge variant="outline" className="text-gray-300 border-gray-500">{inq.type === 'registration_request' ? 'Registration' : 'General'}</Badge></TableCell>
                                    <TableCell className="text-gray-300 max-w-xs truncate">
                                        {inq.type === 'registration_request' ? `Firm: ${inq.firmName}, Address: ${inq.address}` : inq.message}
                                    </TableCell>
                                    <TableCell><Badge className={inq.status === 'pending' ? 'bg-yellow-600' : inq.status === 'resolved' ? 'bg-green-600' : 'bg-blue-600'}>{inq.status}</Badge></TableCell>
                                    <TableCell className="flex gap-2">
                                        {inq.status !== 'resolved' && (
                                            <>
                                                {inq.type === 'registration_request' && (
                                                    <Button size="icon" variant="ghost" onClick={() => setApprovingInquiry(inq)} title="Approve & Create Account" className="hover:bg-gray-700 text-green-400">
                                                        <UserPlus className="h-4 w-4"/>
                                                    </Button>
                                                )}
                                                
                                                <Button size="icon" variant="ghost" onClick={() => updateInquiryStatus(inq._id, 'contacted')} title="Mark Contacted" className="hover:bg-gray-700"><MessageCircle className="h-4 w-4 text-blue-400"/></Button>
                                                <Button size="icon" variant="ghost" onClick={() => updateInquiryStatus(inq._id, 'resolved')} title="Mark Resolved" className="hover:bg-gray-700"><CheckCircle className="h-4 w-4 text-green-400"/></Button>
                                            </>
                                        )}
                                    </TableCell>
                                </TableRow>
                            ))}
                            {inquiries.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-gray-500">No inquiries found.</TableCell></TableRow>}
                        </TableBody>
                    </Table>
                </CardContent>
            </Card>
          </TabsContent>

          {/* ... (Other Tabs Content Unchanged) ... */}
           <TabsContent value="firms" className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-2"><h2 className="text-xl font-semibold text-white">Registered Firms</h2><Button onClick={() => setShowCreateFirmAdmin(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Firm</Button></div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {firms.map((firm) => (
                <Card key={firm.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0 break-words"><CardTitle className="text-white">{firm.name}</CardTitle><CardDescription className="text-gray-400">{firm.email}</CardDescription></div>
                      <StateChip state={firm.access.state} />
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-2">
                    <p className="text-sm text-gray-300"><strong>Owner:</strong> {firm.adminName}</p>
                    <p className="text-sm text-gray-300"><strong>Contact:</strong> {firm.phone}</p>
                    <p className="text-sm text-gray-300"><strong>Plan:</strong> {firm.plan.name}{firm.overridden && <Badge className="ml-2 bg-yellow-700 text-white" title="This firm differs from its plan template">Overridden</Badge>}</p>
                    <p className="text-sm text-gray-300"><strong>Features:</strong> {firm.modulesOn} of {firm.modulesTotal} modules on</p>
                    <p className="text-sm text-gray-300"><strong>Expiry:</strong> {firm.access.expiresOn ? formatDay(firm.access.expiresOn) : firm.subscriptionExpiryDate ? new Date(firm.subscriptionExpiryDate).toLocaleDateString() : 'N/A'}</p>
                    {firm.limitAlerts > 0 && <p className="text-sm text-yellow-300">{firm.limitAlerts} limit {firm.limitAlerts === 1 ? "alert" : "alerts"}</p>}
                  </CardContent>
                  <div className="p-4 pt-0 flex flex-col gap-2">
                    <div className="flex gap-2">
                     <Button onClick={() => { setManagingKind("firm"); setManagingSubscriptionFirm(firm) }} variant="outline" className="flex-1 border-yellow-600 text-yellow-400 hover:bg-yellow-600/20 bg-transparent"><CalendarIcon className="h-4 w-4 mr-2" />Plan &amp; access</Button>
                     <Button onClick={() => setEditingFirm(firm)} variant="outline" className="flex-1 border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit</Button> 
                    </div>
                    <div className="flex gap-2">
                         <Button onClick={() => setHistoryFirm(firm)} variant="ghost" className="flex-1 text-gray-400 hover:text-white hover:bg-gray-700"><History className="h-4 w-4 mr-2" />History</Button>
                         <Button onClick={() => sendPaymentReminder(firm.id, firm.name)} variant="ghost" className="flex-1 text-red-400 hover:text-red-300 hover:bg-red-900/20" title="Send Payment Reminder"><BellRing className="h-4 w-4 mr-2" />Remind</Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="plans"><PlansView /></TabsContent>
          <TabsContent value="limit-alerts"><LimitAlertsView onChanged={fetchFirms} /></TabsContent>
          <TabsContent value="audit"><AuditView firms={firms} /></TabsContent>
          <LicensesTabContent />

          <TabsContent value="service-centers" className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-xl font-semibold text-white">Registered Service Centers</h2>
              <Button onClick={() => setShowCreateServiceCenter(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Service Center</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {serviceCenters.map((sc) => (
                <Card key={sc.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0 break-words">
                        <CardTitle className="text-white">{sc.name}</CardTitle>
                        <CardDescription className="text-gray-400">{sc.email}</CardDescription>
                      </div>
                      <Badge variant={sc.status === "active" ? "default" : "secondary"} className={statusBadgeClass(sc.status)}>{sc.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-2">
                    <p className="text-sm text-gray-300"><strong>Admin:</strong> {sc.adminName}</p>
                    <p className="text-sm text-gray-300"><strong>Contact:</strong> {sc.phone}</p>
                    <p className="text-sm text-gray-300"><strong>Expiry:</strong> {sc.subscriptionExpiryDate ? new Date(sc.subscriptionExpiryDate).toLocaleDateString() : 'N/A'}</p>
                  </CardContent>
                  <div className="p-4 pt-0 flex flex-col gap-2">
                    <div className="flex gap-2">
                      <Button onClick={() => { setManagingKind("service-center"); setManagingSubscriptionFirm(sc) }} variant="outline" className="flex-1 border-yellow-600 text-yellow-400 hover:bg-yellow-600/20 bg-transparent">
                          <CalendarIcon className="h-4 w-4 mr-2" />Subscription
                      </Button>
                      <Button variant="outline" className="flex-1 border-gray-600 text-gray-500 cursor-not-allowed bg-transparent" disabled><Edit className="h-4 w-4 mr-2" />Edit</Button>
                    </div>
                    <Button onClick={() => setStaffServiceCenter(sc)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><UserCog className="h-4 w-4 mr-2" />Switched-off staff</Button>
                     <div className="flex gap-2">
                         <Button onClick={() => setHistoryFirm(sc)} variant="ghost" className="flex-1 text-gray-400 hover:text-white hover:bg-gray-700"><History className="h-4 w-4 mr-2" />History</Button>
                         <Button onClick={() => sendPaymentReminder(sc.id, sc.name)} variant="ghost" className="flex-1 text-red-400 hover:text-red-300 hover:bg-red-900/20" title="Send Payment Reminder"><BellRing className="h-4 w-4 mr-2" />Remind</Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="firmAdmins" className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-xl font-semibold text-white">Firm Administrators</h2>
               <Button onClick={() => setShowCreateFirmAdmin(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Firm Admin</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {firmAdmins.map((admin) => (
                <Card key={admin.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0 break-words">
                        <CardTitle className="text-white">{admin.name}</CardTitle>
                        <CardDescription className="text-gray-400">{admin.email}</CardDescription>
                      </div>
                      <Badge variant={admin.status === "active" ? "default" : "secondary"} className={statusBadgeClass(admin.status)}>{admin.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-1">
                    <p className="text-sm text-gray-300"><strong>Role:</strong> <span className="capitalize">{admin.role}</span></p>
                    <p className="text-sm text-gray-300"><strong>Firm:</strong> {admin.firmName}</p>
                    <p className="text-sm text-gray-300"><strong>Phone:</strong> {admin.phone}</p>
                  </CardContent>
                  <div className="p-4 pt-0">
                    <Button onClick={() => setEditingFirmAdmin(admin)} disabled={(admin.status as string) === "pending" || (admin.status as string) === "rejected"} title={(admin.status as string) === "pending" ? "Use Pending Sign-ups to approve or reject" : undefined} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><UserCog className="h-4 w-4 mr-2" />Edit Admin</Button>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="customers" className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-xl font-semibold text-white">Registered Customers</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {customers.map((customer) => (
                <Card key={customer.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader>
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0 break-words">
                        <CardTitle className="text-white">{customer.name}</CardTitle>
                        <CardDescription className="text-gray-400">{customer.email}</CardDescription>
                      </div>
                      <Badge variant={customer.status === "active" ? "default" : "secondary"} className={statusBadgeClass(customer.status)}>{customer.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-grow space-y-1">
                    <p className="text-sm text-gray-300"><strong>Phone:</strong> {customer.phone}</p>
                  </CardContent>
                  <div className="p-4 pt-0">
                    <Button onClick={() => setEditingCustomer(customer)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><UserCog className="h-4 w-4 mr-2" />Edit Customer</Button>
                  </div>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="whatsapp">
            <WhatsAppInboxView />
          </TabsContent>
        </Tabs>
      </main>

      {/* Modals */}
      {showCreateFirmAdmin && <CreateFirmAdminModal onClose={() => setShowCreateFirmAdmin(false)} onSubmit={() => { setShowCreateFirmAdmin(false); fetchAllData(); }} />}
      {showCreateServiceCenter && <CreateServiceCenterModal onClose={() => setShowCreateServiceCenter(false)} onSubmit={() => { setShowCreateServiceCenter(false); fetchAllData(); }} />}
      
      {approvingInquiry && (
        <ApproveRegistrationModal 
            inquiry={approvingInquiry} 
            onClose={() => setApprovingInquiry(null)} 
            onSubmit={() => { setApprovingInquiry(null); fetchAllData(); }} 
        />
      )}

      {managingSubscriptionFirm && (
        <ManageSubscriptionModal
          firm={managingSubscriptionFirm}
          kind={managingKind}
          onClose={() => setManagingSubscriptionFirm(null)}
          onSubmit={() => { fetchAllData(); }}
        />
      )}

      {staffServiceCenter && (
        <ServiceCenterUsersDialog
          serviceCenter={staffServiceCenter}
          onClose={() => setStaffServiceCenter(null)}
          onChanged={fetchServiceCenters}
        />
      )}

      {historyFirm && (
        <TransactionHistoryModal
          firm={historyFirm}
          onClose={() => setHistoryFirm(null)}
        />
      )}

      {editingFirm && <EditFirmModal firm={editingFirm} onClose={() => setEditingFirm(null)} onSubmit={() => { setEditingFirm(null); fetchAllData(); }} />} 
      
      {editingFirmAdmin && <EditFirmAdminModal admin={editingFirmAdmin} onClose={() => setEditingFirmAdmin(null)} onSubmit={() => { setEditingFirmAdmin(null); fetchFirmAdmins(); }} />}
      
      {editingCustomer && <EditCustomerModal customer={editingCustomer} onClose={() => setEditingCustomer(null)} onSubmit={() => { setEditingCustomer(null); fetchCustomers(); }} />}

      {isProfileModalOpen && (
        <ProfileSettingsModal 
            user={user} 
            onClose={() => setIsProfileModalOpen(false)}
            onSuccess={() => {
                setIsProfileModalOpen(false);
                window.location.reload(); // Refresh header user info
            }}
        />
      )}

      {showResetPassword && (
        <ResetUserPasswordModal onClose={() => setShowResetPassword(false)} />
      )}

      {showWhatsAppSettings && (
        <WhatsAppSettingsModal onClose={() => setShowWhatsAppSettings(false)} />
      )}
    </div>
  )
}