import { ObjectId } from "mongodb";
import type { DecodedToken } from "@/lib/models/user.model";
import { HttpError } from "@/lib/security/validation";

/**
 * The firm a firm-admin screen works on: a firm admin always works on their own firm (any firmId they send is ignored);
 * the master admin has no firm and must name one.
 */
export function scopedFirmId(token: Pick<DecodedToken, "role" | "firmId">, requested: unknown): string {
    if (token.role === "masterAdmin") {
        if (typeof requested !== "string" || !ObjectId.isValid(requested)) {
            throw new HttpError("firmId is required.", 400, { code: "FIRM_REQUIRED" });
        }
        return requested;
    }
    if (!token.firmId) throw new HttpError("Firm information is missing.", 403);
    return token.firmId;
}
