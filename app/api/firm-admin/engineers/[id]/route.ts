import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";

const isValidObjectId = (id: string) => ObjectId.isValid(id);

export const PATCH = withAuth(async (request, token, { params }) => {
    try {
        if (!isValidObjectId(params.id)) {
            return NextResponse.json({ error: "Invalid engineer ID." }, { status: 400 });
        }

        const body = await request.json();
        const { db } = await connectToDatabase();
        const engineerId = new ObjectId(params.id);
        const firmId = new ObjectId(token.firmId as string);

        const updateDoc: Record<string, any> = {
            updatedAt: new Date(),
        };

        if (typeof body.name === "string") updateDoc.name = body.name.trim();
        if (typeof body.phone === "string") updateDoc.phone = body.phone.trim();
        if (typeof body.email === "string") updateDoc.email = body.email.trim() || null;
        if (typeof body.address === "string") updateDoc.address = body.address.trim();
        if (typeof body.area === "string") updateDoc.area = body.area.trim();
        if (typeof body.pincode === "string") updateDoc.pincode = body.pincode.trim();
        // Whitelisted to just this one elevation flag — this endpoint is engineer
        // account management, not general permission management.
        if (Array.isArray(body.permissions)) {
            updateDoc.permissions = body.permissions.includes('on-site-create') ? ['on-site-create'] : [];
        }

        if (!updateDoc.name || !updateDoc.phone) {
            return NextResponse.json({ error: "Engineer name and phone are required." }, { status: 400 });
        }

        const duplicateConditions: Record<string, any>[] = [{ phone: updateDoc.phone }];
        if (updateDoc.email) duplicateConditions.push({ email: updateDoc.email });

        const existingUser = await db.collection("users").findOne({
            _id: { $ne: engineerId },
            $or: duplicateConditions,
        });

        if (existingUser) {
            return NextResponse.json({ error: "Another user with this phone or email already exists." }, { status: 400 });
        }

        if (typeof body.password === "string" && body.password.trim()) {
            if (body.password.trim().length < 6) {
                return NextResponse.json({ error: "Password must be at least 6 characters." }, { status: 400 });
            }
            const salt = await bcrypt.genSalt(10);
            updateDoc.password = await bcrypt.hash(body.password.trim(), salt);
        }

        const result = await db.collection("users").updateOne(
            {
                _id: engineerId,
                firmId,
                role: "engineer",
            },
            { $set: updateDoc }
        );

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Engineer not found." }, { status: 404 });
        }

        return NextResponse.json({ success: true, message: "Engineer details updated successfully." });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ["firmAdmin"]);

export const DELETE = withAuth(async (request, token, { params }) => {
    try {
        if (!isValidObjectId(params.id)) {
            return NextResponse.json({ error: "Invalid engineer ID." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const engineerId = new ObjectId(params.id);
        const firmId = new ObjectId(token.firmId as string);

        const activeAssignment = await db.collection("onSiteRequests").findOne({
            firmId,
            assignedEngineerId: engineerId,
            status: { $nin: ["closed", "cancelled"] },
        });

        if (activeAssignment) {
            return NextResponse.json(
                { error: "This engineer has active on-site work. Reassign or close those requests before deleting." },
                { status: 400 }
            );
        }

        const engineer = await db.collection("users").findOne({
            _id: engineerId,
            firmId,
            role: "engineer",
        });

        if (!engineer) {
            return NextResponse.json({ error: "Engineer not found." }, { status: 404 });
        }

        await db.collection("onSiteRequests").updateMany(
            {
                firmId,
                assignedEngineerId: engineerId,
                status: { $in: ["closed", "cancelled"] },
            },
            {
                $set: {
                    "assignmentDetails.engineerName": engineer.name,
                    "assignmentDetails.engineerPhone": engineer.phone,
                    "assignmentDetails.engineerArea": engineer.area || "",
                    "assignmentDetails.engineerPincode": engineer.pincode || "",
                },
            }
        );

        const result = await db.collection("users").deleteOne({
            _id: engineerId,
            firmId,
            role: "engineer",
        });

        if (result.deletedCount === 0) {
            return NextResponse.json({ error: "Engineer not found." }, { status: 404 });
        }

        return NextResponse.json({ success: true, message: "Engineer deleted successfully." });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ["firmAdmin"]);
