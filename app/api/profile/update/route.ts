import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";

const updateHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const body = await request.json();
        const { 
            // User Fields
            name, email, phone, password, address, 
            // Firm Fields (Only for firmAdmin)
            firmName, firmAddress, firmPhone, firmWebsite 
        } = body;

        const { db } = await connectToDatabase();

        // 1. Prepare User Update Object
        const userUpdate: any = {};
        if (name) userUpdate.name = name;
        if (email) userUpdate.email = email;
        if (phone) userUpdate.phone = phone;
        if (address) userUpdate.address = address;

        // Securely hash password if provided
        if (password && password.trim() !== "") {
            userUpdate.password = await bcrypt.hash(password, 10);
        }

        // Check for duplicate email/phone (if changed)
        if (email || phone) {
            const existingUser = await db.collection("users").findOne({
                $and: [
                    { _id: { $ne: new ObjectId(token.id) } }, // Exclude current user
                    { $or: [{ email }, { phone }] }
                ]
            });

            if (existingUser) {
                return NextResponse.json(
                    { error: "Email or Phone already in use by another account." }, 
                    { status: 409 }
                );
            }
        }

        // 2. Perform User Update
        if (Object.keys(userUpdate).length > 0) {
            userUpdate.updatedAt = new Date();
            await db.collection("users").updateOne(
                { _id: new ObjectId(token.id) },
                { $set: userUpdate }
            );
        }

        // 3. Perform Firm Update (Only if firmAdmin)
        if (token.role === 'firmAdmin' && token.firmId) {
            const firmUpdate: any = {};
            if (firmName) firmUpdate.name = firmName;
            if (firmAddress) firmUpdate.address = firmAddress;
            if (firmPhone) firmUpdate.phone = firmPhone;
            if (firmWebsite) firmUpdate.website = firmWebsite;

            if (Object.keys(firmUpdate).length > 0) {
                await db.collection("firms").updateOne(
                    { _id: new ObjectId(token.firmId) },
                    { $set: firmUpdate }
                );
            }
        }

        return NextResponse.json({ message: "Profile updated successfully." });

    } catch (error: any) {
        return NextResponse.json(
            { error: error.message || "Failed to update profile." }, 
            { status: 500 }
        );
    }
};

export const PUT = withAuth(updateHandler, ['firmAdmin', 'employee', 'customer', 'service-center','masterAdmin']);