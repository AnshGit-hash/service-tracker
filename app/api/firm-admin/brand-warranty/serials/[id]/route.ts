import { brandRoute } from "@/lib/brand-warranty/http";
import { readJsonObject } from "@/lib/security/validation";
import { updateSerial } from "@/lib/services/brandWarranty.service";

export const PATCH = brandRoute(async ({ actor, id, request }) => ({ serial: await updateSerial(actor, id, await readJsonObject(request)) }));
