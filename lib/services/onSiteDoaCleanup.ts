import { ObjectId, type Db } from "mongodb";
import type { DoaRequest, OnSiteRequest } from "@/lib/models/onSiteRequest.model";
import { releaseReplacementStockFromOnSite } from "@/lib/services/replacementStock.service";
import { releaseBranchUnit } from "@/lib/services/branchStock.service";
import { ACTIVE_DOA_STATUSES, activeDoa } from "@/lib/utils/on-site-doa";

/** Puts a reserved replacement unit back where it came from: a service center's shelf or the firm's stock. */
export async function releaseDoaReplacement(
    db: Db,
    request: Pick<OnSiteRequest, "_id" | "firmId" | "ticketId">,
    replacement: DoaRequest["replacement"] | undefined,
    byUserId: string
) {
    if (!replacement?.stockItemId) return;
    if (replacement.stockSource === "branch" && replacement.branchId) {
        const user = await db.collection("users").findOne({ _id: new ObjectId(byUserId) }, { projection: { name: 1 } });
        await releaseBranchUnit(db, {
            unitId: replacement.stockItemId,
            branchId: replacement.branchId,
            request,
            by: { id: byUserId, name: user?.name ?? "User" },
        });
        return;
    }
    await releaseReplacementStockFromOnSite(replacement.stockItemId, request.firmId, request._id);
}

/**
 * Calls off the open DOA request on [request] because the job is moving on
 * without it (the office changed the status, cancelled the ticket). A unit
 * already reserved for it goes back to stock. The caller sets the ticket status.
 * Kept apart from onSiteDoa.service so onSiteRequest.service can use it without a
 * circular import.
 */
export async function cancelActiveDoa(db: Db, request: OnSiteRequest, byUserId: string, reason: string) {
    const doa = activeDoa(request);
    if (!doa) return;
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, doaRequests: { $elemMatch: { _id: doa._id, status: { $in: ACTIVE_DOA_STATUSES } } } },
        {
            $set: {
                "doaRequests.$.status": "cancelled",
                "doaRequests.$.cancelledAt": new Date(),
                "doaRequests.$.cancelledByUserId": new ObjectId(byUserId),
                "doaRequests.$.cancelReason": reason,
            },
        }
    );
    if (res.matchedCount > 0) await releaseDoaReplacement(db, request, doa.replacement, byUserId);
}
