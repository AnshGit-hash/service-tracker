import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import type { UsageAlert } from "@/lib/entitlements/usage-alerts";

const MAX_ITEMS = 200;

/** Firms that reached 80% or 100% of a limit (docs/API.md L2). `?unreadOnly=true` hides the ones already read. */
const getHandler = async (request: NextRequest) => {
    try {
        const { db } = await connectToDatabase();
        const unreadOnly = request.nextUrl.searchParams.get("unreadOnly") === "true";
        const alerts = await db
            .collection<UsageAlert>("usageAlerts")
            .find(unreadOnly ? { read: { $ne: true } } : {})
            .sort({ at: -1 })
            .limit(MAX_ITEMS)
            .toArray();
        const firmIds = [...new Set(alerts.map((alert) => alert.firmId.toString()))].map((id) => new ObjectId(id));
        const firms = await db.collection("firms").find({ _id: { $in: firmIds } }, { projection: { name: 1 } }).toArray();
        const names = new Map(firms.map((firm) => [firm._id.toString(), firm.name as string]));
        return NextResponse.json({
            items: alerts.map((alert) => ({
                firmId: alert.firmId.toString(),
                firmName: names.get(alert.firmId.toString()) ?? "",
                resource: alert.resource,
                threshold: alert.threshold,
                period: alert.period,
                at: alert.at.toISOString(),
                read: alert.read === true,
            })),
        });
    } catch (error) {
        console.error("Failed to list limit alerts:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
