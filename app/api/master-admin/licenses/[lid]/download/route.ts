import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { downloadLicense } from "@/lib/services/licenseIssuer.service";
import { errorResponse, PlanError } from "@/lib/services/planHttp";

const getHandler = async (request: NextRequest, _token: DecodedToken, { params }: { params: { lid: string } }) => {
    try {
        const raw = request.nextUrl.searchParams.get("seq");
        const seq = raw === null ? undefined : Number(raw);
        if (seq !== undefined && !(Number.isInteger(seq) && seq >= 1)) {
            throw new PlanError(400, "Invalid request.", { code: "VALIDATION", fields: { seq: "Must be a whole number of 1 or more." } });
        }
        const { filename, text } = await downloadLicense(params.lid, seq);
        return new NextResponse(text, {
            status: 200,
            headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" },
        });
    } catch (err) {
        return errorResponse(err, "download license");
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
