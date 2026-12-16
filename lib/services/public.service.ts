import { connectToDatabase } from "@/lib/mongodb";
import { isSingleFirm } from "@/lib/edition";
import { getInstallFirm } from "@/lib/services/singleFirm.service";
import { looksLikeRmaCode } from "@/lib/utils/rma-code";
import { allowedFirmIds, isFirmAllowed } from "@/lib/services/crossTenantAccess";

/** "AB12345" -> "***2345": enough for the owner to recognise their unit, not enough to identify anyone else's. */
function maskSerial(serial: unknown): string {
    const text = String(serial ?? "");
    return text.length > 4 ? `${"*".repeat(Math.min(text.length - 4, 6))}${text.slice(-4)}` : "****";
}

/**
 * Publicly fetches the status of a single service request by its RMA code.
 *
 * This is unauthenticated, so it answers only "where is my repair": the firm's name, the product, each unit's
 * status (with a masked serial) and the dates. Never the customer's name or phone, the problem text, charges,
 * payments, documents or the firm's contact details.
 * @param rma - The RMA code to search for.
 */
export async function getServiceRequestByRma(rma: string) {
    const code = rma.trim().toUpperCase();
    if (!looksLikeRmaCode(code)) return null;

    const { db } = await connectToDatabase();
    const request = await db.collection('serviceRequests').findOne(
        { rmaCode: code },
        { projection: { rmaCode: 1, status: 1, createdAt: 1, updatedAt: 1, firmId: 1, "servicedProducts.productName": 1, "servicedProducts.model": 1, "servicedProducts.modelNo": 1, "servicedProducts.items.serialNumber": 1, "servicedProducts.items.status": 1 } }
    );
    if (!request) return null;
    // Public tracking needs M3, and a blocked firm is hidden. Read-only firms still track. A refusal answers exactly like
    // an unknown code (the caller returns the same 404), so nothing about the firm leaks.
    if (!(await isFirmAllowed(request.firmId, { module: "public-tracking", route: "public/service-requests/[rma]", role: "public" }))) return null;

    const firm = request.firmId ? await db.collection('firms').findOne({ _id: request.firmId }, { projection: { name: 1 } }) : null;

    return {
        rmaCode: request.rmaCode,
        status: request.status,
        createdAt: request.createdAt,
        updatedAt: request.updatedAt,
        servicedProducts: (request.servicedProducts ?? []).map((p: any) => ({
            productName: p.productName,
            model: p.model ?? p.modelNo,
            items: (p.items ?? []).map((item: any) => ({ serialNumber: maskSerial(item.serialNumber), status: item.status })),
        })),
        firmInfo: { name: firm?.name },
    };
}

/**
 * Firms a customer may pick: customer portal on and not blocked (P2.3.5). The stored status filter is unchanged,
 * so with every module on the list is the same as before.
 */
export async function listPublicFirms() {
    // Single-firm: the one firm of the install, whatever its stored subscription status (there is no subscription).
    if (isSingleFirm()) {
        const firm = await getInstallFirm();
        if (!firm) return [];
        const allowed = await allowedFirmIds([firm._id], { module: "customer-portal", route: "public/firms", role: "public" });
        return allowed.has(String(firm._id)) ? [{ _id: firm._id, name: firm.name, address: firm.address }] : [];
    }
    const { db } = await connectToDatabase();
    const firms = await db.collection("firms").find({ subscriptionStatus: 'active' }).project({ _id: 1, name: 1, address: 1 }).toArray();
    const allowed = await allowedFirmIds(firms.map((firm) => firm._id), { module: "customer-portal", route: "public/firms", role: "public" });
    return firms.filter((firm) => allowed.has(firm._id.toString()));
}
