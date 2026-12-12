// app/api/master-admin/firms/[id]/subscription/route.ts
// Legacy adapter (docs/API.md L2): old Android builds send tier, expiry and WhatsApp; the web Tally tab sends only
// `accessibleTallyCollections`. Only the fields present in the body are applied. Users are never changed.
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateFirmSubscriptionDetails } from "@/lib/services/firm.service";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { PlanError, errorResponse, readJson } from "@/lib/services/planHttp";
import { DecodedToken } from "@/lib/models/user.model";

const refuse = (field: string, message: string) => new PlanError(400, message, { code: "VALIDATION", fields: { [field]: message } });

function parseBody(body: unknown) {
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw refuse("body", "Body must be a JSON object.");
    const { subscriptionTier, subscriptionExpiryDate, enableWhatsApp, accessibleTallyCollections } = body as Record<string, unknown>;
    const changes: Parameters<typeof updateFirmSubscriptionDetails>[1] = {};

    if (subscriptionTier !== undefined && subscriptionTier !== null) {
        if (subscriptionTier !== "basic" && subscriptionTier !== "advanced") throw refuse("subscriptionTier", "subscriptionTier must be 'basic' or 'advanced'.");
        changes.subscriptionTier = subscriptionTier;
    }
    if (subscriptionExpiryDate !== undefined) {
        if (subscriptionExpiryDate === null || subscriptionExpiryDate === "") {
            changes.subscriptionExpiryDate = null;
        } else {
            const expiry = new Date(subscriptionExpiryDate as string);
            if (typeof subscriptionExpiryDate !== "string" || isNaN(expiry.getTime())) throw refuse("subscriptionExpiryDate", "Invalid subscription expiry date format.");
            changes.subscriptionExpiryDate = expiry;
        }
    }
    if (enableWhatsApp !== undefined && enableWhatsApp !== null) {
        if (typeof enableWhatsApp !== "boolean") throw refuse("enableWhatsApp", "enableWhatsApp must be true or false.");
        changes.enableWhatsApp = enableWhatsApp;
    }
    if (accessibleTallyCollections !== undefined && accessibleTallyCollections !== null) {
        if (!Array.isArray(accessibleTallyCollections) || accessibleTallyCollections.some((name) => typeof name !== "string")) {
            throw refuse("accessibleTallyCollections", "accessibleTallyCollections must be an array of text.");
        }
        changes.accessibleTallyCollections = accessibleTallyCollections as string[];
    }
    return changes;
}

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const changes = parseBody(await readJson(request));
        await updateFirmSubscriptionDetails(params.id, changes, auditContextFrom(request, token));
        return NextResponse.json({ message: "Firm subscription details updated successfully." });
    } catch (err) {
        if (err instanceof Error && err.message === "Firm not found.") return NextResponse.json({ error: err.message }, { status: 404 });
        return errorResponse(err, "update firm subscription details");
    }
};

export const PUT = withAuth(putHandler, ["masterAdmin"]);
