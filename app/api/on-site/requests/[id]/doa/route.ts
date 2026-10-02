import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { requestOnSiteDoa } from "@/lib/services/onSiteDoa.service";

/**
 * Engineer found the product beyond repair and asks for a replacement unit.
 * Body: { reason, photos: string[], faultySerialNumber?, notes? }. The warranty must be checked (and not out of warranty) first.
 */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => requestOnSiteDoa(params.id, token, body), 201);
}, ["engineer"], "on-site");
