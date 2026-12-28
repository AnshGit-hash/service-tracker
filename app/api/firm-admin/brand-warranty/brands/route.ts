import { brandRoute } from "@/lib/brand-warranty/http";
import { readJsonObject } from "@/lib/security/validation";
import { createBrand, listBrands } from "@/lib/services/brandWarranty.service";

export const GET = brandRoute(async ({ actor }) => ({ brands: await listBrands(actor) }));
export const POST = brandRoute(async ({ actor, request }) => ({ brand: await createBrand(actor, await readJsonObject(request)) }), { admin: true, status: 201 });
