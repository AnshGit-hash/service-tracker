import { HttpError } from "@/lib/security/validation";
import { errorResponse } from "@/lib/security/http";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { createProductWithCompany } from "@/lib/services/product.service";
import { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }

        const { productData, companyData } = await request.json();

        const createdProduct = await createProductWithCompany(productData, companyData, token.firmId);

        return NextResponse.json(createdProduct, { status: 201 });

    } catch (err) {
        if (err instanceof HttpError) return errorResponse(err);
        if (isEntitlementError(err)) return NextResponse.json(err.toBody(), { status: err.status });
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to create product with company:", err);
        
        if (errorMessage.startsWith("Missing required") || errorMessage.startsWith("Company information") || errorMessage.includes("does not exist")) {
             return NextResponse.json({ error: errorMessage }, { status: 400 });
        }
        
        return NextResponse.json({ error: "An internal server error occurred.", details: errorMessage }, { status: 500 });
    }
};

// Despite the URL, this is exclusively used by product-form.tsx (the service-request
// line-item picker) — not the Products tab. Gate as service-requests, not products.
export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'service-requests');
