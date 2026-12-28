import { brandRoute } from "@/lib/brand-warranty/http";
import { batchSerials, deleteBatch } from "@/lib/services/brandWarranty.service";

export const GET = brandRoute(async ({ actor, id }) => ({ serials: await batchSerials(actor, id) }));
export const DELETE = brandRoute(async ({ actor, id }) => deleteBatch(actor, id), { admin: true });
