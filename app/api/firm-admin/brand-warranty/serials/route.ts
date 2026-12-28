import { brandRoute } from "@/lib/brand-warranty/http";
import { listSerials } from "@/lib/services/brandWarranty.service";

export const GET = brandRoute(async ({ actor, query }) =>
    listSerials(actor, { brandId: query.get("brandId"), productId: query.get("productId"), q: query.get("q"), page: query.get("page") }),
);
