import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { assessOnSiteWarranty } from "@/lib/services/onSiteParts.service";

/**
 * Engineer checks the warranty. Body: { saleDate: 'YYYY-MM-DD', warrantyMonths, exclusions: ('water_damage'|'physical_damage'|'high_voltage')[],
 * noInvoice?, invoiceUrl?, evidencePhotos?: string[], notes? }. The decision is worked out on the server.
 */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => assessOnSiteWarranty(params.id, token, body));
}, ["engineer"], "on-site");
