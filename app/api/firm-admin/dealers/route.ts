import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// Simplified verification, as any authenticated firm user can view dealers, but only admin can create.
async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);

    if (!decodedToken || !decodedToken.firmId) {
        return { decodedToken: null, error: NextResponse.json({ error: "Invalid token or missing firm information." }, { status: 403 }) };
    }

    // For creating a dealer, ensure the user is a distributor
    if (request.method === 'POST' && decodedToken.role !== 'distributor'&& decodedToken.role !== 'dealer') {
        return { decodedToken: null, error: NextResponse.json({ error: "Access denied. Only firm administrators can create dealers." }, { status: 403 }) };
    }
    
    return { decodedToken, error: null };
}

export async function GET(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    try {
        const { db } = await connectToDatabase();
        // **MODIFIED**: Fetches from the new 'dealers' collection
        const dealers = await db.collection('dealers').find(
            { firmId: new ObjectId(decodedToken.firmId as string) },
            { projection: { _id: 1, name: 1, email: 1, phone: 1, address: 1, status: 1, createdAt: 1 } }
        ).sort({ createdAt: -1 }).toArray();

        const formattedDealers = dealers.map(d => ({
            id: d._id.toString(),
            name: d.name,
            email: d.email,
            phone: d.phone,
            address: d.address,
            status: d.status || 'active',
            createdAt: d.createdAt,
        }));

        return NextResponse.json(formattedDealers);
    } catch (err) {
        console.error("Failed to fetch dealers:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    try {
        const body = await request.json();
        // **MODIFIED**: Removed password from the body
        const { name, email, phone, address } = body;

        if (!name || !email || !phone || !address) {
            return NextResponse.json({ error: "Name, email, phone, and address are required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        // **MODIFIED**: Checks the 'dealers' collection for existing entries
        const existingDealer = await db.collection('dealers').findOne({ email, firmId: new ObjectId(decodedToken.firmId as string) });
        if (existingDealer) {
            return NextResponse.json({ error: "A dealer with this email already exists in your firm." }, { status: 409 });
        }

        // **MODIFIED**: Simplified dealer object without user account details
        const newDealer = {
            name,
            email,
            phone,
            address,
            firmId: new ObjectId(decodedToken.firmId as string),
            status: 'active',
            createdAt: new Date(),
            updatedAt: new Date(),
        };

        // **MODIFIED**: Inserts into the 'dealers' collection
        const result = await db.collection('dealers').insertOne(newDealer);

        return NextResponse.json({ message: "Dealer created successfully", dealerId: result.insertedId }, { status: 201 });

    } catch (err) {
        console.error("Failed to create dealer:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}

