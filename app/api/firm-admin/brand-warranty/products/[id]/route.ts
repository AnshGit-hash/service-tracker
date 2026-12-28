import { brandRoute } from "@/lib/brand-warranty/http";
import { readJsonObject } from "@/lib/security/validation";
import { deleteProduct, updateProduct } from "@/lib/services/brandWarranty.service";

export const PATCH = brandRoute(async ({ actor, id, request }) => ({ product: await updateProduct(actor, id, await readJsonObject(request)) }));
export const DELETE = brandRoute(async ({ actor, id }) => {
    await deleteProduct(actor, id);
    return { deleted: true };
}, { admin: true });
