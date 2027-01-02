"use client"
import { useState, useMemo, useEffect, useCallback, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { X, Calendar, Phone, MapPin, AlertCircle, FileImage, ZoomIn, ZoomOut, RotateCcw, History, User, FileText, Pencil, Building, Printer, Wrench, Loader2, AlertTriangle, Warehouse, UserCheck, ExternalLink, Send, ChevronDown, ChevronUp, FileSpreadsheet, Search } from "lucide-react"
import { StatusUpdateDetailsModal } from "./status-update-details-modal"
import { EditStatusUpdateModal } from "./edit-status-update-modal"
import { useAuth } from "@/components/auth-provider"
import { useWriteGate } from "@/components/entitlements/gate"
import { useToast } from "@/hooks/use-toast"
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ServiceRequest, ServiceStatus, ServicedItem, StatusUpdate, FirmDetails } from "@/lib/types"
import { normalizeSerial } from "@/lib/utils"
import { formatDetailValue, formatRepairLines } from "@/lib/utils/history-display"
import { getCollectibleBreakdown, isFlagSet, isLiveUpdate } from "@/lib/utils/service-charges"
import { TERMINAL_STATUSES, isTerminalStatus, manualNextStatuses, statusLabel } from "@/lib/utils/service-status-rules"
import { detailKeyLabel, detailValueLabel, hiddenDetailKeysFor } from "@/lib/utils/status-details"
import { exportSingleServiceRequestToXlsx } from "@/lib/export-service-requests"
import { isFirmAdminRole } from "@/lib/auth/roles";

const OTP_TERMINAL_STATUSES = TERMINAL_STATUSES;

function flattenValueForSearch(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map(flattenValueForSearch).join(" ");
  }
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).map(flattenValueForSearch).join(" ");
  }
  return "";
}

function getHistoryItemLabel(details: any): string | null {
  if (!details || typeof details !== "object") return null;
  const serial =
    details.item ||
    details.serialNumber ||
    details.serial ||
    details.oldSerial ||
    details.newSerialNumber ||
    details.newSerial ||
    "";
  const label = String(serial || "").trim();
  return label || null;
}

function buildDisplayDetails(details: any) {
  if (typeof details !== "object" || details === null) return details || {};
  const keys = Object.keys(details);
  const numericKeys = keys.filter((k) => !isNaN(Number(k)));
  if (numericKeys.length <= 5) return details;

  const reconstructedMessage = numericKeys
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => details[k])
    .join("");
  const displayDetails = {
    ...details,
    reconstructedNote: reconstructedMessage,
  };
  numericKeys.forEach((k) => delete displayDetails[k]);
  return displayDetails;
}

export interface HistoryDetailRow {
  key: string;
  label: string;
  text: string;
  /** Set for a document: shown as a link. */
  href?: string;
  /** The replacement unit came from stock. */
  fromStock?: boolean;
}

/** What the history list shows for the details of one row, in plain words. Internal marks, second copies and empty values are left out. */
export function historyDetailRows(details: any): HistoryDetailRow[] {
  const shown = buildDisplayDetails(details);
  if (!shown || typeof shown !== "object") return [];
  // `changes` has its own lines below the list, and its sentence already says what a serial correction was.
  const hidden = [...hiddenDetailKeysFor(shown), "changes", ...(typeof shown.changes === "string" ? ["serialCorrection"] : [])];
  const rows: HistoryDetailRow[] = [];
  for (const [key, value] of Object.entries(shown)) {
    if (hidden.includes(key)) continue;
    if (value === null || value === undefined || (Array.isArray(value) && value.length === 0)) continue;
    // The mobile app saves an empty value back as the word "null".
    if (typeof value === "string" && (value.trim() === "" || value.trim() === "null")) continue;
    if (key === "challanUrl") {
      rows.push({ key, label: "Challan", text: "View Document", href: String(value) });
    } else if (key === "replacements" && Array.isArray(value)) {
      value.forEach((rep: any) => rows.push({ key, label: "Replaced", text: `${rep?.oldSerial || "-"} → ${rep?.newSerial || "-"}`, fromStock: !!shown.replacementStockId }));
    } else if (key === "reconstructedNote") {
      rows.push({ key, label: "Details", text: String(value) });
    } else {
      const split = key.replace(/([A-Z])/g, " $1").replace(/^./, (first) => first.toUpperCase());
      const text = key === "partsAndServices" ? formatRepairLines(value) : detailValueLabel(key, value) ?? formatDetailValue(value);
      if (text) rows.push({ key, label: detailKeyLabel(key) ?? split, text });
    }
  }
  return rows;
}

/** Whether a history row has an Edit: a status that still stands, and for the office only. Notes and undone rows have none. */
export function canEditEntry(update: StatusUpdate | undefined, role: string | undefined): boolean {
  if (!update?.id || update.status === "informationUpdated" || !isLiveUpdate(update)) return false;
  if (!update.details || typeof update.details !== "object") return false;
  // Written when a transport challan receive was reversed. It is not the dispatch, and nothing typed on it would be billed.
  if (update.status === "gone_for_service" && "reversalOfReceiveAt" in update.details) return false;
  return isFirmAdminRole(role) || role === "employee";
}

/** The entry "Update repair" opens: the newest repair entry of a unit that is in In House Repair now. */
export function currentRepairEntry(
  item: Pick<ServicedItem, "serialNumber" | "status">,
  statusUpdates: StatusUpdate[] | undefined,
  role: string | undefined
): StatusUpdate | null {
  const serial = normalizeSerial(item.serialNumber);
  if (!serial || item.status !== "in_house_repair") return null;
  const entries = (statusUpdates || [])
    .map((update, index) => ({ update, index, time: new Date(update.updatedAt).getTime() || 0 }))
    .filter(({ update }) => update.status === "in_house_repair" && canEditEntry(update, role) && normalizeSerial(update.details.item) === serial)
    .sort((a, b) => b.time - a.time || b.index - a.index)
    .map(({ update }) => update);
  // A row that only records a reversed receive has no engineer or parts: the repair itself is the one before it.
  return entries.find((update) => !("reversalOfReceiveAt" in update.details)) ?? entries[0] ?? null;
}

/**
 * Said after an entry of a unit was corrected while its final status still waits to be saved:
 * the amount collected was typed in that form before the correction. Null when nothing waits.
 */
export function pendingCloseNote(pendingChanges: PendingChange[], serialNumber: unknown): string | null {
  const serial = normalizeSerial(String(serialNumber ?? ""));
  const waiting = pendingChanges.find((change) => serial !== "" && normalizeSerial(change.serialNumber) === serial && isTerminalStatus(change.newStatus));
  if (!waiting) return null;
  return `The entry is saved. ${waiting.serialNumber} is still waiting to be saved as ${statusLabel(waiting.newStatus)}. If its charges changed, remove that change and fill it in again.`;
}

interface ServiceDetailsModalProps {
  service: ServiceRequest
  onClose: () => void
  onStatusUpdate: () => void
  firmDetails: FirmDetails | null
}

export interface PendingChange {
  serialNumber: string;
  newStatus: ServiceStatus;
  details: Record<string, any>;
}

/** The statuses this RMA has reached, for Resend Notification. A row that was undone or struck out does not count. */
export function reachedLiveStatuses(statusUpdates: StatusUpdate[] | undefined): Set<string> {
  return new Set((statusUpdates || []).filter(isLiveUpdate).map(u => u.status));
}

/** Whether Undo (or Reopen, for a final unit) is offered for a unit. Reopen is not for employees. */
export function canUndoUnit(
  item: Pick<ServicedItem, "serialNumber" | "status" | "onChallan">,
  role: string | undefined,
  state: { hasPendingChange: boolean, awaitingOtp: boolean }
): boolean {
  const isFinal = isTerminalStatus(item.status);
  return (
    !!item.serialNumber &&
    item.status !== 'in_for_service' &&
    !state.hasPendingChange &&
    !state.awaitingOtp &&
    // A unit on a transport challan is moved by the challan; a final unit can still be reopened.
    (!item.onChallan || isFinal) &&
    (!isFinal || role !== 'employee')
  );
}

/** The replacement stock units already chosen in the pending changes of the other units. */
export function stockIdsChosenElsewhere(pendingChanges: PendingChange[], serialNumber: string): string[] {
  return pendingChanges
    .filter(change => change.serialNumber !== serialNumber && change.details?.replacementStockId)
    .map(change => String(change.details.replacementStockId));
}

/** The pending changes the picker would still offer for the units as they are now. */
export function pendingChangesStillOffered(service: Pick<ServiceRequest, "servicedProducts">, pendingChanges: PendingChange[]): PendingChange[] {
  const units = (service.servicedProducts || []).flatMap(product => product.items || []);
  return pendingChanges.filter(change =>
    units.some(item => item.serialNumber === change.serialNumber && manualNextStatuses(item.status, item.onChallan).includes(change.newStatus))
  );
}

const statusOptions: { value: ServiceStatus, label: string, color: string }[] = [
  { value: "in_for_service", label: "In for Service", color: "bg-blue-600" },
  { value: "gone_for_service", label: "Gone for Service", color: "bg-yellow-600" },
  { value: "in_house_repair", label: "In House Repair", color: "bg-purple-600" },
  { value: "back_from_service", label: "Back from Service", color: "bg-emerald-600" },
  { value: "same_day_replacement", label: "Same Day Replacement", color: "bg-green-600" },
  { value: "rejected_for_service", label: "Rejected for Service", color: "bg-red-600" },
  { value: "closed", label: "Closed", color: "bg-gray-500" },
];

const serviceCenterStatusColors: Record<string, string> = {
  accepted: "bg-blue-600",
  under_repair: "bg-purple-600",
  awaiting_parts: "bg-yellow-600",
  ready_for_pickup: "bg-emerald-600",
  rejected: "bg-red-600",
};

const ImageViewer = ({ src, onClose }: { src: string, onClose: () => void }) => {
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [startDrag, setStartDrag] = useState({ x: 0, y: 0 });
  const handleWheel = (e: React.WheelEvent) => { e.preventDefault(); const newScale = scale + (e.deltaY > 0 ? -0.1 : 0.1); setScale(Math.min(Math.max(0.5, newScale), 5)); };
  const handleMouseDown = (e: React.MouseEvent) => { e.preventDefault(); setIsDragging(true); setStartDrag({ x: e.clientX - position.x, y: e.clientY - position.y }); };
  const handleMouseMove = (e: React.MouseEvent) => { if (!isDragging) return; setPosition({ x: e.clientX - startDrag.x, y: e.clientY - startDrag.y }); };
  useEffect(() => { const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { onClose(); } }; document.addEventListener('keydown', handleKeyDown); return () => { document.removeEventListener('keydown', handleKeyDown); }; }, [onClose]);
  const handleMouseUpOrLeave = () => setIsDragging(false);
  const resetTransform = () => { setScale(1); setPosition({ x: 0, y: 0 }); };
  return (
    <div className="fixed inset-0 bg-black bg-opacity-80 flex items-center justify-center p-4 z-[60] cursor-grab" onClick={onClose} onMouseMove={handleMouseMove} onMouseUp={handleMouseUpOrLeave} onMouseLeave={handleMouseUpOrLeave}>
      <div className="absolute top-4 right-4 flex items-center gap-2 z-[70]">
        <Button onClick={(e) => { e.stopPropagation(); setScale(s => Math.min(s + 0.2, 5)); }} variant="outline" size="icon" className="bg-gray-800 text-white border-gray-600 hover:bg-gray-700"><ZoomIn className="h-4 w-4" /></Button>
        <Button onClick={(e) => { e.stopPropagation(); setScale(s => Math.max(s - 0.2, 0.5)); }} variant="outline" size="icon" className="bg-gray-800 text-white border-gray-600 hover:bg-gray-700"><ZoomOut className="h-4 w-4" /></Button>
        <Button onClick={(e) => { e.stopPropagation(); resetTransform(); }} variant="outline" size="icon" className="bg-gray-800 text-white border-gray-600 hover:bg-gray-700"><RotateCcw className="h-4 w-4" /></Button>
        <Button onClick={onClose} variant="ghost" size="icon" className="text-white hover:bg-gray-700"><X className="h-5 w-5" /></Button>
      </div>
      <div className="relative overflow-hidden" onClick={(e) => e.stopPropagation()} onWheel={handleWheel}><img src={src} alt="Bill" className="max-w-full max-h-[90vh] object-contain rounded-lg transition-transform duration-100" style={{ transform: `scale(${scale}) translate(${position.x}px, ${position.y}px)`, cursor: isDragging ? 'grabbing' : 'grab' }} onMouseDown={handleMouseDown} /></div>
    </div>
  );
};

export function ServiceDetailsModal({ service: listedService, onClose, onStatusUpdate, firmDetails }: ServiceDetailsModalProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const writeGate = useWriteGate();
  // The RMA as the server has it now. The row from the list can be out of date, for example after a unit
  // was received on the Transport Challans tab; it is shown only until this arrives, or if it cannot be loaded.
  const [freshService, setFreshService] = useState<ServiceRequest | null>(null);
  const service = freshService && freshService.id === listedService.id ? freshService : listedService;
  const serviceId = listedService.id;
  // Bumped to load the RMA again after a change that leaves this screen open.
  const [reloadCount, setReloadCount] = useState(0);
  const reloadService = useCallback(() => setReloadCount(count => count + 1), []);
  const [showImageViewer, setShowImageViewer] = useState(false);
  const [showDetailsModal, setShowDetailsModal] = useState<{ item: ServicedItem, newStatus: ServiceStatus, productId: string } | null>(null);
  const [editingStatusUpdate, setEditingStatusUpdate] = useState<StatusUpdate | null>(null);
  const [pickedChanges, setPendingChanges] = useState<PendingChange[]>([]);

  const [awaitingOtpFor, setAwaitingOtpFor] = useState<PendingChange[] | null>(null);
  const [otpValue, setOtpValue] = useState("");
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [isResending, setIsResending] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMode, setPaymentMode] = useState("cash");
  const [paymentReference, setPaymentReference] = useState("");
  const [recordingPayment, setRecordingPayment] = useState(false);
  const [showRecordPayment, setShowRecordPayment] = useState(false);
  const [historySearchTerm, setHistorySearchTerm] = useState("");
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Set<string>>(new Set());
  const [expandedServiceCenterHistoryIds, setExpandedServiceCenterHistoryIds] = useState<Set<string>>(new Set());
  // The unit whose last status is being undone (or which is being reopened), while the reason is typed.
  const [undoTarget, setUndoTarget] = useState<{ key: string, serialNumber: string, isReopen: boolean, status: string } | null>(null);
  const [undoReason, setUndoReason] = useState("");
  const [isUndoing, setIsUndoing] = useState(false);
  // One thing at a time: while a save, an OTP or an undo is on its way, nothing else on the units can be changed.
  const busy = isSendingOtp || isVerifyingOtp || isUndoing;
  // An entry is not corrected while the customer's OTP is awaited: the amounts being confirmed would change.
  const entryEditingHeld = busy || !!awaitingOtpFor;
  // History entries can be corrected by this user at all (not on a plan that is view only).
  const entryEditorRole = writeGate().disabled ? undefined : user?.role;
  // An entry was corrected while this screen stayed open. The dashboard closes the screen when it is told of a
  // change, so it is told when the screen closes.
  const listOutOfDate = useRef(false);
  const closeScreen = () => {
    if (listOutOfDate.current) onStatusUpdate();
    onClose();
  };

  useEffect(() => {
    const controller = new AbortController();
    const loadService = async () => {
      try {
        const response = await fetch(`/api/employee/service-requests/${serviceId}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`The service request could not be loaded (${response.status}).`);
        const data: ServiceRequest = await response.json();
        if (controller.signal.aborted || !data || data.id !== serviceId || !Array.isArray(data.servicedProducts)) return;
        setFreshService(data);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Could not refresh the service request", error);
        // After a change the amounts on this screen would be the old ones without anyone knowing.
        if (reloadCount > 0) toast({ title: "Could not load the latest details", description: "The change is saved, but this screen shows the old amounts. Close it and open it again.", variant: "destructive" });
      }
    };
    loadService();
    // A late answer is dropped when the screen closes or a newer load has started.
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceId, reloadCount]);

  // A change picked from the out-of-date row does not count once the fresh row no longer offers it.
  const pendingChanges = useMemo(() => pendingChangesStillOffered(service, pickedChanges), [service, pickedChanges]);

  const collectible = useMemo(
    () => (service as any).collectible || getCollectibleBreakdown(service),
    [service]
  );

  const handleExportRmaExcel = () => {
    try {
      const exportPayload = {
        ...service,
        collectible,
      } as ServiceRequest;
      const count = exportSingleServiceRequestToXlsx(exportPayload);
      toast({
        title: "Export ready",
        description: `Exported RMA ${service.rmaCode} with ${count} item${count === 1 ? "" : "s"}.`,
      });
    } catch (error: any) {
      toast({
        title: "Export failed",
        description: error?.message || "Could not generate Excel file.",
        variant: "destructive",
      });
    }
  };

  const currentStatusInfo = statusOptions.find((s) => s.value === service.status);
  const companyId = service.servicedProducts?.[0]?.companyId || null;

  const sortedStatusUpdates = useMemo(() => {
    if (!service.statusUpdates) return [];
    return [...service.statusUpdates].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [service.statusUpdates]);

  const getHistoryEntryKey = (update: StatusUpdate, index: number) =>
    String(update.id || `${update.status}-${update.updatedAt}-${index}`);

  const reachedStatuses = useMemo(() => reachedLiveStatuses(service.statusUpdates), [service.statusUpdates]);

  const sortedServiceCenterStatusUpdates = useMemo(() => {
    if (!service.serviceCenterStatusUpdates) return [];
    return [...service.serviceCenterStatusUpdates].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [service.serviceCenterStatusUpdates]);

  const filteredStatusUpdates = useMemo(() => {
    const query = historySearchTerm.trim().toLowerCase();
    if (!query) return sortedStatusUpdates;
    return sortedStatusUpdates.filter((update) => {
      const statusInfo = statusOptions.find((s) => s.value === update.status);
      const haystack = [
        update.status,
        statusInfo?.label,
        update.updatedBy,
        update.editedBy,
        new Date(update.updatedAt).toLocaleString(),
        getHistoryItemLabel(update.details),
        flattenValueForSearch(update.details),
        // The words on the screen too, e.g. "Hand carry".
        historyDetailRows(update.details).map((detail) => `${detail.label} ${detail.text}`).join(" "),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [sortedStatusUpdates, historySearchTerm]);

  const filteredServiceCenterStatusUpdates = useMemo(() => {
    const query = historySearchTerm.trim().toLowerCase();
    if (!query) return sortedServiceCenterStatusUpdates;
    return sortedServiceCenterStatusUpdates.filter((update) => {
      const haystack = [
        update.status,
        update.updatedBy,
        new Date(update.updatedAt).toLocaleString(),
        getHistoryItemLabel(update.details),
        flattenValueForSearch(update.details),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [sortedServiceCenterStatusUpdates, historySearchTerm]);

  const toggleHistoryExpanded = (key: string) => {
    setExpandedHistoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleServiceCenterHistoryExpanded = (key: string) => {
    setExpandedServiceCenterHistoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDetailsSubmit = (details: Record<string, any>) => {
    if (showDetailsModal) {
      const change: PendingChange = {
        serialNumber: showDetailsModal.item.serialNumber,
        newStatus: showDetailsModal.newStatus,
        details
      };
      // The form may have been opened from the out-of-date row.
      if (pendingChangesStillOffered(service, [change]).length === 0) {
        toast({ title: "Service request has changed", description: `${change.serialNumber} was updated while this form was open. Check its status and pick the new status again.`, variant: "destructive" });
        setShowDetailsModal(null);
        return;
      }
      // One pending change per unit: a new pick replaces the earlier one.
      setPendingChanges(prev => [...prev.filter(c => c.serialNumber !== change.serialNumber), change]);
      setShowDetailsModal(null);
    }
  };

  // Stable, so the details form does not see a new onClose on every render of this screen.
  const closeDetailsForm = useCallback(() => setShowDetailsModal(null), []);

  // "Edit" on a line of the bill in the closing form: opens that history entry on top of the form.
  const openEntryEditor = (updateId: string) => {
    const entry = (service.statusUpdates || []).find(update => update.id === updateId);
    if (entry) setEditingStatusUpdate(entry);
  };

  const closeEntryEditor = useCallback(() => setEditingStatusUpdate(null), []);

  // Only the RMA is loaded again: this screen, its pending changes and a closing form below the editor stay as they are.
  const handleEntrySaved = () => {
    const note = pendingCloseNote(pendingChanges, editingStatusUpdate?.details?.item);
    if (note) toast({ title: "Check the pending change", description: note });
    listOutOfDate.current = true;
    closeEntryEditor();
    reloadService();
  };

  const removePendingChange = (serialNumber: string) => {
    setPendingChanges(prev => prev.filter(c => c.serialNumber !== serialNumber));
  };

  // Asks the server whether these changes would be accepted. Nothing is saved and no OTP is used.
  const checkPendingChanges = async (changes: PendingChange[]): Promise<boolean> => {
    try {
      const response = await fetch(`/api/employee/service-requests/${service.id}/batch-status-update`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: changes, checkOnly: true })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "These status changes cannot be saved.");
      return true;
    } catch (error: any) {
      toast({ title: "Cannot save these changes", description: error.message, variant: "destructive" });
      return false;
    }
  };

  const closeUndo = () => {
    setUndoTarget(null);
    setUndoReason("");
  };

  const handleUndoStatus = async () => {
    if (!undoTarget) return;
    if (isSendingOtp || isVerifyingOtp || awaitingOtpFor) return;
    const reason = undoReason.trim();
    if (!reason) {
      toast({ title: "Reason needed", description: "Type the reason before you continue.", variant: "destructive" });
      return;
    }
    setIsUndoing(true);
    try {
      const response = await fetch(`/api/employee/service-requests/${service.id}/items/${encodeURIComponent(undoTarget.serialNumber)}/undo-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, expectedStatus: undoTarget.status })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || (undoTarget.isReopen ? "The unit could not be reopened." : "The status could not be undone."));

      toast({ title: "Success", description: result.message || (undoTarget.isReopen ? "Unit reopened." : "Status undone.") });
      closeUndo();
      onStatusUpdate();
      onClose();
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setIsUndoing(false);
    }
  };

  const handleRecordPayment = async () => {
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast({ title: "Invalid amount", description: "Enter a payment amount greater than zero.", variant: "destructive" });
      return;
    }
    setRecordingPayment(true);
    try {
      const res = await fetch(`/api/employee/service-requests/${service.id}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          paymentMode,
          paymentReference: paymentReference.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to record payment");
      toast({ title: "Payment recorded", description: `₹${amount.toFixed(2)} collected via ${paymentMode}.` });
      setPaymentAmount("");
      setPaymentReference("");
      onStatusUpdate();
      reloadService();
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    } finally {
      setRecordingPayment(false);
    }
  };

  const handleResendNotification = async (targetStatus?: string) => {
    setIsResending(true);
    try {
      const response = await fetch(`/api/employee/service-requests/${service.id}/resend-notification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(targetStatus ? { targetStatus } : {})
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to resend notification.");
      
      toast({ title: "Success", description: "WhatsApp notification resent successfully." });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setIsResending(false);
    }
  };

  const handleBatchUpdate = async () => {
    if (busy) return;
    setOtpError(null);

    if (awaitingOtpFor) {
      if (otpValue.length < 6) {
        setOtpError("Please enter the 6-digit OTP.");
        return;
      }
      setIsVerifyingOtp(true);
      try {
        const response = await fetch(`/api/employee/service-requests/${service.id}/batch-status-update`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ updates: awaitingOtpFor, otp: otpValue })
        });

        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Failed to update statuses.");

        toast({ title: "Success", description: "All status changes have been saved." });
        onStatusUpdate();
        onClose();
      } catch (error: any) {
        setOtpError(error.message);
        toast({ title: "Error", description: error.message, variant: "destructive" });
      } finally {
        setIsVerifyingOtp(false);
      }
      return;
    }

    if (pendingChanges.length === 0) return;

    // Check with the server first, so the customer is not sent an OTP for a change that would be refused.
    setIsSendingOtp(true);
    const accepted = await checkPendingChanges(pendingChanges);
    if (!accepted) {
      setIsSendingOtp(false);
      return;
    }

    const terminalChanges = pendingChanges.filter(change => OTP_TERMINAL_STATUSES.includes(change.newStatus));

    if (terminalChanges.length > 0) {
      setIsSendingOtp(true);
      try {
        const serialNumbers = terminalChanges.map(c => c.serialNumber).sort();
        const response = await fetch(`/api/employee/service-requests/${service.id}/send-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serialNumbers })
        });

        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Failed to send OTP.");

        toast({ title: "OTP Sent", description: "An OTP has been sent to the customer's phone." });
        setAwaitingOtpFor(pendingChanges);
      } catch (error: any) {
        toast({ title: "Error Sending OTP", description: error.message, variant: "destructive" });
      } finally {
        setIsSendingOtp(false);
      }
    } else {
      setIsSendingOtp(true);
      try {
        const response = await fetch(`/api/employee/service-requests/${service.id}/batch-status-update`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ updates: pendingChanges })
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(error.error || "Failed to update statuses.");
        }
        toast({ title: "Success", description: "All status changes have been saved." });
        onStatusUpdate();
        onClose();
      } catch (error: any) {
        toast({ title: "Error", description: error.message, variant: "destructive" });
      } finally {
        setIsSendingOtp(false);
      }
    }
  };

  return (
    <>
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={closeScreen}>
        <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
          <CardHeader>
            <div className="flex justify-between items-start">
              <div className="flex flex-col gap-2">
                <div className="flex flex-col md:flex-row md:items-center gap-4">
                  <CardTitle className="text-white text-xl">Service Request Details</CardTitle>

                  <Button
                    variant="outline"
                    size="sm"
                    className="border-emerald-600 text-emerald-400 hover:bg-emerald-900/20 gap-2 h-8"
                    onClick={handleExportRmaExcel}
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    Export Excel
                  </Button>
                  
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="sm" className="bg-blue-600 hover:bg-blue-700 text-white border-blue-500 gap-2 h-8" disabled={isResending}>
                        {isResending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                        Resend Notification
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="bg-gray-800 border-gray-700 text-white w-56">
                      <DropdownMenuItem onClick={() => handleResendNotification()} className="hover:bg-gray-700 cursor-pointer">
                        Latest Status Update
                      </DropdownMenuItem>
                      <Separator className="bg-gray-700 my-1" />
                      {statusOptions.map((option) => (
                        <DropdownMenuItem 
                          key={option.value}
                          onClick={() => handleResendNotification(option.value)}
                          disabled={!reachedStatuses.has(option.value)}
                          className="hover:bg-gray-700 cursor-pointer data-[disabled]:opacity-50"
                        >
                          {option.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <CardDescription className="text-gray-400">RMA Code: {service.rmaCode}</CardDescription>
              </div>
              <Button variant="ghost" size="sm" onClick={closeScreen} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-gray-700 p-4 rounded-lg">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-lg font-medium text-white">Overall Status</h3>
                  <Badge className={`${currentStatusInfo?.color} text-white`}>{currentStatusInfo?.label}</Badge>
                </div>
              </div>
              <div className="bg-gray-700 p-4 rounded-lg">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-lg font-medium text-white">Service Type</h3>
                  <Badge className="bg-gray-600 text-white capitalize">
                    <Warehouse className="h-4 w-4 mr-2" />
                    'In-Store'
                  </Badge>
                </div>
              </div>
            </div>

            <div className="bg-amber-950/40 border border-amber-700/50 rounded-lg p-4 space-y-3">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                <h3 className="text-lg font-semibold text-amber-100">Amount to Collect from Customer</h3>
                <Badge className={`${collectible.balanceDue > 0 ? "bg-amber-600" : "bg-green-600"} text-white text-base px-3 py-1`}>
                  Balance: ₹{Number(collectible.balanceDue || 0).toFixed(2)}
                </Badge>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                <div><p className="text-amber-200/70">Service Charge</p><p className="text-white font-semibold">₹{Number(collectible.serviceCharge || 0).toFixed(2)}</p></div>
                <div><p className="text-amber-200/70">Courier Charge</p><p className="text-white font-semibold">₹{Number(collectible.courierCharge || 0).toFixed(2)}</p></div>
                <div><p className="text-amber-200/70">Total Due</p><p className="text-white font-semibold">₹{Number(collectible.amountDue || 0).toFixed(2)}</p></div>
                <div><p className="text-amber-200/70">Collected</p><p className="text-green-400 font-semibold">₹{Number(collectible.amountCollected || 0).toFixed(2)}</p></div>
              </div>
              {Number(collectible.companyBorne) > 0 && (
                <p className="text-sm text-amber-100/80">Borne by company: ₹{Number(collectible.companyBorne).toFixed(2)}</p>
              )}
              {(collectible.docketOutbound?.length > 0 || collectible.returnDetails?.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-amber-100/80">
                  {collectible.docketOutbound?.filter((d: any) => d.docketNumber || d.courierName).map((d: any, i: number) => (
                    <p key={`out-${i}`}>Outbound {d.serial ? `(${d.serial})` : ""}: {d.courierName || "-"} / Docket {d.docketNumber || "-"}</p>
                  ))}
                  {collectible.returnDetails?.map((d: any, i: number) => (
                    <p key={`in-${i}`}>
                      Return {d.serial ? `(${d.serial})` : ""}: courier ₹{Number(d.inboundCourierCharge || 0).toFixed(2)}
                      {d.serviceChargeOnReturn ? ` + service ₹${Number(d.serviceChargeOnReturn).toFixed(2)}` : ""}
                      {d.inboundDocketNumber ? ` / Docket ${d.inboundDocketNumber}` : ""}
                    </p>
                  ))}
                </div>
              )}
              <div className="pt-2 border-t border-amber-800/40 space-y-3">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full justify-between border-amber-700/50 text-amber-100 hover:bg-amber-950/40"
                  onClick={() => setShowRecordPayment((v) => !v)}
                >
                  <span>{showRecordPayment ? "Hide Payment Form" : "Record Payment"}</span>
                  {showRecordPayment ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </Button>
                {showRecordPayment && (
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                    <div className="space-y-1">
                      <Label className="text-amber-100">Collect Amount</Label>
                      <Input type="number" min="0" step="0.01" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} className="bg-gray-800 border-gray-600 text-white" placeholder={String(collectible.balanceDue || 0)} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-amber-100">Payment Mode</Label>
                      <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className="w-full h-10 rounded-md bg-gray-800 border border-gray-600 text-white px-3">
                        <option value="cash">Cash</option>
                        <option value="upi">UPI</option>
                        <option value="card">Card</option>
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="cheque">Cheque</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-amber-100">Reference</Label>
                      <Input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} className="bg-gray-800 border-gray-600 text-white" placeholder="UPI / txn id" />
                    </div>
                    <div className="flex items-end">
                      <Button onClick={handleRecordPayment} disabled={recordingPayment} className="w-full bg-green-600 hover:bg-green-700">
                        {recordingPayment ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                        Save Payment
                      </Button>
                    </div>
                  </div>
                )}
              </div>
              {Array.isArray((service as any).payments) && (service as any).payments.length > 0 && (
                <div className="space-y-1 text-xs text-gray-300">
                  <p className="font-semibold text-white">Payment history</p>
                  {(service as any).payments.map((p: any, i: number) => (
                    <p key={i}>
                      {new Date(p.collectedAt).toLocaleString()} — ₹{Number(p.amount).toFixed(2)} via {String(p.paymentMode || "").replace(/_/g, " ")}
                      {p.paymentReference ? ` (${p.paymentReference})` : ""}
                      {p.collectedByName ? `, collected by ${p.collectedByName}` : ""}
                    </p>
                  ))}
                </div>
              )}
            </div>

            {service.requesterInfo && (
              <div>
                <h3 className="text-lg font-medium text-white mb-4">Requester Information</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="flex items-center gap-2 text-gray-300">
                    {service.requesterInfo.type === 'dealer' ? <Building className="h-4 w-4 text-red-500" /> : <User className="h-4 w-4 text-red-500" />}
                    <div><p className="text-sm text-gray-400">{service.requesterInfo.type === 'dealer' ? 'Dealer Name' : 'Customer Name'}</p><p className="font-medium">{service.requesterInfo.name}</p></div>
                  </div>
                  <div className="flex items-center gap-2 text-gray-300"><Phone className="h-4 w-4 text-red-500" /><div><p className="text-sm text-gray-400">Phone</p><p className="font-medium">{service.requesterInfo.phone}</p></div></div>
                  <div className="flex items-start gap-2 text-gray-300 md:col-span-2"><MapPin className="h-4 w-4 text-red-500 mt-1" /><div><p className="text-sm text-gray-400">Address</p><p className="font-medium">{service.requesterInfo.address}</p></div></div>
                </div>
              </div>
            )}
            <Separator className="bg-gray-600" />

            <div>
              <h3 className="text-lg font-medium text-white mb-4">Products Serviced</h3>
              <div className="space-y-4">
                {service.servicedProducts.map((product, index) => (
                  <div key={index} className="bg-gray-700/50 p-4 rounded-lg border border-gray-600">
                    <p className="font-semibold text-white">{product.productName} - {product.model || product.modelNo}</p>
                    <p className="text-sm text-gray-400 mb-3">{product.companyName} (Qty: {product.quantity})</p>

                    {product.items.map((item, itemIndex) => {
                      const pendingChange = pendingChanges.find(c => c.serialNumber === item.serialNumber);
                      const displayStatus = pendingChange ? pendingChange.newStatus : item.status;
                      const itemStatusInfo = statusOptions.find(s => s.value === displayStatus);
                      const scStatusColor = serviceCenterStatusColors[item.serviceCenterStatus || ''] || 'bg-gray-500';
                      const storedStatusInfo = statusOptions.find(s => s.value === item.status);
                      const isFinal = isTerminalStatus(item.status);
                      // What may follow the stored status. A unit on a transport challan can only be replaced from here.
                      const nextStatuses = manualNextStatuses(item.status, item.onChallan);
                      const nextStatusOptions = statusOptions.filter(s => nextStatuses.includes(s.value));
                      const showPicker = nextStatusOptions.length > 0;
                      const unitKey = `${index}-${itemIndex}`;
                      // Undo for a status that is not final, Reopen (not for employees) for one that is.
                      const canUndo = canUndoUnit(item, user?.role, { hasPendingChange: !!pendingChange, awaitingOtp: !!awaitingOtpFor });
                      const repairEntry = currentRepairEntry(item, service.statusUpdates, entryEditorRole);
                      // The panel closes if the unit's status changed under it (fresh data arrived), so a click meant as Undo never reopens.
                      const isUndoOpen = canUndo && undoTarget?.key === unitKey && undoTarget.status === item.status;

                      return (
                        <div key={itemIndex} className="space-y-2 border-t border-gray-600 pt-3 mt-3">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-x-4 gap-y-2 text-sm">
                            <div>
                              <p className="text-gray-400">Serial Number</p>
                              <Badge variant="outline" className="text-gray-300 border-gray-500">{item.serialNumber || 'N/A'}</Badge>
                            </div>
                            <div>
                              <p className="text-gray-400">Firm Status</p>
                              <div className="flex items-center gap-2 flex-wrap">
                                <Badge className={`${itemStatusInfo?.color} text-white`}>{itemStatusInfo?.label} {pendingChange && '(Pending)'}</Badge>
                                {pendingChange && !awaitingOtpFor && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    className="text-xs text-red-400 hover:text-red-300 underline disabled:opacity-50 disabled:cursor-not-allowed"
                                    onClick={() => removePendingChange(item.serialNumber)}
                                    title="Remove this pending change"
                                  >
                                    Remove
                                  </button>
                                )}
                              </div>
                            </div>
                            {item.serviceCenterStatus && (
                              <div>
                                <p className="text-gray-400">Service Center Status</p>
                                <Badge className={`${scStatusColor} text-white capitalize`}>
                                  {item.serviceCenterStatus.replace(/_/g, ' ')}
                                </Badge>
                              </div>
                            )}
                            <div>
                              <p className="text-gray-400">Warranty</p>
                              <div className="flex items-center gap-1 flex-wrap">
                                <Badge variant={item.inWarranty ? "default" : "secondary"}>{item.inWarranty ? "In Warranty" : "Out of Warranty"}</Badge>
                                {isFlagSet(item.waterDamage) && <Badge className="bg-orange-600 text-white">Water damage</Badge>}
                                {isFlagSet(item.physicalDamage) && <Badge className="bg-orange-600 text-white">Physical damage</Badge>}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-start gap-2 text-gray-300 leading-relaxed pt-2">
                            <AlertCircle className="h-4 w-4 text-red-500 mt-1 flex-shrink-0" />
                            <p>{item.problemDescription || 'No description provided.'}</p>
                          </div>
                          {item.serviceCharge > 0 && (
                            <div className="flex items-center gap-2 text-yellow-400 pt-2">
                              <p className="font-semibold">Item Service Charge: Rs. {item.serviceCharge.toFixed(2)}</p>
                            </div>
                          )}
                          {(showPicker || canUndo || repairEntry) && (
                            <div className="flex flex-wrap items-center gap-4 pt-2">
                              {showPicker && (
                                <div className="flex-1">
                                  <Select
                                    value={displayStatus}
                                    disabled={!!awaitingOtpFor || busy}
                                    onValueChange={(value: ServiceStatus) => {
                                      // Picking the stored status again only takes back a pending change.
                                      if (value === item.status) { removePendingChange(item.serialNumber); return; }
                                      setShowDetailsModal({ item, newStatus: value, productId: product.productId });
                                    }}
                                  >
                                    <SelectTrigger className="bg-gray-600 border-gray-500 text-white"><SelectValue /></SelectTrigger>
                                    <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                      <SelectItem value={item.status}>{storedStatusInfo?.label || item.status} (current)</SelectItem>
                                      {nextStatusOptions.map((status) => (<SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>))}
                                    </SelectContent>
                                  </Select>
                                </div>
                              )}
                              {repairEntry && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={entryEditingHeld}
                                  className="border-purple-500 text-purple-200 hover:bg-purple-900/30 bg-transparent gap-2"
                                  onClick={() => setEditingStatusUpdate(repairEntry)}
                                  title="Add the parts, the charges or damage found"
                                >
                                  <Wrench className="h-3.5 w-3.5" />
                                  Update repair
                                </Button>
                              )}
                              {canUndo && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busy}
                                  className="border-gray-500 text-gray-200 hover:bg-gray-600 bg-transparent gap-2"
                                  onClick={() => {
                                    if (isUndoOpen) { closeUndo(); return; }
                                    setUndoReason("");
                                    setUndoTarget({ key: unitKey, serialNumber: item.serialNumber, isReopen: isFinal, status: item.status });
                                  }}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  {isFinal ? "Reopen" : "Undo last status"}
                                </Button>
                              )}
                            </div>
                          )}
                          {item.onChallan && (
                            <div className="flex items-start gap-2 text-xs text-amber-300 pt-1">
                              <AlertTriangle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
                              {item.status === 'same_day_replacement' ? (
                                <p>The faulty unit is on transport challan {item.onChallan.challanNumber}{item.onChallan.sent ? "" : ", not sent yet"}.</p>
                              ) : isFinal ? (
                                <p>Still listed on transport challan {item.onChallan.challanNumber}.</p>
                              ) : (
                                <p>
                                  {item.onChallan.sent
                                    ? `Out on transport challan ${item.onChallan.challanNumber}. Receive it on the challan first, then update it here.`
                                    : `On transport challan ${item.onChallan.challanNumber}, not sent yet. Send the challan or remove the unit from it first.`}
                                  {showPicker && <span className="text-gray-400"> Until then, only Same Day Replacement can be chosen here.</span>}
                                </p>
                              )}
                            </div>
                          )}
                          {isUndoOpen && undoTarget && (
                            <div className="bg-gray-800 border border-gray-600 rounded-lg p-3 space-y-2">
                              <p className="text-sm text-gray-200">
                                {undoTarget.isReopen
                                  ? `Reopen ${item.serialNumber}? It is ${storedStatusInfo?.label || item.status} now and goes back to the status it had before.`
                                  : `Undo the last status of ${item.serialNumber}? It is ${storedStatusInfo?.label || item.status} now and goes back to the status it had before.`}
                              </p>
                              {pendingChanges.length > 0 && (
                                <p className="text-xs text-amber-300">The pending changes on other units are not saved yet and will be lost. Save them first if you need them.</p>
                              )}
                              <div className="space-y-1">
                                <Label className="text-gray-300 text-xs">Reason (required)</Label>
                                <Input
                                  value={undoReason}
                                  onChange={(e) => setUndoReason(e.target.value)}
                                  maxLength={500}
                                  autoFocus
                                  disabled={isUndoing}
                                  placeholder="Why is this being taken back?"
                                  className="bg-gray-700 border-gray-600 text-white"
                                />
                              </div>
                              <div className="flex justify-end gap-2">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={closeUndo}
                                  disabled={isUndoing}
                                  className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"
                                >
                                  Cancel
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={handleUndoStatus}
                                  disabled={busy || undoReason.trim() === ""}
                                  className="bg-red-600 hover:bg-red-700"
                                >
                                  {isUndoing ? <Loader2 className="h-4 w-4 animate-spin" /> : (undoTarget.isReopen ? "Reopen" : "Undo last status")}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            {(service.billImage || service.billReferenceNo || service.overallServiceCharge || service.rmaSlipUrl || service.finalChallanUrl) && (
              <><Separator className="bg-gray-600" /><div><h3 className="text-lg font-medium text-white mb-4">Attachments & Charges</h3><div className="bg-gray-700 p-4 rounded-lg space-y-4">
                {service.billReferenceNo && (<div className="flex items-center gap-2 text-gray-300"><FileText className="h-4 w-4 text-red-500" /><div><p className="text-sm text-gray-400">Bill Reference No.</p><p className="font-medium">{service.billReferenceNo}</p></div></div>)}
                {service.overallServiceCharge && service.overallServiceCharge > 0 && (<div className="flex items-center gap-2 text-gray-300"><FileText className="h-4 w-4 text-red-500" /><div><p className="text-sm text-gray-400">Overall Service Charge</p><p className="font-medium">Rs. {service.overallServiceCharge.toFixed(2)}</p></div></div>)}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {service.billImage && (<Button asChild variant="outline" className="border-gray-600 text-white hover:bg-gray-600 bg-transparent w-full"><a href={service.billImage} target="_blank" rel="noopener noreferrer"><FileImage className="h-4 w-4 mr-2" />View Uploaded Bill</a></Button>)}
                  {service.rmaSlipUrl && (<Button asChild variant="outline" className="border-gray-600 text-white hover:bg-gray-600 bg-transparent w-full"><a href={service.rmaSlipUrl} target="_blank" rel="noopener noreferrer"><Printer className="h-4 w-4 mr-2" />View RMA Slip</a></Button>)}
                  {service.finalChallanUrl && (<Button asChild variant="outline" className="border-gray-600 text-white hover:bg-gray-600 bg-transparent w-full"><a href={service.finalChallanUrl} target="_blank" rel="noopener noreferrer"><Printer className="h-4 w-4 mr-2" />View Final Challan</a></Button>)}
                </div>
              </div></div></>
            )}
            <Separator className="bg-gray-600" />
            <div>
              <h3 className="text-lg font-medium text-white mb-4 flex items-center"><History className="h-5 w-5 mr-2 text-red-500" />Timeline</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex items-center gap-2"><User className="h-4 w-4 text-red-500 flex-shrink-0" /><div><p className="text-sm text-gray-400">Created By</p><p className="font-medium text-white">{service.createdBy}</p><p className="text-xs text-gray-500">{new Date(service.createdAt).toLocaleString()}</p></div></div>
                <div className="flex items-center gap-2"><Calendar className="h-4 w-4 text-red-500 flex-shrink-0" /><div><p className="text-sm text-gray-400">Last Updated</p><p className="font-medium text-white">{new Date(service.updatedAt).toLocaleString()}</p></div></div>
              </div>
            </div>
            <Separator className="bg-gray-600" />
            <div>
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-4">
                <h3 className="text-lg font-medium text-white flex items-center"><History className="h-5 w-5 mr-2 text-red-500" />Firm Status History</h3>
                <div className="relative w-full md:w-80">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <Input
                    value={historySearchTerm}
                    onChange={(e) => setHistorySearchTerm(e.target.value)}
                    placeholder="Search by serial, status, notes..."
                    className="pl-9 bg-gray-700 border-gray-600 text-white"
                  />
                </div>
              </div>
              <p className="text-xs text-gray-400 mb-3">
                Showing {filteredStatusUpdates.length} of {sortedStatusUpdates.length} update{sortedStatusUpdates.length === 1 ? "" : "s"}
                {historySearchTerm.trim() ? " matching your search" : ""}. Click a row to expand details.
              </p>
              <div className="space-y-3">
                {filteredStatusUpdates.length === 0 ? (
                  <p className="text-sm text-gray-400 bg-gray-700/60 rounded-lg p-4">No status history matches this search.</p>
                ) : filteredStatusUpdates.map((update, index) => {
                  const statusInfo = statusOptions.find(s => s.value === update.status);
                  const isInformationUpdate = update.status === 'informationUpdated';
                  const isTerminal = ["closed"].includes(update.status);
                  const approval = service.digitalApproval;
                  const isApprovedEvent = isTerminal && approval && new Date(approval.approvedAt).getTime() === new Date(update.updatedAt).getTime();
                  const displayDetails = buildDisplayDetails(update.details);
                  const entryKey = getHistoryEntryKey(update, index);
                  const isExpanded = expandedHistoryIds.has(entryKey);
                  const itemLabel = getHistoryItemLabel(update.details);

                  return (
                    <div key={entryKey} className="flex items-start gap-4">
                      <div className="flex flex-col items-center">
                        <div className={`w-8 h-8 rounded-full ${isInformationUpdate ? 'bg-gray-500' : (statusInfo?.color || 'bg-gray-500')} flex items-center justify-center text-white font-bold`}>{filteredStatusUpdates.length - index}</div>
                        {index < filteredStatusUpdates.length - 1 && <div className="w-0.5 h-10 bg-gray-600"></div>}
                      </div>
                      <div className="bg-gray-700 rounded-lg flex-1 overflow-hidden">
                        <div
                          role="button"
                          tabIndex={0}
                          aria-expanded={isExpanded}
                          className="w-full text-left p-3 hover:bg-gray-650 cursor-pointer"
                          onClick={() => toggleHistoryExpanded(entryKey)}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleHistoryExpanded(entryKey); }
                          }}
                        >
                          <div className="flex justify-between items-start gap-3">
                            <div className="min-w-0">
                              <p className="font-semibold text-white">{isInformationUpdate ? "Information Updated" : (statusInfo?.label || update.status)}</p>
                              <p className="text-xs text-gray-400 mt-0.5">
                                {itemLabel ? `Item: ${itemLabel} · ` : ""}
                                Updated by {update.updatedBy}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <p className="text-xs text-gray-400">{new Date(update.updatedAt).toLocaleString()}</p>
                              {canEditEntry(update, entryEditorRole) && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  disabled={entryEditingHeld}
                                  className="h-6 w-6 text-gray-400 hover:text-white hover:bg-gray-600"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingStatusUpdate(update);
                                  }}
                                  title="Edit Status Details"
                                >
                                  <Pencil className="h-3 w-3" />
                                </Button>
                              )}
                              {isExpanded ? <ChevronUp className="h-4 w-4 text-gray-300" /> : <ChevronDown className="h-4 w-4 text-gray-300" />}
                            </div>
                          </div>
                        </div>
                        {isExpanded && (
                          <div className="px-3 pb-3">
                            <p className="text-sm text-gray-300">Updated by: {update.updatedBy}</p>

                        {isApprovedEvent ? (
                          <div className="mt-2 pt-2 border-t border-gray-600">
                            <Badge className="bg-green-600 text-white">
                              <UserCheck className="h-4 w-4 mr-2" />
                              Digitally Approved by {approval.approvedBy} (OTP: {approval.otpUsed})
                            </Badge>
                          </div>
                        ) : (
                          <div className="text-xs text-gray-400 mt-2 space-y-1">
                            {typeof displayDetails === 'string' ? (
                              <p><strong className="text-gray-300">Note: </strong> {displayDetails}</p>
                            ) : (
                              historyDetailRows(update.details).map((detail, i) => (
                                detail.href ? (
                                  <p key={`${detail.key}-${i}`} className="flex items-center gap-2 mt-1">
                                    <strong className="text-gray-300">{detail.label}: </strong>
                                    <a
                                      href={detail.href}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-blue-400 hover:underline flex items-center bg-blue-900/30 px-2 py-0.5 rounded border border-blue-800"
                                    >
                                      <FileText className="h-3 w-3 mr-1" /> {detail.text} <ExternalLink className="h-3 w-3 ml-1" />
                                    </a>
                                  </p>
                                ) : (
                                  <p key={`${detail.key}-${i}`}>
                                    <strong className="text-gray-300">{detail.label}: </strong> {detail.text}
                                    {detail.fromStock && <span className="text-green-400"> (from Stock)</span>}
                                  </p>
                                )
                              ))
                            )}

                            {typeof displayDetails !== 'string' && typeof displayDetails?.changes === 'string' && displayDetails.changes.trim() !== '' && (
                              <p className="text-gray-300">{displayDetails.changes}</p>
                            )}

                            {typeof displayDetails !== 'string' && displayDetails?.changes && typeof displayDetails.changes === 'object' && (
                              Object.entries(displayDetails.changes).map(([key, value]: [string, any], i: number) => {
                                const displayName = value?.name || key.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase());
                                return (
                                  <p key={`change-${i}`}>
                                    <strong className="text-gray-300">{displayName}: </strong>
                                    {value?.from !== undefined ? (
                                      <>
                                        <span className="text-red-400 line-through"> {formatDetailValue(value.from)} </span> →
                                        <span className="text-green-400"> {formatDetailValue(value.to)}</span>
                                      </>
                                    ) : (
                                      <span className="text-gray-300">
                                        {Array.isArray(value) ? formatDetailValue(value) : Array.isArray(value?.changes) ? formatDetailValue(value.changes) : formatDetailValue(value)}
                                      </span>
                                    )}
                                  </p>
                                );
                              })
                            )}
                          </div>
                        )}
                        {update.editedBy && update.editedAt && (<p className="text-xs text-yellow-400 mt-2 pt-2 border-t border-gray-600 italic">Edited by {update.editedBy} on {new Date(update.editedAt).toLocaleString()}</p>)}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {service.serviceCenterStatusUpdates && service.serviceCenterStatusUpdates.length > 0 && (
              <>
                <Separator className="bg-gray-600" />
                <div>
                  <h3 className="text-lg font-medium text-white mb-4 flex items-center"><Wrench className="h-5 w-5 mr-2 text-red-500" />Service Center Status History</h3>
                  <p className="text-xs text-gray-400 mb-3">
                    Showing {filteredServiceCenterStatusUpdates.length} of {sortedServiceCenterStatusUpdates.length} update{sortedServiceCenterStatusUpdates.length === 1 ? "" : "s"}
                    {historySearchTerm.trim() ? " matching your search" : ""}.
                  </p>
                  <div className="space-y-3">
                    {filteredServiceCenterStatusUpdates.length === 0 ? (
                      <p className="text-sm text-gray-400 bg-gray-700/60 rounded-lg p-4">No service center history matches this search.</p>
                    ) : filteredServiceCenterStatusUpdates.map((update, index) => {
                      const statusColor = serviceCenterStatusColors[update.status] || 'bg-gray-500';
                      const entryKey = getHistoryEntryKey(update, index);
                      const isExpanded = expandedServiceCenterHistoryIds.has(entryKey);
                      const itemLabel = getHistoryItemLabel(update.details);
                      return (
                        <div key={entryKey} className="flex items-start gap-4">
                          <div className="flex flex-col items-center">
                            <div className={`w-8 h-8 rounded-full ${statusColor} flex items-center justify-center text-white font-bold`}>{filteredServiceCenterStatusUpdates.length - index}</div>
                            {index < filteredServiceCenterStatusUpdates.length - 1 && <div className="w-0.5 h-10 bg-gray-600"></div>}
                          </div>
                          <div className="bg-gray-700 rounded-lg flex-1 overflow-hidden">
                            <button
                              type="button"
                              className="w-full text-left p-3"
                              onClick={() => toggleServiceCenterHistoryExpanded(entryKey)}
                            >
                              <div className="flex justify-between items-start gap-3">
                                <div className="min-w-0">
                                  <p className="font-semibold text-white capitalize">{update.status.replace(/_/g, ' ')}</p>
                                  <p className="text-xs text-gray-400 mt-0.5">
                                    {itemLabel ? `Item: ${itemLabel} · ` : ""}
                                    Updated by {update.updatedBy}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <p className="text-xs text-gray-400">{new Date(update.updatedAt).toLocaleString()}</p>
                                  {isExpanded ? <ChevronUp className="h-4 w-4 text-gray-300" /> : <ChevronDown className="h-4 w-4 text-gray-300" />}
                                </div>
                              </div>
                            </button>
                            {isExpanded && (
                              <div className="px-3 pb-3">
                                <div className="text-xs text-gray-400 space-y-1">
                                  {Object.entries(update.details || {}).map(([key, value]) => {
                                    if (key === 'from' || key === 'to' || key === 'item') return null;
                                    return <p key={key}><strong className="capitalize text-gray-300">{key.replace(/([A-Z])/g, ' $1')}:</strong> {String(value)}</p>
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </>
            )}
          </CardContent>

          {(pendingChanges.length > 0 || awaitingOtpFor) && (
            <CardContent className="p-4 border-t border-gray-700 bg-gray-800 sticky bottom-0">
              {awaitingOtpFor ? (
                <div className="space-y-4">
                  <Alert variant="default" className="bg-gray-700 border-yellow-500/50">
                    <AlertTriangle className="h-4 w-4 text-yellow-400" />
                    <AlertTitle className="text-yellow-400">OTP Required</AlertTitle>
                    <AlertDescription className="text-gray-300">
                      An OTP has been sent to the customer. Please enter the 6-digit code to confirm the status change.
                    </AlertDescription>
                  </Alert>

                  <div className="flex flex-col md:flex-row items-center justify-between gap-4">
                    <div className="flex-1 w-full md:w-auto">
                      <InputOTP
                        maxLength={6}
                        value={otpValue}
                        onChange={(value) => setOtpValue(value)}
                      >
                        <InputOTPGroup className="w-full justify-between">
                          <InputOTPSlot index={0} className="flex-1 bg-gray-700 border-gray-600 text-white" />
                          <InputOTPSlot index={1} className="flex-1 bg-gray-700 border-gray-600 text-white" />
                          <InputOTPSlot index={2} className="flex-1 bg-gray-700 border-gray-600 text-white" />
                          <InputOTPSlot index={3} className="flex-1 bg-gray-700 border-gray-600 text-white" />
                          <InputOTPSlot index={4} className="flex-1 bg-gray-700 border-gray-600 text-white" />
                          <InputOTPSlot index={5} className="flex-1 bg-gray-700 border-gray-600 text-white" />
                        </InputOTPGroup>
                      </InputOTP>
                      {otpError && <p className="text-xs text-red-500 mt-2">{otpError}</p>}
                    </div>
                    <div className="flex w-full md:w-auto gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => { setAwaitingOtpFor(null); setOtpValue(""); setOtpError(null); }}
                        disabled={isVerifyingOtp}
                        className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"
                      >
                        Back
                      </Button>
                      <Button
                        onClick={handleBatchUpdate}
                        disabled={isVerifyingOtp || otpValue.length < 6}
                        className="bg-green-600 hover:bg-green-700 w-full md:w-auto"
                      >
                        {isVerifyingOtp ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify & Save"}
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex justify-between items-center">
                  <p className="text-sm font-medium text-white">{pendingChanges.length} pending change(s)</p>
                  <Button onClick={handleBatchUpdate} disabled={busy} className="bg-green-600 hover:bg-green-700">
                    {isSendingOtp ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save All Changes"}
                  </Button>
                </div>
              )}
            </CardContent>
          )}
        </Card>
      </div>
      {showImageViewer && service.billImage && (<ImageViewer src={service.billImage} onClose={() => setShowImageViewer(false)} />)}
      {showDetailsModal && (
        <StatusUpdateDetailsModal
          serviceId={service.id}
          serialNumber={showDetailsModal.item.serialNumber}
          newStatus={showDetailsModal.newStatus}
          productId={showDetailsModal.productId}
          statusUpdates={service.statusUpdates}
          excludedStockIds={stockIdsChosenElsewhere(pendingChanges, showDetailsModal.item.serialNumber)}
          waitingChanges={pendingChanges}
          unit={showDetailsModal.item}
          service={service}
          onEditEntry={entryEditorRole ? openEntryEditor : undefined}
          entryEditorOpen={editingStatusUpdate !== null}
          onClose={closeDetailsForm}
          companyId={companyId}
          onSubmit={handleDetailsSubmit}
        />
      )}
      {editingStatusUpdate && (
        <EditStatusUpdateModal
          serviceId={service.id}
          statusUpdate={editingStatusUpdate}
          onClose={closeEntryEditor}
          onSubmit={handleEntrySaved}
        />
      )}
    </>
  )
}