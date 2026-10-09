import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { getMyServiceRequests } from "@/lib/services/customer.service";
import { errorResponse } from "@/lib/security/http";
import { localPhoneDigits } from "@/lib/utils/phone";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";

/**
 * "Track by phone" used to answer for ANY number typed into the query string, which made it a lookup of other
 * people's repairs (name, phone, serials, problem, charges). It now needs a signed-in customer and only ever
 * answers for that customer's own phone, the same data as GET /api/customer/service-requests. Anonymous callers
 * track a single repair by RMA code instead: GET /api/public/service-requests/{rma}.
 */
const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { searchParams } = new URL(request.url);
        const phone = searchParams.get('phone');

        if (phone) {
            const { db } = await connectToDatabase();
            const me = await db.collection("users").findOne({ _id: new ObjectId(token.id) }, { projection: { phone: 1 } });
            if (!me?.phone || localPhoneDigits(phone) !== localPhoneDigits(me.phone)) {
                return NextResponse.json({ error: "You can only look up your own phone number." }, { status: 403 });
            }
        }

        return NextResponse.json(await getMyServiceRequests(token.id));
    } catch (error) {
        return errorResponse(error, "An internal server error occurred.");
    }
};

export const GET = withAuth(getHandler, ['customer']);
