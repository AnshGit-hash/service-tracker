import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { scopedFirmId } from "@/lib/security/firm-scope";
import { readJsonObject } from "@/lib/security/validation";
import { getPlaceholderList, setPlaceholderList } from "@/lib/services/serialAnchor.service";

/**
 * The firm's own list of placeholder serials (values that mean "no serial": they never get a purchase-date anchor).
 *   GET  -> { values: string[], builtIn: string[] }   `builtIn` is the code's fixed list, which a firm cannot switch off
 *   PUT  { values: string[] } -> { values, inertAnchors }   at most 500 entries of 1-64 characters, upper-cased and de-duplicated
 * A firm admin works on their own firm; the master admin adds `?firmId=`. Every change is audited on the firm.
 * Works in every anchor mode (the list can be filled while the anchor is still off).
 */
export const GET = withAuth(async (request, token) => {
    try {
        const firmId = scopedFirmId(token, new URL(request.url).searchParams.get("firmId"));
        return NextResponse.json(await getPlaceholderList(firmId));
    } catch (error) {
        return errorResponse(error);
    }
}, ["firmAdmin", "masterAdmin"]);

export const PUT = withAuth(async (request, token) => {
    try {
        const firmId = scopedFirmId(token, new URL(request.url).searchParams.get("firmId"));
        const body = await readJsonObject(request);
        const result = await setPlaceholderList({ firmId, values: body.values, actorId: token.id });
        return NextResponse.json(result);
    } catch (error) {
        return errorResponse(error);
    }
}, ["firmAdmin", "masterAdmin"]);
