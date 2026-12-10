// lib/entitlements/usage-alerts.ts
// Founder-only limit alerts (docs/ARCHITECTURE.md P2.5.2). Firm users get their 80% / 100% banners from
// `GET /api/me/usage`, so nothing here notifies a firm user.
//
// `usageAlerts` document: `_id` = "<firmId>:<resource>:<period>:<80|100>", written once per firm, resource and period.

import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { masterAdminIds, notifyUsers } from "@/lib/services/notification.service";
import { LIMITS, type LimitKey } from "@/lib/modules/registry";

export const ALERT_THRESHOLDS = [80, 100] as const;
export type AlertThreshold = (typeof ALERT_THRESHOLDS)[number];

export interface UsageAlert {
    _id: string;
    firmId: ObjectId;
    resource: LimitKey;
    threshold: AlertThreshold;
    period: string;
    limit: number;
    used: number;
    at: Date;
    /** Founder has seen it (`POST /api/master-admin/limit-alerts/read-all`). */
    read: boolean;
}

export const alertId = (firmId: string, resource: LimitKey, period: string, threshold: AlertThreshold) => `${firmId}:${resource}:${period}:${threshold}`;

/** Percent of the limit used, `null` when unlimited. A limit of 0 counts as 100 as soon as anything exists or is attempted. */
export function percentUsed(used: number, limit: number | null): number | null {
    if (limit === null) return null;
    if (limit === 0) return 100;
    return Math.min(100, Math.round((used / limit) * 100));
}

/**
 * Writes the 80% and 100% alerts the first time a firm crosses them in a period. The first 100% also notifies every
 * master admin (in-app, once). Never throws: an alert problem must not fail the action that caused it.
 */
export async function recordUsageAlerts(firmId: string, resource: LimitKey, period: string, used: number, limit: number | null): Promise<void> {
    try {
        if (limit === null || limit <= 0) return;
        const { db } = await connectToDatabase();
        const reached = ALERT_THRESHOLDS.filter((threshold) => used * 100 >= limit * threshold);
        for (const threshold of reached) {
            const _id = alertId(firmId, resource, period, threshold);
            const inserted = await db
                .collection<UsageAlert>("usageAlerts")
                .updateOne(
                    { _id },
                    { $setOnInsert: { firmId: new ObjectId(firmId), resource, threshold, period, limit, used, at: new Date(), read: false } },
                    { upsert: true },
                );
            if (inserted.upsertedCount === 0 || threshold !== 100) continue;
            const firm = await db.collection("firms").findOne({ _id: new ObjectId(firmId) }, { projection: { name: 1 } });
            await notifyUsers({
                recipients: await masterAdminIds(),
                title: "Plan limit reached",
                message: `${firm?.name ?? "A firm"} has used all of its ${LIMITS[resource].label.toLowerCase()} for ${period === "all" ? "its plan" : period}.`,
                kind: "system",
                dedupeKey: _id,
            });
        }
    } catch (error) {
        console.error("[entitlements] could not record usage alert:", error instanceof Error ? error.message : error);
    }
}
