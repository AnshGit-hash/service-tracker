import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// A generic auth verification function
async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || !decodedToken.firmId || !decodedToken.id) {
        return { decodedToken: null, error: NextResponse.json({ error: "Invalid token or missing user/firm information." }, { status: 403 }) };
    }
    return { decodedToken, error: null };
}

/**
 * POST handler to create a product, and optionally a new company if it doesn't exist.
 */
export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const firmId = decodedToken.firmId;

    try {
        const { productData, companyData } = await request.json();

        // --- Validation ---
        if (!productData || !productData.name || !productData.modelNo || !productData.category || !productData.warranty || !productData.serviceCharge) {
            return NextResponse.json({ error: "Missing required product fields." }, { status: 400 });
        }
        if (!companyData || (!companyData.id && !companyData.name)) {
            return NextResponse.json({ error: "Company information is required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        let finalCompanyId: ObjectId;

        // --- Handle Company ---
        if (companyData.id) {
            // Use existing company
            finalCompanyId = new ObjectId(companyData.id);
        } else {
            // Create a new company
            if (!companyData.name || !companyData.email || !companyData.contact || !companyData.address) {
                return NextResponse.json({ error: "Missing required fields for new company." }, { status: 400 });
            }
            const newCompany = {
                name: companyData.name,
                email: companyData.email,
                contact: companyData.contact,
                address: companyData.address,
                website: companyData.website || "",
                firmId: new ObjectId(firmId as string),
                createdAt: new Date(),
            };
            const companyResult = await db.collection('companies').insertOne(newCompany);
            finalCompanyId = companyResult.insertedId;
        }

        // --- Create Product ---
        const newProduct = {
            name: productData.name,
            modelNo: productData.modelNo,
            category: productData.category,
            warranty: Number(productData.warranty),
            serviceCharge: Number(productData.serviceCharge),
            companyId: finalCompanyId,
            firmId: new ObjectId(firmId as string),
            createdAt: new Date(),
        };

        const productResult = await db.collection('products').insertOne(newProduct);
        
        // **FIXED**: The 'companyId' is already part of the 'newProduct' object.
        const createdProduct = {
            id: productResult.insertedId.toString(),
            ...newProduct
        };

        return NextResponse.json(createdProduct, { status: 201 });

    } catch (err) {
        console.error("Failed to create product/company:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
