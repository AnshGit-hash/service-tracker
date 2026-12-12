import { ObjectId } from "mongodb";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/handlers/api-handler";
import { AUDIT_CSV_MAX_ROWS, auditToCsv, listAudit } from "@/lib/services/entitlementAudit.service";
import { errorResponse } from "@/lib/services/planHttp";
import { parseInput } from "@/lib/services/plan.service";

const objectId = z.string().refine((value) => ObjectId.isValid(value), "Must be an id.");
const dateParam = (endOfDay: boolean) =>
    z.string().transform((value, ctx) => {
        const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
        const date = new Date(dateOnly ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z` : value);
        if (Number.isNaN(date.getTime())) ctx.addIssue({ code: "custom", message: "Use YYYY-MM-DD or an ISO timestamp." });
        return date;
    });

const querySchema = z.object({
    firmId: objectId.optional(),
    actorId: z.string().max(64).optional(),
    action: z.string().max(40).optional(),
    licenseId: z.string().max(64).optional(),
    from: dateParam(false).optional(),
    to: dateParam(true).optional(),
    limit: z.coerce.number().int().min(1).optional(),
    cursor: objectId.optional(),
    format: z.enum(["json", "csv"]).default("json"),
});

const getHandler = async (request: NextRequest) => {
    try {
        const query = parseInput(querySchema, Object.fromEntries(request.nextUrl.searchParams));
        if (query.format === "csv") {
            const { items } = await listAudit({ ...query, cursor: undefined }, { defaultLimit: AUDIT_CSV_MAX_ROWS, maxLimit: AUDIT_CSV_MAX_ROWS });
            return new NextResponse(auditToCsv(items), {
                status: 200,
                headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="entitlement-audit.csv"' },
            });
        }
        return NextResponse.json(await listAudit(query));
    } catch (err) {
        return errorResponse(err, "list audit");
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
