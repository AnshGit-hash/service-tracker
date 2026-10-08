import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { HttpError, readJsonObject, requireString } from "@/lib/security/validation";
import { sendPhoneChangeOtp } from "@/lib/services/phoneChange.service";

/** Step 1 of changing your phone number: send a WhatsApp code to the new number. Step 2 is PUT /api/profile/update with `phone` and `phoneOtp`. */
const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (token.masterOverride) {
            throw new HttpError("The phone number can't be changed from a master-override session.", 403);
        }
        const body = await readJsonObject(request);
        const phone = requireString(body.phone, "Phone", 32);
        return NextResponse.json(await sendPhoneChangeOtp(token.id, phone, getClientIp(request)));
    } catch (error) {
        return errorResponse(error, "Failed to send OTP.");
    }
};

export const POST = withAuth(postHandler, ["firmAdmin", "employee", "customer", "service-center", "masterAdmin", "engineer", "branchManager"]);
