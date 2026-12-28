"use client"

import { useState, useEffect, useMemo, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { WarrantyCheckButton } from "@/components/brand-warranty/warranty-check-button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Plus, LogOut, Edit, Search, Eye, Trash2, RefreshCw, Settings, Users, AlertTriangle, CalendarClock, Building2, Bell, MapPin, List } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { AccessBanner, Gated, useDashboardTab, useEntitlements, useWriteGate } from "@/components/entitlements"
import { useToast } from "@/hooks/use-toast"
import { ProfileSettingsModal } from "@/components/modals/profile-settings-modal"
import { CreateOnSiteRequestModal } from "@/components/modals/create-on-site-request-modal"
import { EditOnSiteRequestModal } from "@/components/modals/edit-on-site-request-modal"
import { AssignEngineerModal } from "@/components/modals/assign-engineer-modal"
import { OnSiteDetailsModal, onSiteStatusColors } from "@/components/modals/on-site-details-modal"
import { CloseOnSiteRequestModal } from "@/components/modals/close-on-site-request-modal"
import { EngineerStatusModal } from "@/components/modals/engineer-status-modal"
import { CreateEngineerModal } from "@/components/modals/create-engineer-modal"
import { EditEngineerModal } from "@/components/modals/edit-engineer-modal"
import { GroupedOnSiteTickets } from "@/components/on-site/grouped-tickets"
import { BranchStockPanel } from "@/components/on-site/branch-stock-panel"
import { TransfersPanel } from "@/components/on-site/transfers-panel"
import { ON_SITE_STATUS_LABELS, getOnSiteUrgency, compareOnSiteRequests } from "@/lib/utils/on-site"
import { anySerialMatches, onSiteReplacementSerials } from "@/lib/utils/replacement-serials"

interface Engineer {
  _id: string
  name: string
  email: string
  phone: string
  role: "engineer"
  status: "active" | "inactive"
  address: string
  area?: string
  pincode?: string
  permissions?: string[]
  branchId?: string | null
  branchName?: string | null
  activeJobCount?: number
}

interface UINotification {
  _id: string
  title: string
  message: string
  kind: string
  ref: string | null
  isRead: boolean
  createdAt: string
}

const TERMINAL = ["closed", "cancelled"]

/** A service center's own workspace: its tickets, engineers, parts stock and the stock it exchanges with the firm. */
export function BranchDashboard() {
  const { user, logout } = useAuth()
  const { toast } = useToast()

  // Tabs follow the firm's modules (tickets/schedule: On-Site, engineers: Engineers, stock/transfers: Branches).
  const { tab, setTab, has } = useDashboardTab("tickets")
  const { isModuleOn, isLegacyFallback, ready } = useEntitlements()
  const gate = useWriteGate()
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false)

  const [requests, setRequests] = useState<any[]>([])
  const [engineers, setEngineers] = useState<Engineer[]>([])
  const [notifications, setNotifications] = useState<UINotification[]>([])
  const [notificationsOpen, setNotificationsOpen] = useState(false)

  const [searchTerm, setSearchTerm] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [view, setView] = useState<"list" | "engineers">("list")

  const [showCreate, setShowCreate] = useState(false)
  const [viewing, setViewing] = useState<any | null>(null)
  const [editing, setEditing] = useState<any | null>(null)
  const [assigning, setAssigning] = useState<any | null>(null)
  const [closing, setClosing] = useState<any | null>(null)
  const [statusUpdate, setStatusUpdate] = useState<{ request: any; status: string } | null>(null)
  const [showCreateEngineer, setShowCreateEngineer] = useState(false)
  const [editingEngineer, setEditingEngineer] = useState<Engineer | null>(null)

  const centerName = user?.branchName || "Service center"

  const fetchRequests = useCallback(async () => {
    try {
      const res = await fetch("/api/on-site/requests")
      if (res.ok) {
        const data = await res.json()
        setRequests(data)
        return data as any[]
      }
    } catch (e) { console.error(e) }
  }, [])
  const fetchEngineers = useCallback(async () => {
    try {
      const res = await fetch("/api/firm-admin/engineers")
      if (res.ok) setEngineers(await res.json())
    } catch (e) { console.error(e) }
  }, [])
  const fetchNotifications = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications")
      if (res.ok) setNotifications((await res.json()).notifications || [])
    } catch (e) { console.error(e) }
  }, [])

  useEffect(() => {
    if (!user || !ready) return // hold module-gated fetches until entitlements are loaded
    if (isModuleOn("on-site")) fetchRequests()
    if (isModuleOn("engineers")) fetchEngineers()
    fetchNotifications()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, refreshKey, fetchRequests, fetchEngineers, fetchNotifications, isModuleOn("on-site"), isModuleOn("engineers"), ready])

  const handleRefresh = () => {
    setIsRefreshing(true)
    setRefreshKey((k) => k + 1)
    setTimeout(() => setIsRefreshing(false), 800)
  }

  const markNotificationRead = async (id: string) => {
    try {
      await fetch(`/api/notifications/${id}/read`, { method: "PATCH" })
      setNotifications((prev) => prev.map((n) => (n._id === id ? { ...n, isRead: true } : n)))
    } catch (e) { console.error(e) }
  }

  const handleNotificationClick = async (notif: UINotification) => {
    await markNotificationRead(notif._id)
    if (!notif.ref) return
    setNotificationsOpen(false)
    if (notif.kind === "onsite") {
      const ref = notif.ref
      const matches = (r: any) => r._id === ref || `${r.ticketId}`.toUpperCase() === ref.toUpperCase()
      let req = requests.find(matches)
      if (!req) req = (await fetchRequests())?.find(matches)
      if (req) setViewing(req)
    }
  }

  const toggleEngineerStatus = async (id: string, currentStatus: string) => {
    const next = currentStatus === "active" ? "inactive" : "active"
    try {
      const res = await fetch(`/api/firm-admin/engineers/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        toast({ title: "Error", description: data.error || "Failed to update engineer status.", variant: "destructive" })
        return
      }
      toast({ title: "Engineer Updated", description: `Engineer ${next === "active" ? "reactivated" : "deactivated"} successfully.` })
      fetchEngineers()
    } catch (e) { console.error(e) }
  }

  const deleteEngineer = async (engineer: Engineer) => {
    if (!window.confirm(`Delete ${engineer.name} permanently? This cannot be undone.`)) return
    try {
      const res = await fetch(`/api/firm-admin/engineers/${engineer._id}`, { method: "DELETE" })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        toast({ title: "Error", description: data.error || "Failed to delete engineer.", variant: "destructive" })
        return
      }
      toast({ title: "Engineer Deleted", description: "Engineer account removed." })
      fetchEngineers()
    } catch (e) { console.error(e) }
  }

  const filtered = useMemo(() => {
    let list = requests
    if (statusFilter === "active") list = list.filter((r) => !TERMINAL.includes(r.status))
    else if (statusFilter !== "all") list = list.filter((r) => r.status === statusFilter)
    const q = searchTerm.toLowerCase().trim()
    if (q) {
      list = list.filter((r) =>
        r.ticketId?.toLowerCase().includes(q) ||
        r.customerDetails?.name?.toLowerCase().includes(q) ||
        r.customerDetails?.phone?.toLowerCase().includes(q) ||
        r.customerDetails?.address?.toLowerCase().includes(q) ||
        r.customerDetails?.pincode?.toLowerCase().includes(q) ||
        r.productDetails?.name?.toLowerCase().includes(q) ||
        r.productDetails?.serialNumber?.toLowerCase().includes(q) ||
        anySerialMatches(onSiteReplacementSerials(r), q) ||
        r.assignedEngineerName?.toLowerCase().includes(q) ||
        r.status?.toLowerCase().includes(q)
      )
    }
    return [...list].sort(compareOnSiteRequests)
  }, [requests, searchTerm, statusFilter])

  const stats = useMemo(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0)
    const end = new Date(); end.setHours(23, 59, 59, 999)
    let active = 0, unassigned = 0, waiting = 0, today = 0, closed = 0
    for (const r of requests) {
      if (r.status === "closed") closed++
      if (TERMINAL.includes(r.status)) continue
      active++
      if (r.status === "open") unassigned++
      if (r.status === "awaiting_part" || r.status === "doa") waiting++
      const visit = r.assignmentDetails?.expectedVisitAt ? new Date(r.assignmentDetails.expectedVisitAt) : null
      if (visit && visit >= start && visit <= end) today++
    }
    return { active, unassigned, waiting, today, closed }
  }, [requests])

  const todaysScheduleByEngineer = useMemo(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0)
    const end = new Date(); end.setHours(23, 59, 59, 999)
    const grouped = new Map<string, { engineerName: string; requests: any[] }>()
    for (const r of requests) {
      const visitAt = r.assignmentDetails?.expectedVisitAt
      if (!visitAt || TERMINAL.includes(r.status)) continue
      const when = new Date(visitAt)
      if (when < start || when > end) continue
      const key = r.assignedEngineerId || "unassigned"
      if (!grouped.has(key)) grouped.set(key, { engineerName: r.assignedEngineerName || "Unassigned", requests: [] })
      grouped.get(key)!.requests.push(r)
    }
    for (const g of grouped.values()) {
      g.requests.sort((a, b) => new Date(a.assignmentDetails.expectedVisitAt).getTime() - new Date(b.assignmentDetails.expectedVisitAt).getTime())
    }
    return Array.from(grouped.values()).sort((a, b) => a.engineerName.localeCompare(b.engineerName))
  }, [requests])

  const unreadCount = notifications.filter((n) => !n.isRead).length

  const openTickets = (status: string) => { setStatusFilter(status); setTab("tickets") }

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      <header className="bg-gray-800 shadow-sm border-b border-gray-700">
        <div className="px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap justify-between items-center gap-3 py-4">
            <div>
              <h1 className="text-2xl font-bold text-white flex items-center gap-2"><Building2 className="h-6 w-6 text-indigo-400" />{centerName}</h1>
              <p className="text-sm text-gray-300">{user?.firmName ? `${user.firmName} · ` : ""}On-site service center · Welcome, {user?.name}</p>
            </div>
            <div className="flex gap-2 sm:gap-4 items-center flex-wrap">
              <Button
                variant="outline"
                size="sm"
                onClick={handleRefresh}
                className="border-gray-600 text-gray-300 hover:text-white hover:bg-gray-700"
                disabled={isRefreshing}
              >
                <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? "animate-spin" : ""}`} />
                Refresh
              </Button>

              <Popover open={notificationsOpen} onOpenChange={setNotificationsOpen}>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="icon" className="relative text-gray-300 hover:text-white hover:bg-gray-700">
                    <Bell className="h-5 w-5" />
                    {unreadCount > 0 && <span className="absolute top-1 right-1 h-2.5 w-2.5 rounded-full bg-red-600 border border-gray-800" />}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-80 bg-gray-800 border-gray-700 p-0" align="end">
                  <div className="p-3 border-b border-gray-700 font-medium text-white flex justify-between items-center">
                    <span>Notifications</span>
                    {unreadCount > 0 && <span className="text-xs bg-red-600 px-2 py-0.5 rounded-full">{unreadCount} new</span>}
                  </div>
                  <div className="max-h-[300px] overflow-y-auto">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-center text-sm text-gray-500">No notifications</div>
                    ) : (
                      notifications.map((notif) => (
                        <div
                          key={notif._id}
                          className={`p-3 border-b border-gray-700 last:border-0 cursor-pointer hover:bg-gray-700/50 transition-colors ${!notif.isRead ? "bg-gray-700/20" : ""}`}
                          onClick={() => handleNotificationClick(notif)}
                        >
                          <p className={`text-sm ${!notif.isRead ? "text-white font-medium" : "text-gray-400"}`}>{notif.title}</p>
                          {notif.message && <p className="text-xs text-gray-400 mt-0.5">{notif.message}</p>}
                          <p className="text-xs text-gray-500 mt-1">{new Date(notif.createdAt).toLocaleDateString()}</p>
                        </div>
                      ))
                    )}
                  </div>
                </PopoverContent>
              </Popover>

              <WarrantyCheckButton />
              <Button onClick={() => setIsProfileModalOpen(true)} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Settings className="h-4 w-4 mr-2" />Settings</Button>
              <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><LogOut className="h-4 w-4 mr-2" />Logout</Button>
            </div>
          </div>
        </div>
      </header>

      <main className="px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 mb-8">
          <button type="button" className="text-left" onClick={() => openTickets("active")}>
            <Card className="bg-gray-800 border-gray-700 hover:border-gray-500 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Active tickets</CardTitle><List className="h-4 w-4 text-indigo-400" /></CardHeader>
              <CardContent><div className="text-2xl font-bold text-white">{stats.active}</div><p className="text-xs text-gray-400">{stats.unassigned} waiting for an engineer</p></CardContent>
            </Card>
          </button>
          <button type="button" className="text-left" onClick={() => openTickets("awaiting_part")}>
            <Card className="bg-gray-800 border-gray-700 hover:border-gray-500 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Parts / DOA pending</CardTitle><AlertTriangle className="h-4 w-4 text-amber-400" /></CardHeader>
              <CardContent><div className="text-2xl font-bold text-white">{stats.waiting}</div><p className="text-xs text-gray-400">Awaiting a part or a replacement</p></CardContent>
            </Card>
          </button>
          <button type="button" className="text-left" onClick={() => setTab("schedule")}>
            <Card className="bg-gray-800 border-gray-700 hover:border-gray-500 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Today&apos;s visits</CardTitle><CalendarClock className="h-4 w-4 text-blue-400" /></CardHeader>
              <CardContent><div className="text-2xl font-bold text-white">{stats.today}</div><p className="text-xs text-gray-400">Scheduled for today</p></CardContent>
            </Card>
          </button>
          <button type="button" className="text-left" onClick={() => openTickets("closed")}>
            <Card className="bg-gray-800 border-gray-700 hover:border-gray-500 transition-colors">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Closed</CardTitle><Users className="h-4 w-4 text-green-400" /></CardHeader>
              <CardContent><div className="text-2xl font-bold text-white">{stats.closed}</div><p className="text-xs text-gray-400">Completed by this center</p></CardContent>
            </Card>
          </button>
        </div>

        {!isLegacyFallback && <div className="empty:hidden"><AccessBanner role={user?.role} /></div>}

        <Tabs value={tab} onValueChange={setTab} className="space-y-6">
          <TabsList className="bg-gray-800 border-gray-700 overflow-x-auto flex-wrap h-auto">
            {has("tickets") && <TabsTrigger value="tickets" className="data-[state=active]:bg-indigo-600">Tickets</TabsTrigger>}
            {has("schedule") && <TabsTrigger value="schedule" className="data-[state=active]:bg-indigo-600">Today&apos;s Schedule</TabsTrigger>}
            {has("engineers") && <TabsTrigger value="engineers" className="data-[state=active]:bg-indigo-600">Engineers</TabsTrigger>}
            {has("stock") && <TabsTrigger value="stock" className="data-[state=active]:bg-indigo-600">Stock</TabsTrigger>}
            {has("transfers") && <TabsTrigger value="transfers" className="data-[state=active]:bg-indigo-600">Transfers</TabsTrigger>}
          </TabsList>

          <TabsContent value="tickets" className="space-y-4">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <h3 className="text-lg font-medium text-white">On-Site Tickets</h3>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative min-w-[260px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <Input
                    placeholder="Search ticket, customer, phone, serial, engineer..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10 bg-gray-800 border-gray-600 text-white"
                  />
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-full sm:w-48 bg-gray-800 border-gray-600 text-white"><SelectValue placeholder="Filter status" /></SelectTrigger>
                  <SelectContent className="bg-gray-800 border-gray-600 text-white">
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="active">Not closed</SelectItem>
                    {Object.entries(ON_SITE_STATUS_LABELS).map(([status, label]) => <SelectItem key={status} value={status}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Gated gate={gate()}><Button onClick={() => setShowCreate(true)} disabled={gate().disabled} className="bg-blue-600 hover:bg-blue-700"><Plus className="h-4 w-4 mr-2" /> New On-Site Request</Button></Gated>
              </div>
            </div>

            <div className="inline-flex rounded-md border border-gray-600 bg-gray-800 p-0.5">
              <Button type="button" size="sm" variant="ghost" onClick={() => setView("list")} className={`h-8 px-3 ${view === "list" ? "bg-gray-600 text-white" : "text-gray-400 hover:text-white hover:bg-gray-700"}`}>
                <List className="mr-1.5 h-4 w-4" /> List
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setView("engineers")} className={`h-8 px-3 ${view === "engineers" ? "bg-gray-600 text-white" : "text-gray-400 hover:text-white hover:bg-gray-700"}`}>
                <Users className="mr-1.5 h-4 w-4" /> By engineer
              </Button>
            </div>

            {view === "engineers" && <GroupedOnSiteTickets requests={filtered} onView={setViewing} groupBy="engineer" />}

            <div className={`${view === "engineers" ? "hidden" : "md:hidden"} space-y-3`}>
              {filtered.map((req) => {
                const urgency = getOnSiteUrgency(req)
                return (
                  <Card key={req._id} className={`bg-gray-800 border-gray-700 ${urgency ? "ring-1 ring-red-500/60" : ""}`}>
                    <CardContent className="p-4 space-y-3">
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <div className="text-white font-medium">{req.customerDetails.name}</div>
                          <div className="text-xs text-gray-500 font-mono">{req.ticketId}</div>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <Badge className={`${onSiteStatusColors[req.status] || "bg-gray-600"} text-white`}>{ON_SITE_STATUS_LABELS[req.status] || req.status.replace(/_/g, " ")}</Badge>
                          {urgency && <Badge className="bg-red-600 text-white flex items-center gap-1"><AlertTriangle className="h-3 w-3" />{urgency.label}</Badge>}
                        </div>
                      </div>
                      <div className="text-sm text-gray-300 space-y-1">
                        <div className="truncate">{req.customerDetails.address}{req.customerDetails.pincode ? ` - ${req.customerDetails.pincode}` : ""}</div>
                        <div>
                          {req.assignedEngineerName && req.assignedEngineerName !== "Unassigned"
                            ? <span className="text-green-400 flex items-center gap-1"><Users className="h-3 w-3" /> {req.assignedEngineerName}</span>
                            : <span className="text-yellow-500">Unassigned</span>}
                        </div>
                        {req.assignmentDetails?.expectedVisitAt && <div className="text-xs text-gray-500">Scheduled: {new Date(req.assignmentDetails.expectedVisitAt).toLocaleString()}</div>}
                      </div>
                      <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-700" onClick={() => setViewing(req)}><Eye className="h-4 w-4 mr-1" />View</Button>
                    </CardContent>
                  </Card>
                )
              })}
              {filtered.length === 0 && <Card className="bg-gray-800 border-gray-700"><CardContent className="text-center text-gray-500 py-8">No matching on-site tickets found.</CardContent></Card>}
            </div>

            <Card className={`${view === "engineers" ? "hidden" : "hidden md:block"} bg-gray-800 border-gray-700`}>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-gray-700">
                      <TableHead className="text-white">Ticket</TableHead>
                      <TableHead className="text-white">Customer</TableHead>
                      <TableHead className="text-white">Address</TableHead>
                      <TableHead className="text-white">Engineer</TableHead>
                      <TableHead className="text-white">Status</TableHead>
                      <TableHead className="text-white text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((req) => {
                      const urgency = getOnSiteUrgency(req)
                      return (
                        <TableRow key={req._id} className={`border-gray-700 ${urgency ? "bg-red-950/30" : ""}`}>
                          <TableCell className="text-gray-300 font-mono">
                            {req.ticketId}
                            {urgency && <div className="mt-1"><Badge className="bg-red-600 text-white text-[10px] flex items-center gap-1 w-fit"><AlertTriangle className="h-3 w-3" />{urgency.label}</Badge></div>}
                          </TableCell>
                          <TableCell className="text-gray-300">
                            <div>{req.customerDetails.name}</div>
                            <div className="text-xs text-gray-500">{req.customerDetails.phone}</div>
                          </TableCell>
                          <TableCell className="text-gray-300 max-w-xs">
                            <div className="truncate">{req.customerDetails.address}</div>
                            {req.customerDetails.pincode && <div className="text-xs text-gray-500">PIN: {req.customerDetails.pincode}</div>}
                            {req.productDetails?.serialNumber && <div className="text-xs text-gray-500">SN: {req.productDetails.serialNumber}</div>}
                          </TableCell>
                          <TableCell className="text-gray-300">
                            {req.assignedEngineerName && req.assignedEngineerName !== "Unassigned"
                              ? <div className="flex items-center text-green-400"><Users className="h-3 w-3 mr-1" /> {req.assignedEngineerName}</div>
                              : <span className="text-yellow-500">Unassigned</span>}
                            {req.assignmentDetails?.expectedVisitAt && <div className="text-xs text-gray-500">{new Date(req.assignmentDetails.expectedVisitAt).toLocaleString()}</div>}
                          </TableCell>
                          <TableCell><Badge className={`${onSiteStatusColors[req.status] || "bg-gray-600"} text-white`}>{ON_SITE_STATUS_LABELS[req.status] || req.status.replace(/_/g, " ")}</Badge></TableCell>
                          <TableCell className="text-right">
                            <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-700" onClick={() => setViewing(req)}><Eye className="h-4 w-4 mr-1" />View</Button>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                    {filtered.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-gray-500 py-8">No matching on-site tickets found.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="schedule" className="space-y-4">
            <div>
              <h3 className="text-lg font-medium text-white flex items-center gap-2"><CalendarClock className="h-5 w-5 text-blue-400" /> Today&apos;s Visits By Engineer</h3>
              <p className="text-sm text-gray-400">Every scheduled visit for today, grouped by who is going where.</p>
            </div>
            {todaysScheduleByEngineer.length === 0 ? (
              <Card className="bg-gray-800 border-gray-700"><CardContent className="text-center text-gray-500 py-8">No visits scheduled for today.</CardContent></Card>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {todaysScheduleByEngineer.map((group) => (
                  <Card key={group.engineerName} className="bg-gray-800 border-gray-700">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-white text-base flex items-center gap-2">
                        <Users className="h-4 w-4 text-green-400" /> {group.engineerName}
                        <Badge className="bg-gray-700 text-gray-200 ml-auto">{group.requests.length} visit{group.requests.length === 1 ? "" : "s"}</Badge>
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {group.requests.map((req: any) => {
                        const urgency = getOnSiteUrgency(req)
                        return (
                          <button
                            key={req._id}
                            onClick={() => setViewing(req)}
                            className={`w-full text-left rounded-md border px-3 py-2 text-sm hover:bg-gray-700/60 transition-colors ${urgency ? "border-red-500/50 bg-red-950/20" : "border-gray-700 bg-gray-900/40"}`}
                          >
                            <div className="flex justify-between items-center gap-2">
                              <span className="text-white font-medium">{new Date(req.assignmentDetails.expectedVisitAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                              <Badge className={`${onSiteStatusColors[req.status] || "bg-gray-600"} text-white text-[10px]`}>{ON_SITE_STATUS_LABELS[req.status] || req.status}</Badge>
                            </div>
                            <div className="text-gray-300">{req.customerDetails.name} — {req.ticketId}</div>
                            <div className="text-xs text-gray-500 truncate">{req.customerDetails.address}</div>
                          </button>
                        )
                      })}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="engineers" className="space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium text-white">Engineers at {centerName}</h3>
                <p className="text-sm text-gray-400">Field engineers who work this center&apos;s tickets and carry its parts.</p>
              </div>
              <Gated gate={gate()}><Button onClick={() => setShowCreateEngineer(true)} disabled={gate().disabled} className="bg-green-600 hover:bg-green-700"><Plus className="h-4 w-4 mr-2" /> Enroll Engineer</Button></Gated>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {engineers.map((eng) => (
                <Card key={eng._id} className="bg-gray-800 border-gray-700">
                  <CardHeader className="pb-2">
                    <div className="flex justify-between gap-3">
                      <div>
                        <CardTitle className="text-md text-white">{eng.name}</CardTitle>
                        {eng.email && <CardDescription className="text-gray-500">{eng.email}</CardDescription>}
                      </div>
                      <Badge className={eng.status === "active" ? "bg-green-600 text-white" : "bg-gray-600 text-gray-200"}>{eng.status}</Badge>
                    </div>
                    <CardDescription className="text-gray-400">{eng.phone}</CardDescription>
                    <div className="pt-1 text-xs text-gray-400">{eng.activeJobCount || 0} active job{eng.activeJobCount === 1 ? "" : "s"}</div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="text-sm text-gray-300 flex items-start min-h-[40px]">
                      <MapPin className="h-4 w-4 mr-2 mt-0.5 shrink-0 text-blue-400" /> {eng.address || "No base address saved"}
                    </div>
                    {(eng.area || eng.pincode) && <div className="text-xs text-gray-500">{[eng.area, eng.pincode].filter(Boolean).join(" - ")}</div>}
                    <div className="grid grid-cols-3 gap-2">
                      <Button variant="outline" size="sm" className="border-gray-600 bg-gray-900/40 text-gray-200 hover:bg-gray-700" onClick={() => setEditingEngineer(eng)}>
                        <Edit className="h-4 w-4 mr-1" /> Edit
                      </Button>
                      <Button variant="outline" size="sm" className={eng.status === "active" ? "border-amber-600 text-amber-300 hover:bg-amber-900/30" : "border-green-600 text-green-300 hover:bg-green-900/30"} onClick={() => toggleEngineerStatus(eng._id, eng.status)}>
                        {eng.status === "active" ? "Deactivate" : "Reactivate"}
                      </Button>
                      <Button variant="outline" size="sm" className="border-red-700 text-red-300 hover:bg-red-900/30" onClick={() => deleteEngineer(eng)}>
                        <Trash2 className="h-4 w-4 mr-1" /> Delete
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
              {engineers.length === 0 && (
                <Card className="bg-gray-800 border-gray-700 md:col-span-2 lg:col-span-3">
                  <CardContent className="py-8 text-center text-gray-400">No engineers at this center yet. Enroll one to start assigning tickets.</CardContent>
                </Card>
              )}
            </div>
          </TabsContent>

          <TabsContent value="stock" className="space-y-4">
            <BranchStockPanel key={refreshKey} />
          </TabsContent>

          <TabsContent value="transfers" className="space-y-4">
            <TransfersPanel key={refreshKey} viewer="branch" onChanged={() => setRefreshKey((k) => k + 1)} />
          </TabsContent>
        </Tabs>
      </main>

      {showCreate && <CreateOnSiteRequestModal onClose={() => setShowCreate(false)} onSubmit={() => { setShowCreate(false); fetchRequests() }} />}
      {assigning && <AssignEngineerModal request={assigning} onClose={() => setAssigning(null)} onSubmit={() => { setAssigning(null); fetchRequests(); fetchEngineers() }} />}
      {viewing && (
        <OnSiteDetailsModal
          request={requests.find((r: any) => r._id === viewing._id) || viewing}
          onChanged={fetchRequests}
          onClose={() => setViewing(null)}
          onEdit={(req) => { setViewing(null); setEditing(req) }}
          onAssign={(req) => { setViewing(null); setAssigning(req) }}
          onClosure={(req) => { setViewing(null); setClosing(req) }}
          onStatusChange={(req, status) => { setViewing(null); setStatusUpdate({ request: req, status }) }}
        />
      )}
      {editing && <EditOnSiteRequestModal request={editing} onClose={() => setEditing(null)} onSubmit={() => { setEditing(null); fetchRequests() }} />}
      {closing && <CloseOnSiteRequestModal request={closing} onClose={() => setClosing(null)} onSubmit={() => { setClosing(null); fetchRequests() }} />}
      {statusUpdate && <EngineerStatusModal request={statusUpdate.request} newStatus={statusUpdate.status} onClose={() => setStatusUpdate(null)} onSubmit={() => { setStatusUpdate(null); fetchRequests() }} />}
      {showCreateEngineer && <CreateEngineerModal onClose={() => setShowCreateEngineer(false)} onSubmit={() => { setShowCreateEngineer(false); fetchEngineers() }} />}
      {editingEngineer && <EditEngineerModal engineer={editingEngineer} onClose={() => setEditingEngineer(null)} onSubmit={() => { setEditingEngineer(null); fetchEngineers() }} />}

      {isProfileModalOpen && (
        <ProfileSettingsModal
          user={user}
          onClose={() => setIsProfileModalOpen(false)}
          onSuccess={() => { setIsProfileModalOpen(false); window.location.reload() }}
        />
      )}
    </div>
  )
}
