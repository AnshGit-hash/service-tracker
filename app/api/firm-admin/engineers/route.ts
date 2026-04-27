import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";

export const GET = withAuth(async (request, token) => {
    try {
        const { db } = await connectToDatabase();
        
        // Fetch users belonging to this firm with the role 'engineer'
        const engineers = await db.collection('users')
            .find({ 
                firmId: new ObjectId(token.firmId as string), 
                role: 'engineer' 
            })
            .project({ password: 0 }) // Do not send passwords to the frontend
            .sort({ createdAt: -1 })
            .toArray();

        return NextResponse.json(engineers);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee']);

export const POST = withAuth(async (request, token) => {
    try {
        const body = await request.json();
        const { db } = await connectToDatabase();

        // 1. Check if phone/email is already registered across the system
        const existingUser = await db.collection('users').findOne({
            $or: [
                { phone: body.phone },
                { email: body.email ? body.email : "NON_EXISTENT_EMAIL_DUMMY" }
            ]
        });

        if (existingUser) {
            return NextResponse.json({ error: "A user with this phone or email already exists." }, { status: 400 });
        }

        // 2. Hash Password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(body.password, salt);

        // 3. Create Engineer Account
        const newEngineer = {
            name: body.name,
            phone: body.phone,
            email: body.email || null,
            password: hashedPassword,
            role: 'engineer',
            firmId: new ObjectId(token.firmId as string),
            status: 'active',
            address: body.address || "",
            area: body.area || "",
            pincode: body.pincode || "",
            createdAt: new Date(),
            updatedAt: new Date(),
        };

        const result = await db.collection('users').insertOne(newEngineer);

        return NextResponse.json({ success: true, id: result.insertedId });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin']);
