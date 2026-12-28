import { brandRoute } from "@/lib/brand-warranty/http";
import { listMisses } from "@/lib/services/brandWarranty.service";

export const GET = brandRoute(async ({ actor, query }) => ({ misses: await listMisses(actor, query.get("brandId")) }));
