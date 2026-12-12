import { ObjectId } from "mongodb";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { listPlanHistory } from "@/lib/services/entitlementAudit.service";
import { parseInput } from "@/lib/services/plan.service";
import { errorResponse } from "@/lib/services/planHttp";

const dateParam = z.string().transform((value, ctx) => {
    const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value);
    if (Number.isNaN(date.getTime())) ctx.addIssue({ code: "custom", message: "Use YYYY-MM-DD or an ISO timestamp." });
    return date;
});

const querySchema = z.object({
    from: dateParam.optional(),
    to: dateParam.optional(),
    limit: z.coerce.number().int().min(1).optional(),
    cursor: z.string().refine((value) => ObjectId.isValid(value), "Must be a cursor from a previous page.").optional(),
});

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm ID missing in token." }, { status: 400 });
        const query = parseInput(querySchema, Object.fromEntries(request.nextUrl.searchParams));
        return NextResponse.json(await listPlanHistory(token.firmId, query));
    } catch (err) {
        return errorResponse(err, "plan history");
    }
};

export const GET = withAuth(getHandler, ["firmAdmin"]);
