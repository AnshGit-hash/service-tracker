"use client"

import { useState, useEffect, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { WarrantyCheckButton } from "@/components/brand-warranty/warranty-check-button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Users, Settings, Package, Building2, Edit, Search, Eye, FileText, Printer, Download, X, RefreshCw, Trash2, ShieldAlert, MessageSquare, Phone, Mail, Bell, BellRing, AlertTriangle, Truck, MapPin, ArrowUpRight, CalendarClock }
  from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { MyPlanPage } from "@/components/my-plan"
import { ConnectMobile } from "@/components/owner/connect-mobile"
import { OwnerLicenseNotices } from "@/components/owner/license-notices"
import { isSingleFirm } from "@/lib/edition"
import { ExportDialogButton } from "@/components/data-export/export-dialog-button"
import {
  AccessBanner, Gated, LimitBanners, formatYmd, useDashboardTab, useEntitlements, useUsage, useWriteGate, visibleSubTabs,
} from "@/components/entitlements"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { CreateEmployeeModal } from "@/components/modals/create-employee-modal"
import { CreateProductModal } from "@/components/modals/create-product-modal"
import { CreateCompanyModal } from "@/components/modals/create-company-modal"
import { CreateServiceRequestModal } from "@/components/modals/create-service-request-modal"
import { EditEmployeeModal } from "@/components/modals/edit-employee-modal"
import { ProfileSettingsModal } from "@/components/modals/profile-settings-modal"
import { EditProductModal } from "@/components/modals/edit-product-modal"
import { EditCompanyModal } from "@/components/modals/edit-company-modal"
import { EditLatestServiceRequestModal } from "@/components/modals/edit-latest-service-request-modal"
import { ServiceDetailsModal } from "@/components/modals/service-details-modal"
import { DailyReportModal } from "@/components/modals/daily-report-modal"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { exportServiceRequestsToXlsx } from "@/lib/export-service-requests"
import { StockView } from "@/components/stock-view";
import { TransportChallanView } from "@/components/transport-challan-view";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { CreateContactModal } from "@/components/modals/create-contact-modal"
import { EditContactModal } from "@/components/modals/edit-contact-modal"
import { TallyBillingView } from "@/components/tally-billing-view"
import { BrandWarrantyView } from "@/components/brand-warranty/brand-warranty-view"
import { CollectionsReportView } from "@/components/collections-report-view"
import { ServiceRequest, ServiceStatus, FirmDetails } from "@/lib/types"
import { Notification } from "@/lib/models/notification.model"

import { CreateEngineerModal } from "@/components/modals/create-engineer-modal"
import { EditEngineerModal } from "@/components/modals/edit-engineer-modal"
import { CreateOnSiteRequestModal } from "@/components/modals/create-on-site-request-modal"
import { AssignEngineerModal } from "@/components/modals/assign-engineer-modal"
import { OnSiteDetailsModal, onSiteStatusColors } from "@/components/modals/on-site-details-modal"
import { EngineerStatusModal } from "@/components/modals/engineer-status-modal"
import { CloseOnSiteRequestModal } from "@/components/modals/close-on-site-request-modal"
import { EditOnSiteRequestModal } from "@/components/modals/edit-on-site-request-modal"
import { getOnSiteUrgency, compareOnSiteRequests } from "@/lib/utils/on-site"
import { anySerialMatches, onSiteReplacementSerials, rmaReplacementSerials } from "@/lib/utils/replacement-serials"
import { AssignBranchModal } from "@/components/modals/assign-branch-modal"
import { GroupedOnSiteTickets } from "@/components/on-site/grouped-tickets"
import { ServiceCentersPanel } from "@/components/on-site/service-centers-panel"
import { TransfersPanel } from "@/components/on-site/transfers-panel"
import { TicketViewControls, centerOptionsFromRequests, matchesCenterFilter, ALL_CENTERS, FIRM_ONLY, type TicketView } from "@/components/on-site/ticket-view-controls"
import { useBranchOptions } from "@/components/on-site/use-branch-options"
import { CreateInstallationModal } from "@/components/modals/create-installation-modal"
import { AssignInstallationEngineersModal } from "@/components/modals/assign-installation-engineers-modal"
import { InstallationBillUploadModal } from "@/components/modals/installation-bill-upload-modal"
import { InstallationPaymentModal } from "@/components/modals/installation-payment-modal"
import { InstallationDetailsModal, installationStatusColors, installationStatusLabels } from "@/components/modals/installation-details-modal"
import { DeletedRequestDetailsModal } from "@/components/modals/deleted-request-details-modal"
import { TERMINAL_STATUSES } from "@/lib/utils/service-status-rules"

// Interfaces
interface Employee { id: string; name: string; email: string; phone: string; role: string; status: "active" | "inactive"; createdAt: string; permissions?: string[]; }
interface Engineer { _id: string; name: string; email: string; phone: string; role: 'engineer'; status: "active" | "inactive"; address: string; area?: string; pincode?: string; permissions?: string[]; branchId?: string | null; branchName?: string | null; activeJobCount?: number; }
interface Product { id: string; name: string; modelNo: string; companyId: string; companyName: string; category: string; warranty: number; serviceCharge: number; }
interface Company { id: string; name: string; address: string; contact: string; email: string; website?: string; }
interface Contact { _id: string; name: string; phone: string; email: string; address: string; type: 'customer' | 'dealer'; }
interface Transaction { _id: string; systemTransactionId: string; amount: number; currency: string; paymentMode: string; createdAt: string; receiptUrl?: string; durationMonths: number; }
interface DeletionLog { id: string; rmaCode: string; requesterName: string; deletedAt: string; deletedBy: string; }
type OnSiteStatusKey = "open" | "assigned" | "engineer_en_route" | "work_in_progress" | "on_hold" | "awaiting_part" | "doa" | "closed" | "cancelled";

interface UINotification {
  _id: string;
  title: string;
  message: string;
  kind: string;
  ref: string | null;
  isRead: boolean;
  createdAt: string;
}

const statusLabels: Record<ServiceStatus, string> = {
  in_for_service: "In for Service",
  gone_for_service: "Gone for Service",
  in_house_repair: "In House Repair",
  back_from_service: "Back from Service",
  same_day_replacement: "Same Day Replacement",
  rejected_for_service: "Rejected for Service",
  closed: "Closed",
};

const statusColors: Record<ServiceStatus, string> = {
  in_for_service: "bg-blue-600",
  gone_for_service: "bg-yellow-600",
  in_house_repair: "bg-purple-600",
  back_from_service: "bg-emerald-600",
  same_day_replacement: "bg-green-600",
  rejected_for_service: "bg-red-600",
  closed: "bg-gray-500",
};

const terminalStatuses = TERMINAL_STATUSES;

const onSiteStatusLabels: Record<OnSiteStatusKey, string> = {
  open: "Open",
  assigned: "Assigned",
  engineer_en_route: "Engineer En Route",
  work_in_progress: "Work In Progress",
  on_hold: "On Hold",
  awaiting_part: "Awaiting Part",
  doa: "DOA",
  closed: "Closed",
  cancelled: "Cancelled",
};

function PrintSelectionModal({ service, onClose }: { service: ServiceRequest; onClose: () => void; }) {
  return (
    <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-[60]" onClick={onClose}>
      <Card className="w-full max-w-sm bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle className="text-white">Select a Document</CardTitle>
            <Button variant="ghost" size="icon" className="text-white hover:bg-gray-700 h-6 w-6" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>
          <CardDescription className="text-gray-400">Which document would you like to view for RMA: {service.rmaCode}?</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {service.rmaSlipUrl && (
            <Button asChild className="bg-blue-600 hover:bg-blue-700 text-white w-full">
              <a href={service.rmaSlipUrl} target="_blank" rel="noopener noreferrer">View RMA Slip</a>
            </Button>
          )}
          {service.finalChallanUrl && (
            <Button asChild className="bg-green-600 hover:bg-green-700 text-white w-full">
              <a href={service.finalChallanUrl} target="_blank" rel="noopener noreferrer">View Delivery Challan</a>
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function FirmAdminDashboard() {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const { entitlements, ready, isLegacyFallback, isModuleOn: moduleOn } = useEntitlements();
  const { usage } = useUsage();
  const gate = useWriteGate(usage);
  // Tabs this firm admin may see. Off modules are hidden, not greyed. `?tab=<off module>` -> /not-included.
  const { tab: activeTab, setTab: setActiveTab, tabs: visibleTabList, has } = useDashboardTab("requests", entitlements.edition === "saas" ? ["plan"] : []);
  const onSiteSubTabs = useMemo(() => visibleSubTabs("firmAdmin", "on-site", undefined, entitlements), [entitlements]);
  const subHas = (v: string) => onSiteSubTabs.includes(v);

  // --- REFRESH STATE ---
  const [refreshKey, setRefreshKey] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [firmDetails, setFirmDetails] = useState<FirmDetails | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [engineers, setEngineers] = useState<Engineer[]>([]);
  const [onSiteRequests, setOnSiteRequests] = useState<any[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);
  const [deletionLogs, setDeletionLogs] = useState<DeletionLog[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [notifications, setNotifications] = useState<UINotification[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [showDailyReport, setShowDailyReport] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  const [requestSearchTerm, setRequestSearchTerm] = useState("");
  const [onSiteSearchTerm, setOnSiteSearchTerm] = useState("");
  const [productSearchTerm, setProductSearchTerm] = useState("");
  const [companySearchTerm, setCompanySearchTerm] = useState("");
  const [contactSearchTerm, setContactSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [requestDateFrom, setRequestDateFrom] = useState("");
  const [requestDateTo, setRequestDateTo] = useState("");
  const [onSiteStatusFilter, setOnSiteStatusFilter] = useState<string>("all");
  const [onSiteView, setOnSiteView] = useState<TicketView>("list");
  const [onSiteCenterFilter, setOnSiteCenterFilter] = useState<string>(ALL_CENTERS);
  const [engineerTeamFilter, setEngineerTeamFilter] = useState<string>(ALL_CENTERS);
  const [assigningBranchRequest, setAssigningBranchRequest] = useState<any | null>(null);

  const [showCreateEmployee, setShowCreateEmployee] = useState(false);
  const [showCreateEngineer, setShowCreateEngineer] = useState(false);
  const [showCreateProduct, setShowCreateProduct] = useState(false);
  const [showCreateCompany, setShowCreateCompany] = useState(false);
  const [showCreateContact, setShowCreateContact] = useState(false);
  const [showCreateRequest, setShowCreateRequest] = useState(false);
  const [showCreateOnSiteRequest, setShowCreateOnSiteRequest] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editingEngineer, setEditingEngineer] = useState<Engineer | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [editingService, setEditingService] = useState<ServiceRequest | null>(null);
  const [viewingService, setViewingService] = useState<ServiceRequest | null>(null);
  const [requestToDelete, setRequestToDelete] = useState<ServiceRequest | null>(null);
  const [printSelectionRequest, setPrintSelectionRequest] = useState<ServiceRequest | null>(null);
  const [assigningRequest, setAssigningRequest] = useState<any | null>(null);
  const [viewingOnSiteRequest, setViewingOnSiteRequest] = useState<any | null>(null);
  const [editingOnSiteRequest, setEditingOnSiteRequest] = useState<any | null>(null);
  const [closingOnSiteRequest, setClosingOnSiteRequest] = useState<any | null>(null);
  const [onSiteStatusUpdate, setOnSiteStatusUpdate] = useState<{ request: any; status: string } | null>(null);

  // --- INSTALLATION STATE ---
  const [installations, setInstallations] = useState<any[]>([]);
  const [installationSearchTerm, setInstallationSearchTerm] = useState("");
  const [showCreateInstallation, setShowCreateInstallation] = useState(false);
  const [viewingInstallation, setViewingInstallation] = useState<any | null>(null);
  const [assigningInstallation, setAssigningInstallation] = useState<any | null>(null);
  const [billUploadInstallation, setBillUploadInstallation] = useState<any | null>(null);
  const [paymentInstallation, setPaymentInstallation] = useState<any | null>(null);
  const [viewingDeletedLogId, setViewingDeletedLogId] = useState<string | null>(null);

  const handleRefresh = () => {
    setIsRefreshing(true);
    setRefreshKey(prev => prev + 1);
    setTimeout(() => setIsRefreshing(false), 800);
  };

  useEffect(() => {
    // Hold every module-gated fetch until the entitlements are loaded (BUG-006: no 403s before they arrive).
    if (user?.firmId && ready) {
      // Skip calls into switched-off modules (they would answer 403 FEATURE_DISABLED).
      if (moduleOn("employees")) fetchEmployees();
      if (moduleOn("engineers")) fetchEngineers();
      if (moduleOn("on-site")) fetchOnSiteRequests();
      if (moduleOn("installation")) fetchInstallations();
      if (moduleOn("products")) fetchProducts();
      if (moduleOn("companies")) fetchCompanies();
      if (moduleOn("contacts")) fetchContacts();
      if (moduleOn("service-requests")) fetchServiceRequests();
      fetchFirmDetails();
      if (moduleOn("deleted-logs")) fetchDeletionLogs();
      // Subscription payments exist only in SaaS; the route is a 404 in a single-firm build.
      if (entitlements.edition === "saas") fetchTransactions();
      fetchNotifications();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, refreshKey, entitlements.version, ready]);

  // ... (Filtering Logic)
  const filteredRequests = useMemo(() => {
    let filtered = serviceRequests;
    if (requestSearchTerm) {
      const lowercasedFilter = requestSearchTerm.toLowerCase().trim();
      filtered = filtered.filter(request => {
        const matchesRma = request.rmaCode?.toLowerCase().includes(lowercasedFilter);
        const matchesPhone = request.requesterInfo?.phone?.toLowerCase().includes(lowercasedFilter);
        const matchesName = request.requesterInfo?.name?.toLowerCase().includes(lowercasedFilter);
        const matchesModel = request.servicedProducts?.some(p => (p.modelNo || p.model)?.toLowerCase().includes(lowercasedFilter));
        const matchesProductName = request.servicedProducts?.some(p => p.productName?.toLowerCase().includes(lowercasedFilter));
        const matchesSerial = request.servicedProducts?.some(p => p.items?.some(item => item.serialNumber?.toLowerCase().includes(lowercasedFilter)));
        const matchesReplacementSerial = anySerialMatches(rmaReplacementSerials(request), lowercasedFilter);
        return matchesRma || matchesPhone || matchesModel || matchesSerial || matchesReplacementSerial || matchesName || matchesProductName;
      });
    }
    if (statusFilter !== "all") {
      // Include RMAs that have at least one item with the selected status
      filtered = filtered.filter((request) =>
        request.servicedProducts?.some((p) =>
          p.items?.some((item) => item.status === statusFilter)
        )
      );
    }
    if (requestDateFrom || requestDateTo) {
      filtered = filtered.filter((request) => {
        const created = new Date(request.createdAt);
        if (Number.isNaN(created.getTime())) return false;
        if (requestDateFrom) {
          const start = new Date(`${requestDateFrom}T00:00:00`);
          if (created < start) return false;
        }
        if (requestDateTo) {
          const end = new Date(`${requestDateTo}T23:59:59.999`);
          if (created > end) return false;
        }
        return true;
      });
    }
    return filtered;
  }, [serviceRequests, requestSearchTerm, statusFilter, requestDateFrom, requestDateTo]);

  const filteredProducts = useMemo(() => {
    if (!productSearchTerm) return products;
    const lowercasedFilter = productSearchTerm.toLowerCase().trim();
    return products.filter(p => p.name.toLowerCase().includes(lowercasedFilter) || p.modelNo.toLowerCase().includes(lowercasedFilter));
  }, [products, productSearchTerm]);

  const filteredCompanies = useMemo(() => {
    if (!companySearchTerm) return companies;
    const lowercasedFilter = companySearchTerm.toLowerCase().trim();
    return companies.filter(c => c.name.toLowerCase().includes(lowercasedFilter));
  }, [companies, companySearchTerm]);

  const filteredContacts = useMemo(() => {
    if (!contactSearchTerm) return contacts;
    const lowercasedFilter = contactSearchTerm.toLowerCase().trim();
    return contacts.filter(c =>
      (c.name || "").toLowerCase().includes(lowercasedFilter) ||
      (c.phone || "").toLowerCase().includes(lowercasedFilter) ||
      (c.email || "").toLowerCase().includes(lowercasedFilter)
    );
  }, [contacts, contactSearchTerm]);

  const filteredOnSiteRequests = useMemo(() => {
    let filtered = onSiteRequests;
    if (onSiteCenterFilter !== ALL_CENTERS) {
      filtered = filtered.filter((req) => matchesCenterFilter(req, onSiteCenterFilter));
    }
    if (onSiteStatusFilter !== "all") {
      filtered = filtered.filter((req) => req.status === onSiteStatusFilter);
    }
    if (onSiteSearchTerm.trim()) {
      const lowercasedFilter = onSiteSearchTerm.toLowerCase().trim();
      filtered = filtered.filter((req) =>
        req.ticketId?.toLowerCase().includes(lowercasedFilter) ||
        req.customerDetails?.name?.toLowerCase().includes(lowercasedFilter) ||
        req.customerDetails?.phone?.toLowerCase().includes(lowercasedFilter) ||
        req.customerDetails?.alternatePhone?.toLowerCase().includes(lowercasedFilter) ||
        req.customerDetails?.address?.toLowerCase().includes(lowercasedFilter) ||
        req.customerDetails?.pincode?.toLowerCase().includes(lowercasedFilter) ||
        req.productDetails?.name?.toLowerCase().includes(lowercasedFilter) ||
        req.productDetails?.model?.toLowerCase().includes(lowercasedFilter) ||
        req.productDetails?.serialNumber?.toLowerCase().includes(lowercasedFilter) ||
        anySerialMatches(onSiteReplacementSerials(req), lowercasedFilter) ||
        req.assignedEngineerName?.toLowerCase().includes(lowercasedFilter) ||
        req.assignedEngineerArea?.toLowerCase().includes(lowercasedFilter) ||
        req.assignedEngineerPincode?.toLowerCase().includes(lowercasedFilter) ||
        req.branchName?.toLowerCase().includes(lowercasedFilter) ||
        req.status?.toLowerCase().includes(lowercasedFilter)
      );
    }
    // Overdue/unassigned-too-long tickets lead the list, then soonest-scheduled —
    // a dispatcher scanning the table should see what needs attention first.
    return [...filtered].sort(compareOnSiteRequests);
  }, [onSiteRequests, onSiteSearchTerm, onSiteStatusFilter, onSiteCenterFilter]);

  const onSiteCenterOptions = useMemo(() => centerOptionsFromRequests(onSiteRequests), [onSiteRequests]);
  const { branches: centerChoices } = useBranchOptions(true);
  const engineerTeamOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of engineers) if (e.branchId && !seen.has(String(e.branchId))) seen.set(String(e.branchId), e.branchName || "Service center");
    return Array.from(seen, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [engineers]);
  const visibleEngineers = useMemo(
    () => engineers.filter((e) => engineerTeamFilter === ALL_CENTERS || (engineerTeamFilter === FIRM_ONLY ? !e.branchId : String(e.branchId ?? "") === engineerTeamFilter)),
    [engineers, engineerTeamFilter]
  );

  const todaysScheduleByEngineer = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const todays = onSiteRequests.filter((req) => {
      const visitAt = req.assignmentDetails?.expectedVisitAt;
      if (!visitAt) return false;
      const visitDate = new Date(visitAt);
      return visitDate >= startOfDay && visitDate <= endOfDay && req.status !== "closed" && req.status !== "cancelled";
    });

    const grouped = new Map<string, { engineerName: string; requests: any[] }>();
    for (const req of todays) {
      const key = req.assignedEngineerId || "unassigned";
      const engineerName = req.assignedEngineerName || "Unassigned";
      if (!grouped.has(key)) grouped.set(key, { engineerName, requests: [] });
      grouped.get(key)!.requests.push(req);
    }
    for (const group of grouped.values()) {
      group.requests.sort((a, b) => new Date(a.assignmentDetails.expectedVisitAt).getTime() - new Date(b.assignmentDetails.expectedVisitAt).getTime());
    }
    return Array.from(grouped.values()).sort((a, b) => a.engineerName.localeCompare(b.engineerName));
  }, [onSiteRequests]);

  const filteredInstallations = useMemo(() => {
    if (!installationSearchTerm.trim()) return installations;
    const q = installationSearchTerm.toLowerCase().trim();
    return installations.filter((inst) =>
      inst.installationCode?.toLowerCase().includes(q) ||
      inst.customerDetails?.name?.toLowerCase().includes(q) ||
      inst.customerDetails?.phone?.toLowerCase().includes(q) ||
      inst.customerDetails?.address?.toLowerCase().includes(q) ||
      inst.assignedEngineers?.some((e: any) => e.engineerName?.toLowerCase().includes(q)) ||
      inst.status?.toLowerCase().includes(q)
    );
  }, [installations, installationSearchTerm]);

  const fetchEmployees = async () => { try { const res = await fetch(`/api/firm-admin/employees`); if (res.ok) setEmployees(await res.json()) } catch (e) { console.error(e) } };
  const fetchEngineers = async () => { try { const res = await fetch(`/api/firm-admin/engineers`); if (res.ok) setEngineers(await res.json()) } catch (e) { console.error(e) } };
  const fetchOnSiteRequests = async () => { try { const res = await fetch(`/api/on-site/requests`); if (res.ok) { const data = await res.json(); setOnSiteRequests(data); return data; } } catch (e) { console.error(e) } };
  const fetchInstallations = async () => { try { const res = await fetch(`/api/installation/requests`); if (res.ok) setInstallations(await res.json()) } catch (e) { console.error(e) } };
  const fetchProducts = async () => { try { const res = await fetch(`/api/firm-admin/products`); if (res.ok) setProducts(await res.json()) } catch (e) { console.error(e) } };
  const fetchCompanies = async () => { try { const res = await fetch(`/api/firm-admin/companies`); if (res.ok) setCompanies(await res.json()) } catch (e) { console.error(e) } };
  const fetchContacts = async () => { try { const res = await fetch(`/api/firm-admin/contacts`); if (res.ok) setContacts(await res.json()) } catch (e) { console.error(e) } };
  const fetchServiceRequests = async () => { try { const res = await fetch(`/api/employee/service-requests`); if (res.ok) { const data: ServiceRequest[] = await res.json(); const sorted = data.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()); setServiceRequests(sorted); return sorted; } } catch (e) { console.error(e) } };
  const fetchFirmDetails = async () => { if (!user?.firmId) return; try { const res = await fetch(`/api/firms/${user.firmId}`); if (res.ok) setFirmDetails(await res.json()); } catch (e) { console.error(e) } };
  const fetchDeletionLogs = async () => { try { const res = await fetch('/api/firm-admin/deleted-logs'); if (res.ok) setDeletionLogs(await res.json()); } catch (e) { console.error(e) } };
  const fetchTransactions = async () => { try { const res = await fetch("/api/firm-admin/transactions"); if (res.ok) setTransactions(await res.json()); } catch (e) { console.error(e) } };
  // Unified inbox (same one the mobile app's Alerts tab reads) — carries
  // `kind`/`ref` so a click can jump to the record, unlike the old
  // /api/firm-admin/notifications feed which flattened those away.
  const fetchNotifications = async () => { try { const res = await fetch("/api/notifications"); if (res.ok) { const data = await res.json(); setNotifications(data.notifications || []); } } catch (e) { console.error(e) } };

  const markNotificationRead = async (id: string) => {
    try {
      await fetch(`/api/notifications/${id}/read`, { method: "PATCH" });
      setNotifications(prev => prev.map(n => n._id === id ? { ...n, isRead: true } : n));
    } catch (e) {
      console.error(e);
    }
  }

  // Mirrors openFirmAlert in the mobile app (firm_alerts.dart): rma -> the
  // RMA's details modal, onsite -> the ticket's details modal. Other kinds
  // (challan, inquiry, directStockBill, system) just mark read, same as mobile.
  const handleNotificationClick = async (notif: UINotification) => {
    await markNotificationRead(notif._id);
    const ref = notif.ref;
    if (!ref) return;
    setNotificationsOpen(false);

    if (notif.kind === "rma") {
      let req = serviceRequests.find(r => r.id === ref);
      if (!req) { const fresh = await fetchServiceRequests(); req = fresh?.find(r => r.id === ref); }
      if (req) setViewingService(req);
    } else if (notif.kind === "onsite") {
      // `ref` is the request id, or (for notifications from before per-user
      // delivery) a ticket number.
      const matches = (r: any) => r._id === ref || `${r.ticketId}`.toUpperCase() === ref.toUpperCase();
      let req = onSiteRequests.find(matches);
      if (!req) { const fresh = await fetchOnSiteRequests(); req = fresh?.find(matches); }
      if (req) setViewingOnSiteRequest(req);
    }
  }

  // Toggle Engineer Status
  const toggleEngineerStatus = async (id: string, currentStatus: string) => {
      const newStatus = currentStatus === 'active' ? 'inactive' : 'active';
      try {
          const res = await fetch(`/api/firm-admin/engineers/${id}/status`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: newStatus })
          });
          if (!res.ok) {
              const data = await res.json();
              toast({ title: "Error", description: data.error || "Failed to update engineer status.", variant: "destructive" });
              return;
          }
          toast({ title: "Engineer Updated", description: `Engineer ${newStatus === 'active' ? 'reactivated' : 'deactivated'} successfully.` });
          fetchEngineers();
      } catch (e) { console.error(e); }
  }

  const deleteEngineer = async (engineer: Engineer) => {
      const confirmed = window.confirm(`Delete ${engineer.name} permanently? This cannot be undone.`);
      if (!confirmed) return;

      try {
          const res = await fetch(`/api/firm-admin/engineers/${engineer._id}`, { method: "DELETE" });
          if (!res.ok) {
              const data = await res.json();
              toast({ title: "Error", description: data.error || "Failed to delete engineer.", variant: "destructive" });
              return;
          }
          toast({ title: "Engineer Deleted", description: "Engineer removed from your firm roster." });
          fetchEngineers();
      } catch (e) {
          console.error(e);
          toast({ title: "Error", description: "Network error deleting engineer.", variant: "destructive" });
      }
  }

  

  const handleExportXlsx = () => {
    const exportedCount = exportServiceRequestsToXlsx({
      requests: filteredRequests,
      statusFilter,
      dateFrom: requestDateFrom,
      dateTo: requestDateTo,
      title: "Smart Care — Service Requests",
    });
    if (exportedCount === 0) {
      toast({
        title: "Nothing to export",
        description: "No items match the current filters.",
        variant: "destructive",
      });
      return;
    }
    toast({
      title: "Export ready",
      description: `Exported ${exportedCount} item${exportedCount === 1 ? "" : "s"}${statusFilter !== "all" ? ` with status “${statusLabels[statusFilter as ServiceStatus]}”` : ""}${requestDateFrom || requestDateTo ? ` for the selected dates` : ""}.`,
    });
  };

  const handlePrintClick = (request: ServiceRequest) => {
    const hasSlip = !!request.rmaSlipUrl;
    const hasChallan = !!request.finalChallanUrl;
    if (hasSlip && hasChallan) setPrintSelectionRequest(request);
    else if (hasSlip) window.open(request.rmaSlipUrl!, '_blank');
    else if (hasChallan) window.open(request.finalChallanUrl!, '_blank');
  };

  const handleDeleteRequest = async () => {
    if (!requestToDelete) return;
    try {
      const response = await fetch(`/api/firm-admin/service-requests/${requestToDelete.id}`, { method: 'DELETE' });
      if (!response.ok) { const errorData = await response.json(); throw new Error(errorData.error || "Failed to delete the request."); }
      toast({ title: "Success", description: `Service request with RMA code ${requestToDelete.rmaCode} has been deleted.` });
      setRequestToDelete(null); fetchServiceRequests(); fetchDeletionLogs();
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  }

  // Limits come from the firm's entitlements and usage from GET /api/me/usage (no hard-coded caps).
  const employeeLimit = entitlements.limits.employees;
  const requestLimit = entitlements.limits.monthlyServiceRequests;
  const employeesUsed = usage.find((u) => u.resource === "employees")?.used ?? employees.length;
  // Current-period usage only: firms.monthlyRequestCount is a mirror that is not reset each month.
  const requestsUsedKnown = usage.find((u) => u.resource === "monthlyServiceRequests")?.used ?? entitlements.monthlyRequestsUsed ?? undefined;
  const requestsUsed = requestsUsedKnown ?? 0;
  const fmtLimit = (n: number | null) => (n === null ? "Unlimited" : String(n));
  const tallyCollections = (firmDetails as (typeof firmDetails & { accessibleTallyCollections?: string[] }) | null)?.accessibleTallyCollections;
  const unreadCount = notifications.filter(n => !n.isRead).length;

  return (
    <div className="min-h-screen bg-gray-900">

      {/* --- GRACE PERIOD BANNER (older server without entitlements: unchanged) --- */}
      {isLegacyFallback && user?.isGracePeriod && (
        <div className="bg-red-600/20 border-b border-red-600/50 p-3 text-center">
          <div className="flex items-center justify-center gap-2 text-red-200 text-sm font-medium">
            <AlertTriangle className="h-4 w-4 text-red-500" />
            <span>
              Payment Overdue: Your subscription expired on {new Date(firmDetails?.subscriptionExpiryDate || Date.now()).toLocaleDateString()}.
              Your account will be locked on {user.gracePeriodEndDate ? new Date(user.gracePeriodEndDate).toLocaleDateString() : 'soon'}. Please renew immediately.
            </span>
          </div>
        </div>
      )}

      {/* --- ACCESS / LIMIT BANNERS (grace, read-only, 80% and 100% of a limit) --- */}
      {!isLegacyFallback && (
        <div className="space-y-2 px-4 sm:px-6 lg:px-8 pt-4 empty:hidden">
          <AccessBanner role={user?.role} />
          <LimitBanners usage={usage} role={user?.role} />
        </div>
      )}

      {/* Single-firm firm admin: license notices (wrong web address, newer key, server clock). The owner dashboard shows its own. */}
      {isSingleFirm() && user?.role !== "owner" && <OwnerLicenseNotices />}

      <header className="bg-gray-800 shadow-sm border-b border-gray-700">
        <div className=" px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap justify-between items-center gap-3 py-4">
            <div><h1 className="text-2xl font-bold text-white">Firm Admin Dashboard</h1><p className="text-sm text-gray-300">{user?.firmName} - Welcome, {user?.name}</p></div>

            <div className="flex flex-wrap gap-2 items-center">
              {/* REFRESH BUTTON */}
              <Button
                variant="outline"
                size="sm"
                onClick={handleRefresh}
                className="border-gray-600 text-gray-300 hover:text-white hover:bg-gray-700"
                disabled={isRefreshing}
              >
                <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} />
                Refresh Data
              </Button>

              {/* Full data export: owner and firm admin, both editions, also when the plan is read-only (it is a read). */}
              <ExportDialogButton />

              {/* "My plan" is the SaaS subscription view; a single-firm install has the read-only license page instead. */}
              {entitlements.edition === "saas" && <Button
                variant="outline"
                size="sm"
                onClick={() => setActiveTab("plan")}
                aria-pressed={activeTab === "plan"}
                className="border-gray-600 text-gray-300 hover:text-white hover:bg-gray-700"
              >
                <FileText className="h-4 w-4 mr-2" />
                My plan
              </Button>}

              {moduleOn("reports") && <Button
                variant="ghost"
                size="icon"
                title="Today's report"
                onClick={() => setShowDailyReport(true)}
                className="text-gray-300 hover:text-white hover:bg-gray-700"
              >
                <CalendarClock className="h-5 w-5" />
              </Button>}

              <Popover open={notificationsOpen} onOpenChange={setNotificationsOpen}>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="icon" className="relative text-gray-300 hover:text-white hover:bg-gray-700">
                    <Bell className="h-5 w-5" />
                    {unreadCount > 0 && (
                      <span className="absolute top-1 right-1 h-2.5 w-2.5 rounded-full bg-red-600 border border-gray-800" />
                    )}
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
                      notifications.map(notif => (
                        <div
                          key={notif._id}
                          className={`p-3 border-b border-gray-700 last:border-0 cursor-pointer hover:bg-gray-700/50 transition-colors ${!notif.isRead ? 'bg-gray-700/20' : ''}`}
                          onClick={() => handleNotificationClick(notif)}
                        >
                          <p className={`text-sm ${!notif.isRead ? 'text-white font-medium' : 'text-gray-400'}`}>{notif.title}</p>
                          {notif.message && <p className="text-xs text-gray-400 mt-0.5">{notif.message}</p>}
                          <p className="text-xs text-gray-500 mt-1">{new Date(notif.createdAt).toLocaleDateString()}</p>
                        </div>
                      ))
                    )}
                  </div>
                </PopoverContent>
              </Popover>
              <WarrantyCheckButton />
              <Button onClick={() => setIsProfileModalOpen(true)} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Settings className="h-4 w-4 mr-2" /> Settings</Button>
              <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><LogOut className="h-4 w-4 mr-2" />Logout</Button>
            </div>
          </div>
        </div>
      </header>

      <main className=" px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          {entitlements.edition === "saas" && <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Subscription</CardTitle><FileText className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white capitalize">{entitlements.plan?.name ?? firmDetails?.subscriptionTier}</div>{(entitlements.access.expiresOn || firmDetails?.subscriptionExpiryDate) && <p className={`text-xs ${user?.isGracePeriod ? 'text-red-400 font-bold' : 'text-gray-400'}`}>Expires on {entitlements.access.expiresOn ? formatYmd(entitlements.access.expiresOn) : new Date(firmDetails!.subscriptionExpiryDate!).toLocaleDateString()}</p>}</CardContent></Card>}
          {moduleOn("employees") && <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Employees</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{employeesUsed} / {fmtLimit(employeeLimit)}</div><p className="text-xs text-gray-400">Active employees</p></CardContent></Card>}
          {moduleOn("service-requests") && <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Service Requests</CardTitle><Package className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{requestsUsed} / {fmtLimit(requestLimit)}</div><p className="text-xs text-gray-400">This month</p></CardContent></Card>}
          {moduleOn("companies") && <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Companies</CardTitle><Building2 className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{companies.length}</div><p className="text-xs text-gray-400">Partner companies</p></CardContent></Card>}
        </div>

        {!ready ? (
          <div className="h-10 rounded-md bg-gray-800 animate-pulse" role="status" aria-label="Loading your modules" />
        ) : (
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="bg-gray-800 border-gray-700 overflow-x-auto flex-wrap h-auto">
            {has("requests") && <TabsTrigger value="requests" className="data-[state=active]:bg-red-600">Service Requests</TabsTrigger>}
            {has("on-site") && <TabsTrigger value="on-site" className="data-[state=active]:bg-red-600">On-Site Service</TabsTrigger>}
            {has("installation") && <TabsTrigger value="installation" className="data-[state=active]:bg-red-600">Installation</TabsTrigger>}
            {has("stock") && <TabsTrigger value="stock" className="data-[state=active]:bg-red-600">Stock</TabsTrigger>}
            {has("transport-challans") && <TabsTrigger value="transport-challans" className="data-[state=active]:bg-red-600">Transport Challans</TabsTrigger>}
            {has("brand-warranty") && <TabsTrigger value="brand-warranty" className="data-[state=active]:bg-red-600">Brand Warranty</TabsTrigger>}
            {has("billing") && <TabsTrigger value="billing" className="data-[state=active]:bg-red-600">Billing & History</TabsTrigger>}
            {has("collections") && <TabsTrigger value="collections" className="data-[state=active]:bg-red-600">Collections</TabsTrigger>}
            {has("employees") && <TabsTrigger value="employees" className="data-[state=active]:bg-red-600">Employees</TabsTrigger>}
            {has("contacts") && <TabsTrigger value="contacts" className="data-[state=active]:bg-red-600">Contacts</TabsTrigger>}
            {has("products") && <TabsTrigger value="products" className="data-[state=active]:bg-red-600">Products</TabsTrigger>}
            {has("companies") && <TabsTrigger value="companies" className="data-[state=active]:bg-red-600">Companies</TabsTrigger>}
            {has("tally-billing") && <TabsTrigger value="tally-billing" className="data-[state=active]:bg-red-600">Tally Billing</TabsTrigger>}
            {has("deletion-log") && <TabsTrigger value="deletion-log" className="data-[state=active]:bg-red-600">Deletion Log</TabsTrigger>}
          </TabsList>

          <TabsContent value="requests" className="space-y-6">
            <div className="flex flex-col md:flex-row gap-4">
              <div className="flex-1">
                <div className="relative"><Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" /><Input placeholder="Search by RMA, Name, Phone, Product, Model, Serial..." value={requestSearchTerm} onChange={(e) => setRequestSearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" /></div>
              </div>
              <div className="flex items-center gap-4 flex-wrap">
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-full md:w-48 bg-gray-800 border-gray-600 text-white"><SelectValue placeholder="Filter by status" /></SelectTrigger>
                  <SelectContent className="bg-gray-800 border-gray-600 text-white">
                    <SelectItem value="all">All Status</SelectItem>
                    {Object.entries(statusLabels).map(([status, label]) => (<SelectItem key={status} value={status}>{label}</SelectItem>))}
                  </SelectContent>
                </Select>
                <Input
                  type="date"
                  value={requestDateFrom}
                  onChange={(e) => setRequestDateFrom(e.target.value)}
                  className="w-[150px] bg-gray-800 border-gray-600 text-white"
                  title="From date"
                />
                <Input
                  type="date"
                  value={requestDateTo}
                  onChange={(e) => setRequestDateTo(e.target.value)}
                  className="w-[150px] bg-gray-800 border-gray-600 text-white"
                  title="To date"
                />
                <Button onClick={handleExportXlsx} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent" disabled={filteredRequests.length === 0}><Download className="h-4 w-4 mr-2" />Export</Button>
                <Gated gate={gate("monthlyServiceRequests", requestsUsedKnown)}><Button onClick={() => setShowCreateRequest(true)} className="bg-red-600 hover:bg-red-700" disabled={gate("monthlyServiceRequests", requestsUsedKnown).disabled}><Plus className="h-4 w-4 mr-2" />New Request</Button></Gated>
              </div>
            </div>
            <Card className="bg-gray-800 border-gray-700">
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-gray-700/50 border-gray-700">
                      <TableHead className="text-white w-[140px] px-4">RMA</TableHead>
                      <TableHead className="text-white min-w-[180px] px-4">Requester</TableHead>
                      <TableHead className="text-white min-w-[250px] px-4">Product</TableHead>
                      <TableHead className="text-white w-[180px] px-4">Status</TableHead>
                      <TableHead className="text-white w-[120px] px-4">Created</TableHead>
                      <TableHead className="text-white text-right w-[200px] px-4">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRequests.map(req => {
                      const isLocked = terminalStatuses.includes(req.status) && !!req.digitalApproval;
                      return (
                        <TableRow key={req.id} className="hover:bg-gray-700/50 border-gray-700">
                          <TableCell className="font-medium text-gray-300 py-2 px-4 whitespace-nowrap">{req.rmaCode}</TableCell>
                          <TableCell className="text-gray-300 py-2 px-4 whitespace-nowrap">{req.requesterInfo.name}</TableCell>
                          <TableCell className="text-gray-300 py-2 px-4 whitespace-nowrap truncate max-w-xs">{req.servicedProducts[0]?.productName}{req.servicedProducts.length > 1 ? ` (+${req.servicedProducts.length - 1})` : ''}</TableCell>
                          <TableCell className="py-2 px-4"><Badge className={`${statusColors[req.status]} text-white whitespace-nowrap`}>{statusLabels[req.status]}</Badge></TableCell>
                          <TableCell className="text-gray-300 py-2 px-4 whitespace-nowrap">{new Date(req.createdAt).toLocaleDateString()}</TableCell>
                          <TableCell className="py-2 px-4">
                            <div className="flex items-center justify-end space-x-2">
                              <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => handlePrintClick(req)} disabled={!req.rmaSlipUrl && !req.finalChallanUrl}><Printer className="h-4 w-4" /></Button>
                              <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => setViewingService(req)}><Eye className="h-4 w-4" /></Button>
                              <Gated gate={gate()}><Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => setEditingService(req)} disabled={isLocked || gate().disabled} title={isLocked ? "Digitally approved, cannot be edited" : "Edit Request"}><Edit className="h-4 w-4" /></Button></Gated>
                              <Button size="sm" variant="destructive" onClick={() => setRequestToDelete(req)}><Trash2 className="h-4 w-4" /></Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="on-site" className="space-y-6">
              <Tabs defaultValue="active-tasks" className="w-full">
                  <TabsList className="bg-gray-700">
                      {subHas("active-tasks") && <TabsTrigger value="active-tasks">Active Tasks</TabsTrigger>}
                      {subHas("schedule") && <TabsTrigger value="schedule">Today&apos;s Schedule</TabsTrigger>}
                      {subHas("engineers") && <TabsTrigger value="engineers">Manage Engineers</TabsTrigger>}
                      {subHas("centers") && <TabsTrigger value="centers">Service Centers</TabsTrigger>}
                      {subHas("transfers") && <TabsTrigger value="transfers">Transfers</TabsTrigger>}
                  </TabsList>

                  {/* ACTIVE TASKS SUB-TAB */}
                  <TabsContent value="active-tasks" className="space-y-4 pt-4">
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                          <h3 className="text-lg font-medium text-white">On-Site Requests</h3>
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                              <div className="relative min-w-[280px]">
                                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                                  <Input
                                      placeholder="Search by ticket, customer, phone, address, serial, engineer, or status..."
                                      value={onSiteSearchTerm}
                                      onChange={(e) => setOnSiteSearchTerm(e.target.value)}
                                      className="pl-10 bg-gray-800 border-gray-600 text-white"
                                  />
                              </div>
                              <Select value={onSiteStatusFilter} onValueChange={setOnSiteStatusFilter}>
                                  <SelectTrigger className="w-full sm:w-48 bg-gray-800 border-gray-600 text-white">
                                      <SelectValue placeholder="Filter status" />
                                  </SelectTrigger>
                                  <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                      <SelectItem value="all">All Status</SelectItem>
                                      {Object.entries(onSiteStatusLabels).map(([status, label]) => (
                                          <SelectItem key={status} value={status}>{label}</SelectItem>
                                      ))}
                                  </SelectContent>
                              </Select>
                              <Gated gate={gate()}><Button onClick={() => setShowCreateOnSiteRequest(true)} className="bg-blue-600 hover:bg-blue-700" disabled={gate().disabled}><Plus className="h-4 w-4 mr-2"/> New On-Site Request</Button></Gated>
                          </div>
                      </div>
                      <TicketViewControls view={onSiteView} onViewChange={setOnSiteView} center={onSiteCenterFilter} onCenterChange={setOnSiteCenterFilter} centerOptions={onSiteCenterOptions} />

                      {onSiteView === "centers" && (
                          <GroupedOnSiteTickets requests={filteredOnSiteRequests} onView={setViewingOnSiteRequest} />
                      )}

                      {/* MOBILE CARD LIST — the table below is unusable on a phone screen */}
                      <div className={`${onSiteView === "centers" ? "hidden" : "md:hidden"} space-y-3`}>
                          {filteredOnSiteRequests.map(req => {
                              const urgency = getOnSiteUrgency(req);
                              return (
                                  <Card key={req._id} className={`bg-gray-800 border-gray-700 ${urgency ? "ring-1 ring-red-500/60" : ""}`}>
                                      <CardContent className="p-4 space-y-3">
                                          <div className="flex justify-between items-start gap-2">
                                              <div>
                                                  <div className="text-white font-medium">{req.customerDetails.name}</div>
                                                  <div className="text-xs text-gray-500 font-mono">{req.ticketId}</div>
                                                  {req.branchName && <div className="mt-1 flex items-center gap-1 text-xs text-indigo-300"><Building2 className="h-3 w-3" />{req.branchName}</div>}
                                              </div>
                                              <div className="flex flex-col items-end gap-1">
                                                  <Badge className={`${onSiteStatusColors[req.status] || "bg-gray-600"} text-white`}>{onSiteStatusLabels[req.status as OnSiteStatusKey] || req.status.replace(/_/g, ' ')}</Badge>
                                                  {urgency && <Badge className="bg-red-600 text-white flex items-center gap-1"><AlertTriangle className="h-3 w-3" />{urgency.label}</Badge>}
                                              </div>
                                          </div>
                                          <div className="text-sm text-gray-300 space-y-1">
                                              <div className="truncate">{req.customerDetails.address}{req.customerDetails.pincode ? ` - ${req.customerDetails.pincode}` : ""}</div>
                                              <div>
                                                  {req.assignedEngineerName !== 'Unassigned' ? (
                                                      <span className="text-green-400 flex items-center gap-1"><Users className="h-3 w-3" /> {req.assignedEngineerName}</span>
                                                  ) : <span className="text-yellow-500">Unassigned</span>}
                                              </div>
                                              {req.assignmentDetails?.expectedVisitAt && (
                                                  <div className="text-xs text-gray-500">Scheduled: {new Date(req.assignmentDetails.expectedVisitAt).toLocaleString()}</div>
                                              )}
                                          </div>
                                          <div className="flex flex-wrap gap-2 pt-1">
                                              <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-700" onClick={() => setViewingOnSiteRequest(req)}><Eye className="h-4 w-4 mr-1" />View</Button>
                                          </div>
                                      </CardContent>
                                  </Card>
                              );
                          })}
                          {filteredOnSiteRequests.length === 0 && (
                              <Card className="bg-gray-800 border-gray-700"><CardContent className="text-center text-gray-500 py-8">No matching on-site requests found.</CardContent></Card>
                          )}
                      </div>

                      {/* DESKTOP TABLE */}
                      <Card className={`${onSiteView === "centers" ? "hidden" : "hidden md:block"} bg-gray-800 border-gray-700`}>
                          <CardContent className="p-0 overflow-x-auto">
                              <Table>
                                  <TableHeader>
                                      <TableRow className="border-gray-700"><TableHead className="text-white">Ticket</TableHead><TableHead className="text-white">Customer</TableHead><TableHead className="text-white">Address</TableHead><TableHead className="text-white">Engineer</TableHead><TableHead className="text-white">Status</TableHead><TableHead className="text-white text-right">Actions</TableHead></TableRow>
                                  </TableHeader>
                                  <TableBody>
                                      {filteredOnSiteRequests.map(req => {
                                          const urgency = getOnSiteUrgency(req);
                                          return (
                                          <TableRow key={req._id} className={`border-gray-700 ${urgency ? "bg-red-950/30" : ""}`}>
                                              <TableCell className="text-gray-300 font-mono">
                                                  {req.ticketId}
                                                  {urgency && (
                                                      <div className="mt-1"><Badge className="bg-red-600 text-white text-[10px] flex items-center gap-1 w-fit"><AlertTriangle className="h-3 w-3" />{urgency.label}</Badge></div>
                                                  )}
                                              </TableCell>
                                              <TableCell className="text-gray-300">
                                                  <div>{req.customerDetails.name}</div>
                                                  <div className="text-xs text-gray-500">{req.customerDetails.phone}</div>
                                                  {req.customerDetails.alternatePhone && <div className="text-xs text-gray-500">Alt: {req.customerDetails.alternatePhone}</div>}
                                              </TableCell>
                                              <TableCell className="text-gray-300 max-w-xs">
                                                  <div className="truncate">{req.customerDetails.address}</div>
                                                  {req.customerDetails.pincode && <div className="text-xs text-gray-500">PIN: {req.customerDetails.pincode}</div>}
                                                  {req.productDetails?.serialNumber && <div className="text-xs text-gray-500">SN: {req.productDetails.serialNumber}</div>}
                                              </TableCell>
                                      <TableCell className="text-gray-300">
                                          {req.branchName && <div className="mb-1 flex items-center gap-1 text-xs text-indigo-300"><Building2 className="h-3 w-3" />{req.branchName}</div>}
                                          {req.assignedEngineerName !== 'Unassigned' ? (
                                              <div className="space-y-1">
                                                  <div className="flex items-center text-green-400"><Users className="h-3 w-3 mr-1"/> {req.assignedEngineerName}</div>
                                                  {(req.assignedEngineerArea || req.assignedEngineerPincode) && (
                                                      <div className="text-xs text-gray-500">{[req.assignedEngineerArea, req.assignedEngineerPincode].filter(Boolean).join(" - ")}</div>
                                                  )}
                                                  {req.assignmentDetails?.expectedVisitAt && (
                                                      <div className="text-xs text-gray-500">{new Date(req.assignmentDetails.expectedVisitAt).toLocaleString()}</div>
                                                  )}
                                              </div>
                                          ) : <span className="text-yellow-500">Pending</span>}
                                      </TableCell>
                                      <TableCell><Badge className={`${onSiteStatusColors[req.status] || "bg-gray-600"} text-white`}>{onSiteStatusLabels[req.status as OnSiteStatusKey] || req.status.replace(/_/g, ' ')}</Badge></TableCell>
                                      <TableCell className="text-right">
                                          <div className="flex justify-end gap-2">
                                              <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-700" onClick={() => setViewingOnSiteRequest(req)}>
                                                  <Eye className="h-4 w-4" />
                                              </Button>
                                          </div>
                                      </TableCell>
                                          </TableRow>
                                          );
                                      })}
                                      {filteredOnSiteRequests.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-gray-500 py-8">No matching on-site requests found.</TableCell></TableRow>}
                                  </TableBody>
                              </Table>
                          </CardContent>
                      </Card>
                  </TabsContent>

                  {/* TODAY'S SCHEDULE SUB-TAB */}
                  <TabsContent value="schedule" className="space-y-4 pt-4">
                      <div>
                          <h3 className="text-lg font-medium text-white flex items-center gap-2"><CalendarClock className="h-5 w-5 text-blue-400" /> Today&apos;s Visits By Engineer</h3>
                          <p className="text-sm text-gray-400">Every scheduled on-site visit for today, grouped by who&apos;s going where.</p>
                      </div>
                      {todaysScheduleByEngineer.length === 0 ? (
                          <Card className="bg-gray-800 border-gray-700"><CardContent className="text-center text-gray-500 py-8">No visits scheduled for today.</CardContent></Card>
                      ) : (
                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                              {todaysScheduleByEngineer.map(group => (
                                  <Card key={group.engineerName} className="bg-gray-800 border-gray-700">
                                      <CardHeader className="pb-2">
                                          <CardTitle className="text-white text-base flex items-center gap-2">
                                              <Users className="h-4 w-4 text-green-400" /> {group.engineerName}
                                              <Badge className="bg-gray-700 text-gray-200 ml-auto">{group.requests.length} visit{group.requests.length === 1 ? "" : "s"}</Badge>
                                          </CardTitle>
                                      </CardHeader>
                                      <CardContent className="space-y-2">
                                          {group.requests.map((req: any) => {
                                              const urgency = getOnSiteUrgency(req);
                                              return (
                                                  <button
                                                      key={req._id}
                                                      onClick={() => setViewingOnSiteRequest(req)}
                                                      className={`w-full text-left rounded-md border px-3 py-2 text-sm hover:bg-gray-700/60 transition-colors ${urgency ? "border-red-500/50 bg-red-950/20" : "border-gray-700 bg-gray-900/40"}`}
                                                  >
                                                      <div className="flex justify-between items-center gap-2">
                                                          <span className="text-white font-medium">{new Date(req.assignmentDetails.expectedVisitAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                                          <Badge className={`${onSiteStatusColors[req.status] || "bg-gray-600"} text-white text-[10px]`}>{onSiteStatusLabels[req.status as OnSiteStatusKey]}</Badge>
                                                      </div>
                                                      <div className="text-gray-300">{req.customerDetails.name} — {req.ticketId}</div>
                                                      <div className="text-xs text-gray-500 truncate">{req.customerDetails.address}</div>
                                                  </button>
                                              );
                                          })}
                                      </CardContent>
                                  </Card>
                              ))}
                          </div>
                      )}
                  </TabsContent>

                  {/* ENGINEERS SUB-TAB */}
                  <TabsContent value="engineers" className="space-y-4 pt-4">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                          <div>
                              <h3 className="text-lg font-medium text-white">Enrolled Engineers</h3>
                              <p className="text-sm text-gray-400">Manage field engineers, login details, and active assignment availability.</p>
                          </div>
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                              {engineerTeamOptions.length > 0 && (
                                  <Select value={engineerTeamFilter} onValueChange={setEngineerTeamFilter}>
                                      <SelectTrigger className="w-full sm:w-52 bg-gray-800 border-gray-600 text-white"><SelectValue placeholder="All teams" /></SelectTrigger>
                                      <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                          <SelectItem value={ALL_CENTERS}>All teams</SelectItem>
                                          <SelectItem value={FIRM_ONLY}>Firm&apos;s own engineers</SelectItem>
                                          {engineerTeamOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                                      </SelectContent>
                                  </Select>
                              )}
                              <Gated gate={gate("engineers", engineers.length)}><Button onClick={() => setShowCreateEngineer(true)} className="bg-green-600 hover:bg-green-700" disabled={gate("engineers", engineers.length).disabled}><Plus className="h-4 w-4 mr-2"/> Enroll Engineer</Button></Gated>
                          </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {visibleEngineers.map(eng => (
                              <Card key={eng._id} className="bg-gray-800 border-gray-700">
                                  <CardHeader className="pb-2">
                                      <div className="flex justify-between gap-3">
                                          <div>
                                              <CardTitle className="text-md text-white">{eng.name}</CardTitle>
                                              {eng.email && <CardDescription className="text-gray-500">{eng.email}</CardDescription>}
                                          </div>
                                          <Badge className={eng.status === 'active' ? 'bg-green-600 text-white' : 'bg-gray-600 text-gray-200'}>{eng.status}</Badge>
                                      </div>
                                      <CardDescription className="text-gray-400">{eng.phone}</CardDescription>
                                      <div className="pt-1">
                                          {eng.branchName
                                              ? <Badge className="bg-indigo-700 text-white flex w-fit items-center gap-1"><Building2 className="h-3 w-3" />{eng.branchName}</Badge>
                                              : <Badge variant="outline" className="border-gray-600 text-gray-300 w-fit">Firm team</Badge>}
                                      </div>
                                  </CardHeader>
                                  <CardContent className="space-y-4">
                                      <div className="text-sm text-gray-300 flex items-start min-h-[40px]">
                                          <MapPin className="h-4 w-4 mr-2 mt-0.5 shrink-0 text-blue-400"/> {eng.address || "No base address saved"}
                                      </div>
                                      {(eng.area || eng.pincode) && (
                                          <div className="text-xs text-gray-500">{[eng.area, eng.pincode].filter(Boolean).join(" - ")}</div>
                                      )}
                                      <div className="grid grid-cols-3 gap-2">
                                          <Gated gate={gate()}><Button variant="outline" size="sm" className="border-gray-600 bg-gray-900/40 text-gray-200 hover:bg-gray-700" onClick={() => setEditingEngineer(eng)} disabled={gate().disabled}>
                                              <Edit className="h-4 w-4 mr-1" /> Edit
                                          </Button></Gated>
                                          <Button variant="outline" size="sm" className={eng.status === 'active' ? "border-amber-600 text-amber-300 hover:bg-amber-900/30" : "border-green-600 text-green-300 hover:bg-green-900/30"} onClick={() => toggleEngineerStatus(eng._id, eng.status)}>
                                              {eng.status === 'active' ? 'Deactivate' : 'Reactivate'}
                                          </Button>
                                          <Button variant="outline" size="sm" className="border-red-700 text-red-300 hover:bg-red-900/30" onClick={() => deleteEngineer(eng)}>
                                              <Trash2 className="h-4 w-4 mr-1" /> Delete
                                          </Button>
                                      </div>
                                  </CardContent>
                              </Card>
                          ))}
                          {visibleEngineers.length === 0 && (
                              <Card className="bg-gray-800 border-gray-700 md:col-span-2 lg:col-span-3">
                                  <CardContent className="py-8 text-center text-gray-400">{engineers.length === 0 ? "No engineers enrolled yet. Add your first field engineer to start assigning on-site jobs." : "No engineers in this team."}</CardContent>
                              </Card>
                          )}
                      </div>
                  </TabsContent>

                  {/* SERVICE CENTERS SUB-TAB */}
                  <TabsContent value="centers" className="space-y-4 pt-4">
                      <ServiceCentersPanel
                          requests={onSiteRequests}
                          onViewTicket={setViewingOnSiteRequest}
                          onChanged={() => { fetchOnSiteRequests(); fetchEngineers(); setRefreshKey(prev => prev + 1); }}
                          canManage
                      />
                  </TabsContent>

                  {/* TRANSFERS SUB-TAB */}
                  <TabsContent value="transfers" className="space-y-4 pt-4">
                      <TransfersPanel viewer="firm" branches={centerChoices.map((b) => ({ id: b.id, name: b.name }))} onChanged={() => setRefreshKey(prev => prev + 1)} />
                  </TabsContent>
              </Tabs>
          </TabsContent>

          <TabsContent value="installation" className="space-y-6">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <h3 className="text-lg font-medium text-white">Installations</h3>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                      <div className="relative min-w-[280px]">
                          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                          <Input
                              placeholder="Search by ticket, customer, phone, address, serial, or engineer..."
                              value={installationSearchTerm}
                              onChange={(e) => setInstallationSearchTerm(e.target.value)}
                              className="pl-10 bg-gray-800 border-gray-600 text-white"
                          />
                      </div>
                      <Gated gate={gate()}><Button onClick={() => setShowCreateInstallation(true)} className="bg-blue-600 hover:bg-blue-700" disabled={gate().disabled}><Plus className="h-4 w-4 mr-2"/> New Installation</Button></Gated>
                  </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredInstallations.map((inst) => (
                      <Card key={inst._id} className="bg-gray-800 border-gray-700 cursor-pointer hover:border-blue-500 transition-colors" onClick={() => setViewingInstallation(inst)}>
                          <CardHeader className="pb-2">
                              <div className="flex justify-between items-start gap-2">
                                  <div>
                                      <CardTitle className="text-md text-white">{inst.customerDetails?.name}</CardTitle>
                                      <CardDescription className="text-gray-500 font-mono text-xs">{inst.installationCode}</CardDescription>
                                  </div>
                                  <Badge className={`${installationStatusColors[inst.status] || "bg-gray-600"} text-white`}>{installationStatusLabels[inst.status] || inst.status}</Badge>
                              </div>
                          </CardHeader>
                          <CardContent className="space-y-2 text-sm text-gray-300">
                              <div className="truncate">{inst.customerDetails?.address}</div>
                              <div>
                                  {inst.assignedEngineers?.length > 0 ? (
                                      <span className="text-green-400 flex items-center gap-1"><Users className="h-3 w-3" /> {inst.assignedEngineers.map((e: any) => e.engineerName).join(" & ")}</span>
                                  ) : <span className="text-yellow-500">Unassigned</span>}
                              </div>
                              {inst.status !== 'completed' && inst.status !== 'cancelled' && (
                                  <div className="flex flex-wrap gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                                      <Button size="sm" variant="outline" className="border-blue-500 text-blue-400" onClick={() => setAssigningInstallation(inst)}>{inst.assignedEngineers?.length ? 'Reassign' : 'Assign'}</Button>
                                      <Button size="sm" variant="outline" className="border-amber-500 text-amber-400" onClick={() => setBillUploadInstallation(inst)}>Bill &amp; Items</Button>
                                      <Button size="sm" variant="outline" className="border-green-500 text-green-400" onClick={() => setPaymentInstallation(inst)}>Payment</Button>
                                  </div>
                              )}
                          </CardContent>
                      </Card>
                  ))}
                  {filteredInstallations.length === 0 && (
                      <Card className="bg-gray-800 border-gray-700 md:col-span-2 lg:col-span-3"><CardContent className="py-8 text-center text-gray-400">No installations found.</CardContent></Card>
                  )}
              </div>
          </TabsContent>

          <TabsContent value="transport-challans" className="space-y-6">
            {/* A challan moves units on their service requests, so the list is loaded again; the key is left alone so this tab is not reset. */}
            <TransportChallanView key={refreshKey} onChanged={() => { if (moduleOn("service-requests")) fetchServiceRequests(); }} />
          </TabsContent>

          <TabsContent value="billing" className="space-y-6">
            <Card className="bg-gray-800 border-gray-700">
              <CardHeader><CardTitle className="text-white">Transaction History</CardTitle><CardDescription className="text-gray-400">View your subscription payments and receipts.</CardDescription></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow className="border-gray-700"><TableHead className="text-white">Date</TableHead><TableHead className="text-white">Transaction ID</TableHead><TableHead className="text-white">Amount</TableHead><TableHead className="text-white">Mode</TableHead><TableHead className="text-white">Duration</TableHead><TableHead className="text-white text-right">Receipt</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {transactions.map(txn => (
                      <TableRow key={txn._id} className="border-gray-700">
                        <TableCell className="text-gray-300">{new Date(txn.createdAt).toLocaleDateString()}</TableCell>
                        <TableCell className="text-gray-300 font-mono text-xs">{txn.systemTransactionId}</TableCell>
                        <TableCell className="text-gray-300 font-bold">₹{txn.amount}</TableCell>
                        <TableCell className="text-gray-300 capitalize">{txn.paymentMode.replace('_', ' ')}</TableCell>
                        <TableCell className="text-gray-300">{txn.durationMonths} Months</TableCell>
                        <TableCell className="text-right">
                          {txn.receiptUrl ? (
                            <Button variant="outline" size="sm" className="border-green-600 text-green-400 hover:bg-green-600/20" onClick={() => window.open(txn.receiptUrl, '_blank')}>
                              <Download className="h-4 w-4 mr-2" /> Download
                            </Button>
                          ) : <span className="text-gray-500 italic">Processing</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                    {transactions.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-gray-500 py-4">No payment history found.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="collections" className="space-y-6">
            <Card className="bg-gray-800 border-gray-700">
              <CardHeader>
                <CardTitle className="text-white">Service Charge Collections</CardTitle>
                <CardDescription className="text-gray-400">
                  Payments collected from customers for service and courier charges.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <CollectionsReportView />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="employees" className="space-y-6">
            <div className="flex justify-between items-center"><h2 className="text-xl font-semibold text-white">Employees</h2><Gated gate={gate("employees", employees.length)}><Button onClick={() => setShowCreateEmployee(true)} className="bg-red-600 hover:bg-red-700" disabled={gate("employees", employees.length).disabled}><Plus className="h-4 w-4 mr-2" />Add Employee</Button></Gated></div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {employees.map((employee) => (
                <Card key={employee.id} className="bg-gray-800 border-gray-700 text-white">
                  <CardHeader className="flex flex-row items-start justify-between pb-3">
                    <div><CardTitle className="text-base font-bold">{employee.name}</CardTitle><CardDescription className="text-xs text-gray-400 pt-1">{employee.email}</CardDescription></div>
                    <div className="flex items-center gap-x-2 -mt-2 -mr-2"><Badge variant="outline" className={`text-xs capitalize ${employee.status === "active" ? "border-green-600/50 text-green-400 bg-green-500/10" : "border-gray-600 text-gray-400 bg-gray-500/10"}`}>{employee.status}</Badge><Button variant="ghost" size="icon" className="text-gray-400 hover:text-white hover:bg-gray-700" onClick={() => setEditingEmployee(employee)}><Edit className="h-4 w-4" /></Button></div>
                  </CardHeader>
                  <CardContent className="text-sm space-y-3">
                    <div className="flex justify-between items-center border-t border-gray-700 pt-3"><span className="text-gray-400">Phone</span><span className="font-mono text-white">{employee.phone}</span></div>
                    <div className="flex justify-between items-center"><span className="text-gray-400">Role</span><span className="font-medium">{employee.role}</span></div>
                    <div className="flex justify-between items-center"><span className="text-gray-400">Joined</span><span className="font-medium">{new Date(employee.createdAt).toLocaleDateString()}</span></div>
                  </CardContent>
                </Card>
              ))}
            </div>
            <ConnectMobile />
          </TabsContent>

          <TabsContent value="contacts" className="space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-center gap-4">
              <h2 className="text-xl font-semibold text-white">Contacts</h2>
              <div className="flex w-full md:w-auto items-center gap-4">
                <div className="relative flex-1"><Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" /><Input placeholder="Search by name, phone, or email..." value={contactSearchTerm} onChange={(e) => setContactSearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" /></div>
                <Gated gate={gate()}><Button onClick={() => setShowCreateContact(true)} className="bg-red-600 hover:bg-red-700" disabled={gate().disabled}><Plus className="h-4 w-4 mr-2" />Add Contact</Button></Gated>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {filteredContacts.map((contact) => (
                <Card key={contact._id} className="bg-gray-800 border-gray-700 text-white">
                  <CardHeader className="flex flex-row items-start justify-between pb-3">
                    <div><CardTitle className="text-base font-bold">{contact.name}</CardTitle><CardDescription className="text-xs text-gray-400 pt-1 capitalize">{contact.type.replace('_', ' ')}</CardDescription></div>
                    <Gated gate={gate()}><Button variant="ghost" size="icon" className="text-gray-400 hover:text-white hover:bg-gray-700 -mt-2 -mr-2" onClick={() => setEditingContact(contact)} disabled={gate().disabled}><Edit className="h-4 w-4" /></Button></Gated>
                  </CardHeader>
                  <CardContent className="text-sm space-y-3">
                    <div className="flex justify-between items-center border-t border-gray-700 pt-3"><span className="text-gray-400 flex items-center gap-2"><Phone className="h-3 w-3" /> Phone</span><span className="font-mono">{contact.phone}</span></div>
                    {contact.email && (<div className="flex justify-between items-center border-t border-gray-700 pt-3"><span className="text-gray-400 flex items-center gap-2"><Mail className="h-3 w-3" /> Email</span><span className="font-medium truncate">{contact.email}</span></div>)}
                    {contact.address && (<div className="border-t border-gray-700 pt-3 space-y-1"><span className="text-gray-400 text-xs">Address</span><p className="font-medium leading-snug">{contact.address}</p></div>)}
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="products" className="space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-center gap-4">
              <h2 className="text-xl font-semibold text-white">Products</h2>
              <div className="flex w-full md:w-auto items-center gap-4">
                <div className="relative flex-1"><Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" /><Input placeholder="Search by name or model..." value={productSearchTerm} onChange={(e) => setProductSearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" /></div>
                <Gated gate={gate("products", products.length)}><Button onClick={() => setShowCreateProduct(true)} className="bg-red-600 hover:bg-red-700" disabled={gate("products", products.length).disabled}><Plus className="h-4 w-4 mr-2" />Add Product</Button></Gated>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {filteredProducts.map((product) => (
                <Card key={product.id} className="bg-gray-800 border-gray-700 text-white flex flex-col justify-between">
                  <CardHeader className="flex flex-row items-start justify-between pb-3">
                    <div><CardTitle className="text-base font-bold">{product.name}</CardTitle><CardDescription className="text-xs text-gray-400 pt-1">{product.modelNo}</CardDescription></div>
                    <Gated gate={gate()}><Button variant="ghost" size="icon" className="text-gray-400 hover:text-white hover:bg-gray-700 -mt-2 -mr-2" onClick={() => setEditingProduct(product)} disabled={gate().disabled}><Edit className="h-4 w-4" /></Button></Gated>
                  </CardHeader>
                  <CardContent className="text-sm space-y-3">
                    <div className="flex justify-between items-center border-t border-gray-700 pt-3"><span className="text-gray-400">Company</span><span className="font-medium">{product.companyName}</span></div>
                    <div className="flex justify-between items-center"><span className="text-gray-400">Category</span><span className="font-medium">{product.category}</span></div>
                    <div className="flex justify-between items-center"><span className="text-gray-400">Warranty</span><span className="font-medium">{product.warranty} months</span></div>
                    <div className="flex justify-between items-center"><span className="text-gray-400">Service Charge</span><span className="font-medium">₹{product.serviceCharge}</span></div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>
          <TabsContent value="companies" className="space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-center gap-4">
              <h2 className="text-xl font-semibold text-white">Companies</h2>
              <div className="flex w-full md:w-auto items-center gap-4">
                <div className="relative flex-1"><Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" /><Input placeholder="Search by name..." value={companySearchTerm} onChange={(e) => setCompanySearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" /></div>
                <Gated gate={gate()}><Button onClick={() => setShowCreateCompany(true)} className="bg-red-600 hover:bg-red-700" disabled={gate().disabled}><Plus className="h-4 w-4 mr-2" />Add Company</Button></Gated>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {filteredCompanies.map((company) => (
                <Card key={company.id} className="bg-gray-800 border-gray-700 text-white">
                  <CardHeader className="flex flex-row items-start justify-between pb-3">
                    <div><CardTitle className="text-base font-bold">{company.name}</CardTitle><CardDescription className="text-xs text-gray-400 pt-1">{company.email}</CardDescription></div>
                    <Gated gate={gate()}><Button variant="ghost" size="icon" className="text-gray-400 hover:text-white hover:bg-gray-700 -mt-2 -mr-2" onClick={() => setEditingCompany(company)} disabled={gate().disabled}><Edit className="h-4 w-4" /></Button></Gated>
                  </CardHeader>
                  <CardContent className="text-sm space-y-3">
                    <div className="border-t border-gray-700 pt-3 space-y-1"><span className="text-gray-400 text-xs">Address</span><p className="font-medium leading-snug">{company.address}</p></div>
                    <div className="flex justify-between items-center border-t border-gray-700 pt-3"><span className="text-gray-400">Contact</span><span className="font-mono">{company.contact}</span></div>
                    {company.website && (<div className="flex justify-between items-center border-t border-gray-700 pt-3"><span className="text-gray-400">Website</span><a href={`https://${company.website.replace(/^(https?:\/\/)?/, '')}`} target="_blank" rel="noopener noreferrer" className="font-medium text-red-400 hover:underline">{company.website.replace(/^(https?:\/\/)?(www\.)?/, '')}</a></div>)}
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>
          <TabsContent value="stock" className="space-y-6">
            <StockView key={refreshKey} />
          </TabsContent>
          <TabsContent value="tally-billing" className="space-y-6">
            <TallyBillingView collectionsCount={tallyCollections?.length} />
          </TabsContent>
          <TabsContent value="brand-warranty" className="space-y-6">
            <BrandWarrantyView />
          </TabsContent>
          <TabsContent value="deletion-log" className="space-y-6">
            <h2 className="text-xl font-semibold text-white">Deletion Log</h2>
            <Card className="bg-gray-800 border-gray-700">
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-gray-700/50 border-gray-700"><TableHead className="text-white">RMA Code</TableHead><TableHead className="text-white">Requester</TableHead><TableHead className="text-white">Deleted By</TableHead><TableHead className="text-white">Deleted At</TableHead><TableHead className="text-white text-right">Actions</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {deletionLogs.map(log => (
                      <TableRow key={log.id} className="hover:bg-gray-700/50 border-gray-700">
                        <TableCell className="font-medium text-gray-300">{log.rmaCode}</TableCell>
                        <TableCell className="text-gray-300">{log.requesterName}</TableCell>
                        <TableCell className="text-gray-300">{log.deletedBy}</TableCell>
                        <TableCell className="text-gray-300">{new Date(log.deletedAt).toLocaleString()}</TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-700" onClick={() => setViewingDeletedLogId(log.id)}>
                            <Eye className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {deletionLogs.length === 0 && (
                      <TableRow><TableCell colSpan={5} className="text-center text-gray-500 py-8">No deleted service requests.</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
          {/* My plan: opened from the header button or ?tab=plan; not part of the tab strip. */}
          {entitlements.edition === "saas" && <TabsContent value="plan" className="space-y-6">
            <MyPlanPage onClose={() => setActiveTab(visibleTabList[0] ?? "requests")} />
          </TabsContent>}
        </Tabs>
        )}
      </main>

      {/* Modals */}
      {printSelectionRequest && <PrintSelectionModal service={printSelectionRequest} onClose={() => setPrintSelectionRequest(null)} />}
      {showCreateEmployee && (<CreateEmployeeModal onClose={() => setShowCreateEmployee(false)} onSubmit={() => { setShowCreateEmployee(false); fetchEmployees(); }} />)}
      {showCreateProduct && (<CreateProductModal companies={companies} onClose={() => setShowCreateProduct(false)} onSubmit={() => { setShowCreateProduct(false); fetchProducts(); }} />)}
      {showCreateCompany && (<CreateCompanyModal onClose={() => setShowCreateCompany(false)} onSubmit={() => { setShowCreateCompany(false); fetchCompanies(); }} />)}
      {showCreateContact && (<CreateContactModal onClose={() => setShowCreateContact(false)} onSubmit={() => { setShowCreateContact(false); fetchContacts(); }} />)}
      {showCreateRequest && (<CreateServiceRequestModal onClose={() => setShowCreateRequest(false)} onSubmit={() => { setShowCreateRequest(false); fetchServiceRequests(); }} />)}
      {editingEmployee && (<EditEmployeeModal employee={editingEmployee} onClose={() => setEditingEmployee(null)} onSubmit={() => { setEditingEmployee(null); fetchEmployees(); }} />)}
      {editingProduct && (<EditProductModal product={editingProduct} companies={companies} onClose={() => setEditingProduct(null)} onSubmit={() => { setEditingProduct(null); fetchProducts(); }} />)}
      {editingCompany && (<EditCompanyModal company={editingCompany} onClose={() => setEditingCompany(null)} onSubmit={() => { setEditingCompany(null); fetchCompanies(); }} />)}
      {editingContact && (<EditContactModal contact={editingContact} onClose={() => setEditingContact(null)} onSubmit={() => { setEditingContact(null); fetchContacts(); }} />)}
      {editingService && (<EditLatestServiceRequestModal service={editingService} onClose={() => setEditingService(null)} onSubmit={() => { setEditingService(null); fetchServiceRequests(); }} />)}
      {viewingService && (
        <ServiceDetailsModal
          firmDetails={firmDetails}
          service={viewingService}
          onClose={() => setViewingService(null)}
          onStatusUpdate={() => { setViewingService(null); fetchServiceRequests(); }}
        />
      )}
      {requestToDelete && (
        <AlertDialog open={!!requestToDelete} onOpenChange={() => setRequestToDelete(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center"><ShieldAlert className="h-6 w-6 mr-2 text-red-500" />Are you absolutely sure?</AlertDialogTitle>
              <AlertDialogDescription>This action cannot be undone. This will permanently delete the service request with RMA code <span className="font-bold">{requestToDelete.rmaCode}</span> and move it to the deletion log.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleDeleteRequest} className="bg-red-600 hover:bg-red-700">Delete</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {isProfileModalOpen && (
        <ProfileSettingsModal
          user={user}
          firm={firmDetails}
          onClose={() => setIsProfileModalOpen(false)}
          onSuccess={() => {
            setIsProfileModalOpen(false);
            fetchFirmDetails();
            window.location.reload();
          }}
        />
      )}

      {showDailyReport && <DailyReportModal onClose={() => setShowDailyReport(false)} />}

      {showCreateEngineer && <CreateEngineerModal onClose={() => setShowCreateEngineer(false)} onSubmit={() => { setShowCreateEngineer(false); fetchEngineers(); }} />}
      {editingEngineer && <EditEngineerModal engineer={editingEngineer} onClose={() => setEditingEngineer(null)} onSubmit={() => { setEditingEngineer(null); fetchEngineers(); }} />}
      {showCreateOnSiteRequest && <CreateOnSiteRequestModal onClose={() => setShowCreateOnSiteRequest(false)} onSubmit={() => { setShowCreateOnSiteRequest(false); fetchOnSiteRequests(); }} />}
      {assigningRequest && <AssignEngineerModal request={assigningRequest} onClose={() => setAssigningRequest(null)} onSubmit={() => { setAssigningRequest(null); fetchOnSiteRequests(); }} />}
      {viewingOnSiteRequest && (
        <OnSiteDetailsModal
          request={onSiteRequests.find((r: any) => r._id === viewingOnSiteRequest._id) || viewingOnSiteRequest}
          onChanged={fetchOnSiteRequests}
          onClose={() => setViewingOnSiteRequest(null)}
          onEdit={(req) => { setViewingOnSiteRequest(null); setEditingOnSiteRequest(req); }}
          onAssign={(req) => { setViewingOnSiteRequest(null); setAssigningRequest(req); }}
          onAssignBranch={(req) => { setViewingOnSiteRequest(null); setAssigningBranchRequest(req); }}
          onClosure={(req) => { setViewingOnSiteRequest(null); setClosingOnSiteRequest(req); }}
          onStatusChange={(req, status) => { setViewingOnSiteRequest(null); setOnSiteStatusUpdate({ request: req, status }); }}
        />
      )}
      {assigningBranchRequest && <AssignBranchModal request={assigningBranchRequest} onClose={() => setAssigningBranchRequest(null)} onSubmit={() => { setAssigningBranchRequest(null); fetchOnSiteRequests(); fetchEngineers(); }} />}
      {editingOnSiteRequest && <EditOnSiteRequestModal request={editingOnSiteRequest} onClose={() => setEditingOnSiteRequest(null)} onSubmit={() => { setEditingOnSiteRequest(null); fetchOnSiteRequests(); }} />}
      {closingOnSiteRequest && <CloseOnSiteRequestModal request={closingOnSiteRequest} allowOtpBypass onClose={() => setClosingOnSiteRequest(null)} onSubmit={() => { setClosingOnSiteRequest(null); fetchOnSiteRequests(); }} />}
      {onSiteStatusUpdate && <EngineerStatusModal request={onSiteStatusUpdate.request} newStatus={onSiteStatusUpdate.status} onClose={() => setOnSiteStatusUpdate(null)} onSubmit={() => { setOnSiteStatusUpdate(null); fetchOnSiteRequests(); }} />}

      {showCreateInstallation && <CreateInstallationModal onClose={() => setShowCreateInstallation(false)} onSubmit={() => { setShowCreateInstallation(false); fetchInstallations(); }} />}
      {assigningInstallation && <AssignInstallationEngineersModal installation={assigningInstallation} onClose={() => setAssigningInstallation(null)} onSubmit={() => { setAssigningInstallation(null); fetchInstallations(); }} />}
      {billUploadInstallation && <InstallationBillUploadModal installation={billUploadInstallation} onClose={() => setBillUploadInstallation(null)} onSubmit={() => { setBillUploadInstallation(null); fetchInstallations(); }} />}
      {paymentInstallation && <InstallationPaymentModal installation={paymentInstallation} onClose={() => setPaymentInstallation(null)} onSubmit={() => { setPaymentInstallation(null); fetchInstallations(); }} />}
      {viewingDeletedLogId && (
        <DeletedRequestDetailsModal
          deletedLogId={viewingDeletedLogId}
          onClose={() => setViewingDeletedLogId(null)}
        />
      )}
      {viewingInstallation && (
        <InstallationDetailsModal
          installation={viewingInstallation}
          onClose={() => setViewingInstallation(null)}
          onAssign={(inst) => { setViewingInstallation(null); setAssigningInstallation(inst); }}
          onUploadBill={(inst) => { setViewingInstallation(null); setBillUploadInstallation(inst); }}
          onRecordPayment={(inst) => { setViewingInstallation(null); setPaymentInstallation(inst); }}
          onCompleted={() => { setViewingInstallation(null); fetchInstallations(); }}
        />
      )}
    </div>
  )
}
