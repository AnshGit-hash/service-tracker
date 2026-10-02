import { ObjectId, type Db } from "mongodb";
import type { OnSiteRequest } from "@/lib/models/onSiteRequest.model";
import { releaseReplacementStockFromOnSite } from "@/lib/services/replacementStock.service";
import { ACTIVE_DOA_STATUSES, activeDoa } from "@/lib/utils/on-site-doa";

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
    if (res.matchedCount > 0 && doa.replacement?.stockItemId) {
        await releaseReplacementStockFromOnSite(doa.replacement.stockItemId, request.firmId, request._id);
    }
}
