"use client"

import { useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { AlertTriangle, Building2, ChevronDown, ChevronRight, Eye, User, UserX, Users } from "lucide-react"
import { onSiteStatusColors } from "@/components/modals/on-site-details-modal"
import { ON_SITE_STATUS_LABELS, getOnSiteUrgency, groupTicketsByCenterAndEngineer, type TicketCenterGroup } from "@/lib/utils/on-site"

interface GroupedOnSiteTicketsProps {
    requests: any[]
    onView: (request: any) => void
    /** "center" = service center, then engineer. "engineer" = just engineers (used inside one center's own dashboard). */
    groupBy?: "center" | "engineer"
    emptyText?: string
}

function TicketLine({ req, onView }: { req: any; onView: (request: any) => void }) {
    const urgency = getOnSiteUrgency(req)
    return (
        <button
            type="button"
            onClick={() => onView(req)}
            className={`w-full text-left rounded-md border px-3 py-2 text-sm transition-colors hover:bg-gray-700/60 ${urgency ? "border-red-500/50 bg-red-950/20" : "border-gray-700 bg-gray-900/40"}`}
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-gray-400">{req.ticketId}</span>
                <div className="flex items-center gap-1.5">
                    {urgency && (
                        <Badge className="bg-red-600 text-white text-[10px] flex items-center gap-1"><AlertTriangle className="h-3 w-3" />{urgency.label}</Badge>
                    )}
                    <Badge className={`${onSiteStatusColors[req.status] || "bg-gray-600"} text-white text-[10px]`}>
                        {ON_SITE_STATUS_LABELS[req.status] || String(req.status).replace(/_/g, " ")}
                    </Badge>
                </div>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
                <div className="min-w-0">
                    <div className="truncate text-white">{req.customerDetails?.name}</div>
                    <div className="truncate text-xs text-gray-500">
                        {[req.productDetails?.name, req.productDetails?.serialNumber && `SN ${req.productDetails.serialNumber}`].filter(Boolean).join(" · ") || req.customerDetails?.address}
                    </div>
                </div>
                <div className="shrink-0 text-right text-xs text-gray-500">
                    {req.status === "closed" && req.fulfilledBy?.closedAt
                        ? `Closed ${new Date(req.fulfilledBy.closedAt).toLocaleDateString()}`
                        : req.assignmentDetails?.expectedVisitAt
                            ? new Date(req.assignmentDetails.expectedVisitAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
                            : <Eye className="ml-auto h-3.5 w-3.5" />}
                </div>
            </div>
        </button>
    )
}

function CenterCard({ group, onView, defaultOpen }: { group: TicketCenterGroup; onView: (request: any) => void; defaultOpen: boolean }) {
    const [open, setOpen] = useState(defaultOpen)
    const [closedEngineers, setClosedEngineers] = useState<Record<string, boolean>>({})
    const Icon = group.kind === "center" ? Building2 : group.kind === "firm" ? Users : UserX
    const accent = group.kind === "center" ? "text-blue-400" : group.kind === "firm" ? "text-green-400" : "text-yellow-400"

    return (
        <Card className="bg-gray-800 border-gray-700">
            <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                {open ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronRight className="h-4 w-4 text-gray-400" />}
                <Icon className={`h-5 w-5 ${accent}`} />
                <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-white">{group.name}</div>
                    <div className="text-xs text-gray-400">
                        {group.engineers.filter((e) => e.engineerName !== "No engineer yet").length} engineer{group.engineers.filter((e) => e.engineerName !== "No engineer yet").length === 1 ? "" : "s"}
                    </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                    <Badge className="bg-gray-700 text-gray-200">{group.total} total</Badge>
                    {group.open > 0 && <Badge className="bg-blue-600 text-white">{group.open} open</Badge>}
                    {group.closed > 0 && <Badge className="bg-green-700 text-white">{group.closed} closed</Badge>}
                </div>
            </button>
            {open && (
                <CardContent className="space-y-4 border-t border-gray-700 pt-4">
                    {group.engineers.map((engineer) => {
                        const collapsed = closedEngineers[engineer.key]
                        return (
                            <div key={engineer.key} className="space-y-2">
                                <button
                                    type="button"
                                    onClick={() => setClosedEngineers((prev) => ({ ...prev, [engineer.key]: !prev[engineer.key] }))}
                                    className="flex w-full items-center gap-2 text-left"
                                >
                                    {collapsed ? <ChevronRight className="h-3.5 w-3.5 text-gray-500" /> : <ChevronDown className="h-3.5 w-3.5 text-gray-500" />}
                                    <User className="h-4 w-4 text-gray-400" />
                                    <span className="text-sm font-medium text-gray-200">{engineer.engineerName}</span>
                                    <span className="text-xs text-gray-500">
                                        {engineer.tickets.length} ticket{engineer.tickets.length === 1 ? "" : "s"}
                                        {engineer.open > 0 || engineer.closed > 0 ? ` · ${engineer.open} open · ${engineer.closed} closed` : ""}
                                    </span>
                                </button>
                                {!collapsed && (
                                    <div className="grid grid-cols-1 gap-2 pl-6 xl:grid-cols-2">
                                        {engineer.tickets.map((req) => <TicketLine key={req._id} req={req} onView={onView} />)}
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </CardContent>
            )}
        </Card>
    )
}

/** On-site tickets grouped by the service center they went to and, inside it, the engineer who handled (or is handling) them. */
export function GroupedOnSiteTickets({ requests, onView, groupBy = "center", emptyText = "No matching on-site requests found." }: GroupedOnSiteTicketsProps) {
    const groups = useMemo(() => {
        const grouped = groupTicketsByCenterAndEngineer(requests)
        if (groupBy === "engineer") {
            // One center only: fold everything into a single list of engineers.
            const engineers = grouped.flatMap((g) => g.engineers)
            const merged: TicketCenterGroup = {
                key: "all",
                name: "Engineers",
                kind: "center",
                engineers,
                total: grouped.reduce((n, g) => n + g.total, 0),
                open: grouped.reduce((n, g) => n + g.open, 0),
                closed: grouped.reduce((n, g) => n + g.closed, 0),
            }
            return engineers.length ? [merged] : []
        }
        return grouped
    }, [requests, groupBy])

    if (groups.length === 0) {
        return <Card className="bg-gray-800 border-gray-700"><CardContent className="py-8 text-center text-gray-500">{emptyText}</CardContent></Card>
    }

    return (
        <div className="space-y-3">
            {groups.map((group, index) => (
                <CenterCard key={group.key} group={group} onView={onView} defaultOpen={index < 3 || groups.length <= 3} />
            ))}
        </div>
    )
}
