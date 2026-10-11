/** Display helpers for history/log details. Never returns "[object Object]". */

export function formatDetailValue(value: unknown): string {
    if (value === null || value === undefined || value === "") return "none"
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value)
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
