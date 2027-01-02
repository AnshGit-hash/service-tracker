/** Display helpers for history/log details. Never returns "[object Object]". */

import { readRepairLines } from "@/lib/utils/status-details"

/** An amount without decimals when it is whole, else with two. */
function plainAmount(amount: number): string {
    return Number.isInteger(amount) ? String(amount) : amount.toFixed(2)
}

/** True for one stored repair line: an object holding a name and a cost and nothing else. */
function isRepairLine(value: unknown): boolean {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false
    const keys = Object.keys(value as object)
    return keys.length === 2 && keys.includes("name") && keys.includes("cost")
}

/**
 * "Fan motor Rs. 450, Gas refill Rs. 800" from a stored list of repair lines
 * (`partsAndServices`). "" when the value is not a list or holds no line.
 */
export function formatRepairLines(value: unknown): string {
    return readRepairLines(value)
        .map((line) => `${line.name || "Item"} Rs. ${plainAmount(line.cost)}`)
        .join(", ")
}

export function formatDetailValue(value: unknown): string {
    if (value === null || value === undefined || value === "") return "none"
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value)
    // Repair lines read as "Fan motor Rs. 450, Gas refill Rs. 800", not as "name: ...; cost: ...".
    if (Array.isArray(value) && value.length > 0 && value.every(isRepairLine)) return formatRepairLines(value) || "none"
    if (Array.isArray(value)) return value.map(formatDetailValue).join(", ")
    if (typeof value === "object") {
        const v = value as Record<string, unknown>
        if ("from" in v || "to" in v) return `${formatDetailValue(v.from)} → ${formatDetailValue(v.to)}`
        return Object.entries(v).map(([k, x]) => `${k}: ${formatDetailValue(x)}`).join("; ")
    }
    return String(value)
}

const FIELD_LABELS: Record<string, string> = { serialNumber: "Serial", purchaseDate: "Purchase date" }
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/

function formatDay(v: unknown): string {
    if (typeof v === "string") {
        const m = ISO_DAY.exec(v.slice(0, 10))
        if (m) {
            const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
            return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
        }
    }
    return formatDetailValue(v)
}

/** "Serial ABC → XYZ; Purchase date 01 Jan 2025 → 05 Jan 2025" from a closed-correction `changes` array. */
export function summarizeCorrectionChanges(changes: unknown): string {
    if (!Array.isArray(changes)) return ""
    return changes
        .filter((c) => c && typeof c === "object")
        .map((c) => {
            const ch = c as Record<string, unknown>
            const label = FIELD_LABELS[String(ch.field)] || String(ch.field ?? "Value")
            const fmt = ch.field === "purchaseDate" ? formatDay : formatDetailValue
            return `${label} ${fmt(ch.from)} → ${fmt(ch.to)}`
        })
        .join("; ")
}
