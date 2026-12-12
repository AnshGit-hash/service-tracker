import { HttpError } from "@/lib/security/validation";
import { errorResponse } from "@/lib/security/http";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getProductsByFirm, createProduct } from "@/lib/services/product.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const products = await getProductsByFirm(token.firmId);
        return NextResponse.json(products);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to fetch products:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const body = await request.json();
        const newProduct = await createProduct(body, token.firmId);
        return NextResponse.json(newProduct, { status: 201 });
    } catch (err) {
        if (err instanceof HttpError) return errorResponse(err);
        if (isEntitlementError(err)) return NextResponse.json(err.toBody(), { status: err.status });
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to create product:", err);
        if (errorMessage.includes("already exists")) {
            return NextResponse.json({ error: errorMessage }, { status: 409 });
        }
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], ['products', 'service-requests']);
export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'products');

