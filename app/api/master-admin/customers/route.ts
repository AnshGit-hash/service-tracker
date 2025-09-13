import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getAllCustomers } from "@/lib/services/customer.service";

const getHandler = async (request: NextRequest) => {
    try {
        const customers = await getAllCustomers();
        return NextResponse.json(customers);
    } catch (err) {
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
