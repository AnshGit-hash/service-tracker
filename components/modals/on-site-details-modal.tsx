"use client"

import { useState } from "react"
import { useAuth } from "@/components/auth-provider"
import { ClosedTicketCorrectionDialog } from "@/components/modals/closed-ticket-correction-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useToast } from "@/hooks/use-toast"
import { AlertTriangle, Building2, ChevronDown, Edit, FileText, Loader2, MapPin, Phone, RefreshCw, Send, User, UserPlus, Wrench, Pause, Pencil } from "lucide-react"
import { VISIT_PHOTO_LABELS } from "@/lib/utils/on-site-visit"
import { OnSitePartsPanel } from "@/components/modals/on-site-parts-panel"
import { OnSiteDoaPanel } from "@/components/modals/on-site-doa-panel"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { activeDoa } from "@/lib/utils/on-site-doa"
import { summarizeCorrectionChanges, formatDetailValue } from "@/lib/utils/history-display"
import { getOnSiteEditableStatuses } from "@/lib/utils/on-site"
import { ISSUE_CATEGORIES, PRIORITIES, SERVICE_TYPES, TIME_SLOTS } from "@/lib/utils/on-site-ticket"
import { isFirmAdminRole } from "@/lib/auth/roles"

interface OnSiteDetailsModalProps {
    request: any
    onClose: () => void
    onEdit?: (request: any) => void
    onAssign?: (request: any) => void
    /** Firm staff only: send the ticket to an on-site service center (or take it back). */
    onAssignBranch?: (request: any) => void
    onClosure?: (request: any) => void
    /** Moves the ticket to another status (never "closed": that is `onClosure`). Going on hold asks for a reason. */
    onStatusChange?: (request: any, status: string) => void
    /** Called after the office prices a part, changes the warranty decision etc., so the caller can reload the ticket. */
    onChanged?: () => void
}

export const onSiteStatusColors: Record<string, string> = {
    open: "bg-blue-600",
    assigned: "bg-cyan-600",
    engineer_en_route: "bg-yellow-600",
    work_in_progress: "bg-purple-600",
    on_hold: "bg-orange-600",
    awaiting_part: "bg-amber-600",
    doa: "bg-red-600",
    closed: "bg-green-600",
    cancelled: "bg-gray-600",
}

const VISIT_OUTCOME_LABELS: Record<string, string> = {
    resolved_on_site: "Resolved on site",
    doa_replaced: "DOA: new unit handed over",
    escalated_to_rma: "Escalated to RMA (earlier option)",
}

function formatStatus(status: string) {
    return status.replace(/_/g, " ").toUpperCase()
}

const labelOf = (list: readonly { value: string; label: string }[], value?: string) => list.find((o) => o.value === value)?.label || ""

/** A calendar day (the purchase date): no time, and no shift by the viewer's time zone. */
function formatDay(value?: string | Date | null) {
    if (!value) return "N/A"
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? "N/A" : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
}

function formatDate(value?: string | Date | null) {
    if (!value) return "N/A"
    return new Date(value).toLocaleString()
}

function renderList(items?: string[]) {
    if (!items || items.length === 0) return "N/A"
    return items.join(", ")
}

function formatMetadataLabel(key: string) {
    return key
        .replace(/([A-Z])/g, " $1")
        .replace(/_/g, " ")
        .replace(/^\w/, (c) => c.toUpperCase())
}

function formatMetadataValue(value: any): string {
    if (value === null || value === undefined || value === "") return "N/A"
    if (typeof value === "boolean") return value ? "Yes" : "No"
    if (value instanceof Date) return formatDate(value)
    if (typeof value === "string" || typeof value === "number") {
        if (typeof value === "string" && !Number.isNaN(Date.parse(value)) && /T|\d{4}-\d{2}-\d{2}/.test(value)) {
            const parsed = new Date(value)
            if (!Number.isNaN(parsed.getTime())) return formatDate(parsed)
        }
        return String(value)
    }
    if (Array.isArray(value)) return value.map((item) => formatMetadataValue(item)).join(", ")
    return formatDetailValue(value)
}

// Internal keys that are not shown to staff.
const HIDDEN_METADATA_KEYS = new Set(["closedCorrection"])

/** One readable sentence for a closed-ticket correction log; null for any other log. */
function closedCorrectionText(log: { notes?: string; metadata?: unknown }): string | null {
    const m = log.metadata as Record<string, unknown> | null | undefined
    if (!m || typeof m !== "object" || m.closedCorrection !== true) return null
    const summary = summarizeCorrectionChanges(m.changes)
    if (!summary) return log.notes || "Closed ticket corrected."
    const by = typeof m.byName === "string" && m.byName.trim() ? ` by ${m.byName.trim()}` : ""
    const reason = typeof m.reason === "string" && m.reason.trim() ? ` Reason: ${m.reason.trim()}` : ""
    return `Closed ticket corrected${by}: ${summary}.${reason}`
}

function MetadataList({ metadata }: { metadata: Record<string, any> }) {
    const entries = Object.entries(metadata).filter(([key, value]) => !HIDDEN_METADATA_KEYS.has(key) && value !== undefined && value !== null && value !== "")
    if (entries.length === 0) return null

    return (
        <div className="mt-2 space-y-1 text-xs text-gray-400 bg-gray-900/60 p-3 rounded-md border border-gray-700">
            {entries.map(([key, value]) => (
                <div key={key} className="flex gap-2">
                    <span className="text-gray-500 shrink-0">{formatMetadataLabel(key)}:</span>
                    <span className="text-gray-300 break-words">{formatMetadataValue(value)}</span>
                </div>
            ))}
        </div>
    )
}

export function OnSiteDetailsModal({ request, onClose, onEdit, onAssign, onAssignBranch, onClosure, onStatusChange, onChanged }: OnSiteDetailsModalProps) {
    const { toast } = useToast()
    const { user } = useAuth()
    // P2.1.4: the parts and DOA panels need Stock or Branches (their only sources); "send to a center" needs Branches.
    const { isModuleOn } = useEntitlements()
    const branchesOn = isModuleOn("branches")
    const showPartsAndDoa = isModuleOn("on-site") && (isModuleOn("stock") || branchesOn)
    const [isResending, setIsResending] = useState(false)
    const [showCorrection, setShowCorrection] = useState(false)
    const canCorrectClosed = isFirmAdminRole(user?.role) && request.status === "closed"
    const isActive = request.status !== "closed" && request.status !== "cancelled"
    const statusOptions = onStatusChange ? getOnSiteEditableStatuses(request.status).filter((s) => s !== "closed") : []
    const doa = activeDoa<any>(request)
    const holdReason = request.status === "on_hold" ? String(request.closureDetails?.holdReason || "").trim() : ""
    const sortedLogs = [...(request.logs || [])].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    )

    const resendOptions = [
        { value: "created", label: "Request Created", enabled: true },
        { value: "assigned", label: "Engineer Assigned", enabled: Boolean(request.assignedEngineerId || request.assignmentDetails?.engineerName) },
        { value: "closed", label: "Request Closed", enabled: request.status === "closed" && Boolean(request.fsrUrl) },
    ]

    const handleResendNotification = async (event?: string) => {
        setIsResending(true)
        try {
            const response = await fetch(`/api/on-site/requests/${request._id}/resend-notification`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(event ? { event } : {}),
            })
            const data = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(data.error || "Failed to resend notification.")
            toast({
                title: "Success",
                description: `WhatsApp ${data.event || "notification"} resent successfully.`,
            })
        } catch (error: any) {
            toast({
                title: "Error",
                description: error.message || "Failed to resend notification.",
                variant: "destructive",
            })
        } finally {
            setIsResending(false)
        }
    }

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800">
                <DialogHeader>
                    <DialogTitle className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3">
                            <span>On-Site Request Details</span>
                            <Badge className={onSiteStatusColors[request.status] || "bg-gray-600"}>
                                {formatStatus(request.status)}
                            </Badge>
                            {request.priority === "urgent" && isActive && <Badge className="bg-red-600 text-white">URGENT</Badge>}
                            {request.branchName && (
                                <Badge className="bg-indigo-700 text-white flex items-center gap-1"><Building2 className="h-3 w-3" />{request.branchName}</Badge>
                            )}
                        </div>
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="bg-blue-600 hover:bg-blue-700 text-white border-blue-500 gap-2 h-8 w-fit"
                                    disabled={isResending}
                                >
                                    {isResending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                                    Resend Notification
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent className="bg-gray-800 border-gray-700 text-white w-56">
                                <DropdownMenuItem
                                    onClick={() => handleResendNotification()}
                                    className="hover:bg-gray-700 cursor-pointer"
                                >
                                    Latest Relevant Event
                                </DropdownMenuItem>
                                <Separator className="bg-gray-700 my-1" />
                                {resendOptions.map((option) => (
                                    <DropdownMenuItem
                                        key={option.value}
                                        onClick={() => handleResendNotification(option.value)}
                                        disabled={!option.enabled}
                                        className="hover:bg-gray-700 cursor-pointer data-[disabled]:opacity-50"
                                    >
                                        {option.label}
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Full lifecycle and service details for ticket {request.ticketId}
                    </DialogDescription>
                    {isActive && (onEdit || onAssign || onAssignBranch || onClosure || statusOptions.length > 0) && (
                        <div className="flex flex-wrap gap-2 pt-1">
                            {onEdit && (
                                <Button size="sm" variant="outline" className="border-amber-500 text-amber-400 bg-transparent hover:bg-amber-950/30" onClick={() => onEdit(request)}>
                                    <Edit className="h-4 w-4 mr-1" /> Edit
                                </Button>
                            )}
                            {onAssignBranch && branchesOn && (
                                <Button size="sm" variant="outline" className="border-indigo-500 text-indigo-300 bg-transparent hover:bg-indigo-950/30" onClick={() => onAssignBranch(request)}>
                                    <Building2 className="h-4 w-4 mr-1" /> {request.branchName ? "Change center" : "Send to center"}
                                </Button>
                            )}
                            {onAssign && (
                                <Button size="sm" variant="outline" className="border-blue-500 text-blue-400 bg-transparent hover:bg-blue-950/30" onClick={() => onAssign(request)}>
                                    <UserPlus className="h-4 w-4 mr-1" /> {request.assignedEngineerName && request.assignedEngineerName !== "Unassigned" ? "Reassign" : "Assign"}
                                </Button>
                            )}
                            {statusOptions.length > 0 && (
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button size="sm" variant="outline" className="border-gray-500 text-gray-200 bg-transparent hover:bg-gray-800">
                                            <RefreshCw className="h-4 w-4 mr-1" /> Update Status <ChevronDown className="h-3 w-3 ml-1" />
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent className="bg-gray-800 border-gray-700 text-white w-52">
                                        {statusOptions.map((status) => (
                                            <DropdownMenuItem key={status} onClick={() => onStatusChange?.(request, status)} className="hover:bg-gray-700 cursor-pointer">
                                                {status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}
                                            </DropdownMenuItem>
                                        ))}
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            )}
                            {onClosure && doa?.status !== "requested" && (
                                <Button size="sm" variant="outline" className="border-green-500 text-green-400 bg-transparent hover:bg-green-950/30" onClick={() => onClosure(request)}>
                                    <FileText className="h-4 w-4 mr-1" /> {doa?.status === "approved" ? "Hand over & Close" : "Close Job"}
                                </Button>
                            )}
                        </div>
                    )}
                    {canCorrectClosed && (
                        <div className="flex flex-wrap gap-2 pt-1">
                            <Button size="sm" variant="outline" className="border-amber-500 text-amber-400 bg-transparent hover:bg-amber-950/30" onClick={() => setShowCorrection(true)}>
                                <Pencil className="h-4 w-4 mr-1" /> Correct serial / purchase date
                            </Button>
                        </div>
                    )}
                </DialogHeader>

                {canCorrectClosed && (
                    <ClosedTicketCorrectionDialog
                        ticketId={request._id}
                        ticketCode={request.ticketId}
                        currentSerial={request.productDetails?.serialNumber || ""}
                        currentPurchaseDate={request.billingDetails?.billingDate ? String(request.billingDetails.billingDate).slice(0, 10) : ""}
                        open={showCorrection}
                        onOpenChange={setShowCorrection}
                        onCorrected={onChanged}
                        onReload={onChanged}
                    />
                )}

                {request.status === "on_hold" && (
                    <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
                        <Pause className="h-4 w-4 mt-0.5 shrink-0" />
                        <div>{holdReason ? `On hold: ${holdReason}` : "On hold (no reason was recorded)."}</div>
                    </div>
                )}

                {doa && (
                    <div className="flex items-start gap-2 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
                        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                        <div>
                            {doa.status === "requested"
                                ? `The engineer says this product is beyond repair and asks for a replacement unit (faulty serial ${doa.faultySerialNumber}). Approve it and choose the unit, or reject it, below.`
                                : `DOA approved: the engineer hands over ${doa.replacement?.serialNumber ?? "the new unit"} and closes the job with the customer's OTP.`}
                        </div>
                    </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Customer</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div className="flex items-start gap-2">
                                <User className="h-4 w-4 mt-0.5 text-blue-400 shrink-0" />
                                <div>
                                    <div className="text-white font-medium">{request.customerDetails?.name || "N/A"}</div>
                                </div>
                            </div>
                            <div className="flex items-start gap-2">
                                <Phone className="h-4 w-4 mt-0.5 text-green-400 shrink-0" />
                                <div>{request.customerDetails?.phone || "N/A"}</div>
                            </div>
                            {request.customerDetails?.alternatePhone && (
                                <div className="flex items-start gap-2">
                                    <Phone className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" />
                                    <div>Alt: {request.customerDetails.alternatePhone}</div>
                                </div>
                            )}
                            <div className="flex items-start gap-2">
                                <MapPin className="h-4 w-4 mt-0.5 text-yellow-400 shrink-0" />
                                <div>{request.customerDetails?.address || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Pincode</div>
                                <div>{request.customerDetails?.pincode || "N/A"}</div>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Product</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Product</div>
                                <div className="text-white font-medium">{request.productDetails?.name || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Model</div>
                                <div>{request.productDetails?.model || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Serial Number</div>
                                <div>{request.productDetails?.serialNumber || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Reported Issue</div>
                                <div>{request.productDetails?.problemDescription || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Warranty</div>
                                <div>
                                    {(() => {
                                        // The months come from the product list (older tickets may carry their own).
                                        const months = request.billingDetails?.warrantyMonths ?? request.suggestedWarrantyMonths
                                        const parts = [
                                            request.billingDetails?.billingDate ? `bought ${formatDay(request.billingDetails.billingDate)}` : "",
                                            months != null ? `${months} months` : "",
                                        ].filter(Boolean)
                                        return parts.length > 0 ? parts.join(" · ") : "N/A"
                                    })()}
                                </div>
                                {request.billingDetails?.invoiceUrl && (
                                    <a href={request.billingDetails.invoiceUrl} target="_blank" rel="noreferrer" className="text-blue-400 underline text-xs">View invoice</a>
                                )}
                                {request.warrantyCarryOver && (
                                    <div className="mt-1 rounded-md border border-blue-500/30 bg-blue-500/10 p-2 text-xs text-blue-200">
                                        Replacement unit: warranty counts from the original purchase on {formatDay(request.warrantyCarryOver.originalPurchaseDate)}
                                        {request.warrantyCarryOver.replacedSerialNumber ? `, when it replaced ${request.warrantyCarryOver.replacedSerialNumber}` : ""} ({request.warrantyCarryOver.reference}).
                                    </div>
                                )}
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Visit & Site</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Type of visit</div>
                                <div>{labelOf(SERVICE_TYPES, request.serviceType) || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Priority</div>
                                <div className={request.priority === "urgent" ? "text-red-400 font-medium" : ""}>{labelOf(PRIORITIES, request.priority) || "Normal"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Issue category</div>
                                <div>{labelOf(ISSUE_CATEGORIES, request.issueCategory) || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Landmark</div>
                                <div>{request.siteDetails?.landmark || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Map</div>
                                {request.siteDetails?.mapLink ? (
                                    <a href={request.siteDetails.mapLink} target="_blank" rel="noreferrer" className="text-blue-400 underline">Open location</a>
                                ) : <div>N/A</div>}
                            </div>
                            <div>
                                <div className="text-gray-400">On-site contact</div>
                                <div>
                                    {request.siteDetails?.contactName || request.siteDetails?.contactPhone
                                        ? [request.siteDetails?.contactName, request.siteDetails?.contactPhone].filter(Boolean).join(" · ")
                                        : "N/A"}
                                </div>
                            </div>
                            <div>
                                <div className="text-gray-400">Preferred time slot</div>
                                <div>{labelOf(TIME_SLOTS, request.siteDetails?.preferredTimeSlot) || "N/A"}</div>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Assignment</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Service center</div>
                                <div className="text-white font-medium">{request.branchName || "Firm (own engineers)"}</div>
                            </div>
                            {request.status === "closed" && request.fulfilledBy && (
                                <div>
                                    <div className="text-gray-400">Fulfilled by</div>
                                    <div className="text-white font-medium">
                                        {request.fulfilledBy.engineerName || "Unknown engineer"}
                                        {request.fulfilledBy.branchName ? ` · ${request.fulfilledBy.branchName}` : ""}
                                    </div>
                                    {request.fulfilledBy.closedAt && <div className="text-xs text-gray-500">Closed {formatDate(request.fulfilledBy.closedAt)}</div>}
                                </div>
                            )}
                            <div>
                                <div className="text-gray-400">Engineer</div>
                                <div className="text-white font-medium">{request.assignedEngineerName || "Unassigned"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Engineer Phone</div>
                                <div>{request.assignedEngineerPhone || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Engineer Area</div>
                                <div>{request.assignedEngineerArea || request.assignmentDetails?.engineerArea || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Engineer Pincode</div>
                                <div>{request.assignedEngineerPincode || request.assignmentDetails?.engineerPincode || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Assigned At</div>
                                <div>{formatDate(request.assignmentDetails?.assignedAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Expected Visit</div>
                                <div>{formatDate(request.assignmentDetails?.expectedVisitAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Assignment Notes</div>
                                <div>{request.assignmentDetails?.assignmentNotes || "N/A"}</div>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">System State</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Biller Name</div>
                                <div>{request.billingDetails?.billerName || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Purchase / Billing Date</div>
                                <div>
                                    {formatDay(request.billingDetails?.billingDate)}
                                    {request.billingDetails?.purchaseDateSource && request.billingDetails.purchaseDateSource !== "typed" && (
                                        <span className="ml-2 text-xs text-blue-300">
                                            {({ first_registration: "first registered", anchor: "saved date", inherited: "inherited from replaced unit", dated_later: "dated later" } as Record<string, string>)[request.billingDetails.purchaseDateSource] || request.billingDetails.purchaseDateSource}
                                        </span>
                                    )}
                                </div>
                            </div>
                            <div>
                                <div className="text-gray-400">Created</div>
                                <div>{formatDate(request.createdAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Last Updated</div>
                                <div>{formatDate(request.updatedAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Pending OTP</div>
                                <div>{request.pendingOtp ? `Yes, expires ${formatDate(request.pendingOtp.expiry)}` : "No"}</div>
                            </div>
                            {request.escalatedToRma && (
                                <div>
                                    <div className="text-gray-400">Escalated To RMA (before this option was removed)</div>
                                    <div>{request.escalatedToRma}</div>
                                </div>
                            )}
                            {request.fsrUrl && (
                                <div className="pt-2">
                                    <Button asChild className="bg-green-600 hover:bg-green-700">
                                        <a href={request.fsrUrl} target="_blank" rel="noopener noreferrer">
                                            <FileText className="h-4 w-4 mr-2" />
                                            View FSR PDF
                                        </a>
                                    </Button>
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>

                {request.visit?.photos?.length > 0 && (
                    <Card className="bg-gray-800 border-gray-700 mt-4">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Visit photos</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div className="text-xs text-gray-400">
                                Checked in {request.visit.checkedInAt ? new Date(request.visit.checkedInAt).toLocaleString() : ""}
                                {request.visit.notes ? ` · ${request.visit.notes}` : ""}
                            </div>
                            <div className="flex flex-wrap gap-3">
                                {request.visit.photos.map((p: any) => (
                                    <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className="block">
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={p.url} alt={VISIT_PHOTO_LABELS[p.kind as keyof typeof VISIT_PHOTO_LABELS] || "Photo"} className="h-24 w-24 rounded-md object-cover border border-gray-700" />
                                        <div className="mt-1 text-center text-[11px] text-gray-400">{VISIT_PHOTO_LABELS[p.kind as keyof typeof VISIT_PHOTO_LABELS] || p.kind}</div>
                                    </a>
                                ))}
                            </div>
                        </CardContent>
                    </Card>
                )}

                {showPartsAndDoa && <OnSitePartsPanel request={request} onChanged={() => onChanged?.()} />}
                {showPartsAndDoa && <OnSiteDoaPanel request={request} onChanged={() => onChanged?.()} />}

                <Card className="bg-gray-800 border-gray-700 mt-4">
                    <CardHeader>
                        <CardTitle className="text-white text-base">Closure Details</CardTitle>
                    </CardHeader>
                    <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-gray-300">
                        <div>
                            <div className="text-gray-400">Faulty Parts</div>
                            <div>{request.closureDetails?.faultyParts || "N/A"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Replaced Parts</div>
                            <div>{request.closureDetails?.replacedParts || "N/A"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Faulty Parts List</div>
                            <div>{renderList(request.closureDetails?.faultyPartsList)}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Replaced Parts List</div>
                            <div>{renderList(request.closureDetails?.replacedPartsList)}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Service Charge</div>
                            <div>{request.closureDetails?.serviceCharge ? `Rs. ${request.closureDetails.serviceCharge}` : "Rs. 0"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Visit Outcome</div>
                            <div>{VISIT_OUTCOME_LABELS[request.closureDetails?.visitOutcome] || request.closureDetails?.visitOutcome || "N/A"}</div>
                        </div>
                        <div className="md:col-span-2">
                            <div className="text-gray-400">Resolution Summary</div>
                            <div>{request.closureDetails?.resolutionSummary || "N/A"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Follow Up Required</div>
                            <div>{request.closureDetails?.followUpRequired ? "Yes" : "No"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Hold Reason</div>
                            <div>{request.closureDetails?.holdReason || "N/A"}</div>
                        </div>
                        <div className="md:col-span-2">
                            <div className="text-gray-400">Follow Up Notes</div>
                            <div>{request.closureDetails?.followUpNotes || "N/A"}</div>
                        </div>
                    </CardContent>
                </Card>

                {(request.billing || request.payment) && (
                    <Card className="bg-gray-800 border-gray-700 mt-4">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Charges &amp; Payment</CardTitle>
                        </CardHeader>
                        <CardContent className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm text-gray-300">
                            <div><div className="text-gray-400">Amount due</div><div className="font-medium text-white">Rs. {request.billing?.amountDue ?? request.payment?.amountDue ?? 0}</div></div>
                            {request.billing?.partsCost > 0 && <div><div className="text-gray-400">Part cost</div><div>Rs. {request.billing.partsCost}</div></div>}
                            {request.billing?.serviceCharge > 0 && <div><div className="text-gray-400">Service charge</div><div>Rs. {request.billing.serviceCharge}</div></div>}
                            {request.payment ? (
                                <>
                                    <div><div className="text-gray-400">Collected</div><div className="font-medium text-white">Rs. {request.payment.amountCollected}</div></div>
                                    <div><div className="text-gray-400">Paid by</div><div>{request.payment.mode === "online" ? "Online" : "Cash"}</div></div>
                                    {request.payment.reference && <div><div className="text-gray-400">Reference</div><div>{request.payment.reference}</div></div>}
                                    {request.payment.balance > 0 && <div><div className="text-gray-400">Still to pay</div><div className="font-medium text-amber-300">Rs. {request.payment.balance}</div></div>}
                                    {request.payment.notes && <div className="col-span-2 md:col-span-3"><div className="text-gray-400">Note</div><div>{request.payment.notes}</div></div>}
                                    {request.payment.screenshotUrl && (
                                        <div>
                                            <div className="text-gray-400">Payment screenshot</div>
                                            <a href={request.payment.screenshotUrl} target="_blank" rel="noreferrer">
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img src={request.payment.screenshotUrl} alt="Payment screenshot" className="mt-1 h-20 w-20 rounded-md object-cover border border-gray-700" />
                                            </a>
                                        </div>
                                    )}
                                </>
                            ) : (request.billing?.amountDue ?? 0) > 0 ? (
                                <div className="col-span-2 text-amber-300">No payment was recorded. Rs. {request.billing.amountDue} is still due.</div>
                            ) : null}
                            {request.closureDetails?.damagedItems?.length > 0 && (
                                <div className="col-span-2 md:col-span-3">
                                    <div className="text-gray-400">Damaged items</div>
                                    <ul className="list-disc pl-5">
                                        {request.closureDetails.damagedItems.map((d: any, idx: number) => <li key={idx}>{d.name}{d.note ? ` (${d.note})` : ""}</li>)}
                                    </ul>
                                </div>
                            )}
                        </CardContent>
                    </Card>
                )}

                {request.escalationDetails && (
                    <Card className="bg-gray-800 border-gray-700 mt-4">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Escalation Details (from before escalation was removed)</CardTitle>
                        </CardHeader>
                        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Escalation Code</div>
                                <div className="text-orange-400 font-medium">{request.escalationDetails.escalationCode}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Escalated At</div>
                                <div>{formatDate(request.escalationDetails.escalatedAt)}</div>
                            </div>
                            <div className="md:col-span-2">
                                <div className="text-gray-400">Reason</div>
                                <div>{request.escalationDetails.reason}</div>
                            </div>
                            <div className="md:col-span-2">
                                <div className="text-gray-400">Notes</div>
                                <div>{request.escalationDetails.notes || "N/A"}</div>
                            </div>
                        </CardContent>
                    </Card>
                )}

                <Card className="bg-gray-800 border-gray-700 mt-4">
                    <CardHeader>
                        <CardTitle className="text-white text-base flex items-center gap-2">
                            <Wrench className="h-4 w-4 text-blue-400" />
                            Lifecycle Timeline
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {sortedLogs.length === 0 ? (
                            <div className="text-sm text-gray-500">No lifecycle logs available.</div>
                        ) : (
                            sortedLogs.map((log, index) => (
                                <div key={`${log.updatedAt}-${index}`}>
                                    <div className="flex items-start justify-between gap-4">
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <Badge className={onSiteStatusColors[log.status] || "bg-gray-600"}>
                                                    {formatStatus(log.status)}
                                                </Badge>
                                                <span className="text-sm text-gray-400">{formatDate(log.updatedAt)}</span>
                                            </div>
                                            <div className="text-sm text-white mt-2">{closedCorrectionText(log) ?? (log.notes || "No notes provided.")}</div>
                                            {log.metadata && typeof log.metadata === "object" && !closedCorrectionText(log) && (
                                                <MetadataList metadata={log.metadata} />
                                            )}
                                        </div>
                                    </div>
                                    {index < sortedLogs.length - 1 && <Separator className="bg-gray-700 mt-4" />}
                                </div>
                            ))
                        )}
                    </CardContent>
                </Card>
            </DialogContent>
        </Dialog>
    )
}
