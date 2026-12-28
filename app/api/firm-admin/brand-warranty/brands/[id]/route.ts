import { brandRoute } from "@/lib/brand-warranty/http";
import { readJsonObject } from "@/lib/security/validation";
import { updateBrand } from "@/lib/services/brandWarranty.service";

export const PATCH = brandRoute(async ({ actor, id, request }) => ({ brand: await updateBrand(actor, id, await readJsonObject(request)) }), { admin: true });
