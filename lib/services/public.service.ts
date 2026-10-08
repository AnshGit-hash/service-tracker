import { connectToDatabase } from "@/lib/mongodb";
import { looksLikeRmaCode } from "@/lib/utils/rma-code";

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
