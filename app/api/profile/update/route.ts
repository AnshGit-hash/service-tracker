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
            name, email, phone, password, address,
            firmName, firmAddress, firmPhone, firmWebsite
        } = body;

        const { db } = await connectToDatabase();
        const userId = new ObjectId(token.id);
        const currentUser = await db.collection("users").findOne({ _id: userId });

        if (!currentUser) {
            return NextResponse.json({ error: "User not found." }, { status: 404 });
        }

        const userUpdate: Record<string, unknown> = {};

        if (typeof name === "string" && name.trim() && name.trim() !== currentUser.name) {
            userUpdate.name = name.trim();
        }

        if (typeof address === "string" && address.trim() !== (currentUser.address || "")) {
            userUpdate.address = address.trim();
        }

        const emailChanged =
            typeof email === "string" &&
            email.trim() !== "" &&
            email.trim().toLowerCase() !== String(currentUser.email || "").toLowerCase();

        const phoneChanged =
            typeof phone === "string" &&
            phone.trim() !== "" &&
            phone.trim() !== String(currentUser.phone || "");

        if (emailChanged) {
            const emailInUse = await db.collection("users").findOne({
                _id: { $ne: userId },
                email: email.trim(),
            });
            if (emailInUse) {
                return NextResponse.json(
                    { error: "Email already in use by another account." },
                    { status: 409 }
                );
            }
            userUpdate.email = email.trim();
        }

        // Phone sharing across accounts is allowed (login supports it).
        // Only update the field when it actually changed; no uniqueness block.
        if (phoneChanged) {
            userUpdate.phone = phone.trim();
        }

        if (typeof password === "string" && password.trim() !== "") {
            if (password.trim().length < 6) {
                return NextResponse.json(
                    { error: "Password must be at least 6 characters." },
                    { status: 400 }
                );
            }
            userUpdate.password = await bcrypt.hash(password.trim(), 10);
        }

        if (Object.keys(userUpdate).length > 0) {
            userUpdate.updatedAt = new Date();
            await db.collection("users").updateOne(
                { _id: userId },
                { $set: userUpdate }
            );
        }

        if (token.role === "firmAdmin" && token.firmId) {
            const firmUpdate: Record<string, unknown> = {};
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

export const PUT = withAuth(updateHandler, [
    "firmAdmin",
    "employee",
    "customer",
    "service-center",
    "masterAdmin",
    "engineer",
    "branchManager",
]);
