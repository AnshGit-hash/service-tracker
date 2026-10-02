"use client"

import { Building2, List } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export type TicketView = "list" | "centers"
export const ALL_CENTERS = "all"
export const FIRM_ONLY = "firm"

/** The service centers that appear on at least one ticket, for the filter dropdown. */
export function centerOptionsFromRequests(requests: any[]): { value: string; label: string }[] {
    const seen = new Map<string, string>()
    for (const r of requests) {
        if (r.branchId && !seen.has(String(r.branchId))) seen.set(String(r.branchId), r.branchName || "Service center")
    }
    return Array.from(seen, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))
}

export function matchesCenterFilter(request: any, filter: string): boolean {
    if (filter === ALL_CENTERS) return true
    if (filter === FIRM_ONLY) return !request.branchId
    return String(request.branchId ?? "") === filter
}

interface TicketViewControlsProps {
    view: TicketView
    onViewChange: (view: TicketView) => void
    center: string
    onCenterChange: (center: string) => void
    centerOptions: { value: string; label: string }[]
}

/** "List / By service center" toggle plus a service-center filter, shared by the firm and employee dashboards. */
export function TicketViewControls({ view, onViewChange, center, onCenterChange, centerOptions }: TicketViewControlsProps) {
    return (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="inline-flex rounded-md border border-gray-600 bg-gray-800 p-0.5">
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onViewChange("list")}
                    className={`h-8 px-3 ${view === "list" ? "bg-gray-600 text-white" : "text-gray-400 hover:text-white hover:bg-gray-700"}`}
                >
                    <List className="mr-1.5 h-4 w-4" /> List
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onViewChange("centers")}
                    className={`h-8 px-3 ${view === "centers" ? "bg-gray-600 text-white" : "text-gray-400 hover:text-white hover:bg-gray-700"}`}
                >
                    <Building2 className="mr-1.5 h-4 w-4" /> By center
                </Button>
            </div>
            {centerOptions.length > 0 && (
                <Select value={center} onValueChange={onCenterChange}>
                    <SelectTrigger className="w-full sm:w-52 bg-gray-800 border-gray-600 text-white">
                        <SelectValue placeholder="All service centers" />
                    </SelectTrigger>
                    <SelectContent className="bg-gray-800 border-gray-600 text-white">
                        <SelectItem value={ALL_CENTERS}>All service centers</SelectItem>
                        <SelectItem value={FIRM_ONLY}>Firm&apos;s own engineers</SelectItem>
                        {centerOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                    </SelectContent>
                </Select>
            )}
        </div>
    )
}
