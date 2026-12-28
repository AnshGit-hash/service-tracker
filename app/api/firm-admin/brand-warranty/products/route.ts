import { brandRoute } from "@/lib/brand-warranty/http";
import { readJsonObject } from "@/lib/security/validation";
import { createProduct, listProducts } from "@/lib/services/brandWarranty.service";

export const GET = brandRoute(async ({ actor, query }) => ({ products: await listProducts(actor, query.get("brandId")) }));
export const POST = brandRoute(async ({ actor, request }) => ({ product: await createProduct(actor, await readJsonObject(request)) }), { status: 201 });
