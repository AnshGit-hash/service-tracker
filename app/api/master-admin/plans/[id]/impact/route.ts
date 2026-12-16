import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { planImpact } from "@/lib/services/plan.service";
import { PlanError, errorResponse } from "@/lib/services/planHttp";

/** `modules`, `limits` and `lifecycle` are JSON objects in the query string, e.g. `?modules={"tally-billing":false}`. */
function jsonParam(request: NextRequest, name: string): unknown {
    const raw = request.nextUrl.searchParams.get(name);
    if (raw === null) return undefined;
    try {
        return JSON.parse(raw);
    } catch {
        throw new PlanError(400, "Invalid request.", { code: "VALIDATION", fields: { [name]: "Must be a JSON object." } });
    }
}

const getHandler = async (request: NextRequest, _token: unknown, { params }: { params: { id: string } }) => {
    try {
        const edit = Object.fromEntries(["modules", "limits", "lifecycle"].flatMap((name) => {
            const value = jsonParam(request, name);
            return value === undefined ? [] : [[name, value]];
        }));
        return NextResponse.json(await planImpact(params.id, edit));
    } catch (err) {
        return errorResponse(err, "plan impact");
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
