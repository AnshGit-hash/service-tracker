import { NextResponse } from "next/server";
import { HttpError } from "@/lib/security/validation";
import { LOGO_MAX_BYTES } from "@/lib/services/ownerSettings.service";
import { setupFirm, setupRoute } from "@/lib/services/setup.service";

// Step 4, multipart: name, address, phone, email, website?, logo? (2 MB max).
export const PUT = setupRoute(async (request) => {
    const length = Number(request.headers.get("content-length"));
    if (Number.isFinite(length) && length > LOGO_MAX_BYTES + 64 * 1024) throw new HttpError("The logo must be 2 MB or smaller.", 413, { code: "VALIDATION", fields: { logo: "The logo must be 2 MB or smaller." } });
    const form = await request.formData().catch(() => null);
    if (!form) throw new HttpError("Send the firm details as a form.", 400);
    return NextResponse.json(await setupFirm(form));
});
