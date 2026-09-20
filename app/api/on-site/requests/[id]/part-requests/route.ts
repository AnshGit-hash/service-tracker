import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { createPartRequest } from "@/lib/services/onSiteParts.service";

/** Engineer asks for a part. Body: { items: [{ name, quantity, notes? }], notes?, photos?: string[] }. The warranty must be checked first. */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => createPartRequest(params.id, token, body), 201);
}, ["engineer"], "on-site");
