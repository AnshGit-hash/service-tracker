import { brandRoute } from "@/lib/brand-warranty/http";
import { readJsonObject } from "@/lib/security/validation";
import { createEntry, listBatches, previewEntry } from "@/lib/services/brandWarranty.service";

export const GET = brandRoute(async ({ actor, query }) => ({ batches: await listBatches(actor, query.get("brandId")) }));

/** `preview: true` checks an entry of serial numbers and writes nothing; without it the entry is saved, all or none. */
export const POST = brandRoute(async ({ actor, request }) => {
    const body = await readJsonObject(request);
    return body.preview === true ? { preview: await previewEntry(actor, body) } : createEntry(actor, body);
});
