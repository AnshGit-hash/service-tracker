// lib/license/tamper.ts
// `tamper.detected` for single-firm installs (docs/ARCHITECTURE.md P2.10.5): the database says something the license does not.
// The database value is ignored; this only records it, at most once a day per firm and kind, in the log and the audit trail.

import { ObjectId } from "mongodb";
import { recordAudit } from "@/lib/services/entitlementAudit.service";

const reported = new Map<string, string>();

export type TamperKind = "entitlements" | "expiry" | "firm" | "clock";

/** Logs and audits a mismatch once per UTC day per firm and kind. Never throws. */
export async function reportTamper(firmId: string, kind: TamperKind, differences: string[], now: Date = new Date()): Promise<void> {
    const day = now.toISOString().slice(0, 10);
    const key = `${firmId}:${kind}`;
    if (differences.length === 0 || reported.get(key) === day) return;
    reported.set(key, day);
    console.warn(`[license] tamper.detected (${kind}) firm=${firmId} differs=${differences.slice(0, 10).join(",")}`);
    try {
        await recordAudit(
            { actor: { system: "license" }, requestIp: null, source: "script" },
            [{ firmId: ObjectId.isValid(firmId) ? new ObjectId(firmId) : null, action: "tamper.detected", item: `firm:${firmId}:${kind}`, before: null, after: { differences }, internalNote: "Database value ignored; the license decides." }],
        );
    } catch (error) {
        console.error(`[license] could not audit tamper.detected: ${error instanceof Error ? error.message : "unknown error"}`);
    }
}

/** Test support: forget what was reported today. */
export function resetTamperReports(): void {
    reported.clear();
}
