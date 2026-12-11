import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { engineerScope, resolveActorBranch } from "@/lib/services/onSiteBranch.service";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";
import { isFirmAdminRole } from "@/lib/auth/roles";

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
        // A center's manager can only reach their own center's engineers.
        const scope = { _id: engineerId, ...engineerScope(token) };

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

        // Only the firm admin moves an engineer between its own team and the centers.
        if (isFirmAdminRole(token.role) && body.branchId !== undefined) {
            const current = await db.collection("users").findOne(scope, { projection: { branchId: 1 } });
            if (!current) return NextResponse.json({ error: "Engineer not found." }, { status: 404 });
            const nextBranch = body.branchId ? (await resolveActorBranch(db, token, body.branchId, { requireActive: true }))._id : null;
            if ((current.branchId?.toString() ?? null) !== (nextBranch?.toString() ?? null)) {
                const busy = await db.collection("onSiteRequests").findOne({ firmId, assignedEngineerId: engineerId, status: { $nin: ["closed", "cancelled"] } }, { projection: { _id: 1 } });
                if (busy) {
                    return NextResponse.json({ error: "This engineer has active on-site work. Reassign or close those requests before moving them to another team." }, { status: 400 });
                }
                updateDoc.branchId = nextBranch;
            }
        }

        const result = await db.collection("users").updateOne(scope, { $set: updateDoc });

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Engineer not found." }, { status: 404 });
        }

        return NextResponse.json({ success: true, message: "Engineer details updated successfully." });
    } catch (error: any) {
        if (error instanceof OnSiteFlowError) return NextResponse.json({ error: error.message }, { status: 400 });
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ["firmAdmin", "branchManager"]);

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

        const scope = { _id: engineerId, ...engineerScope(token) };
        const engineer = await db.collection("users").findOne(scope);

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

        const result = await db.collection("users").deleteOne(scope);

        if (result.deletedCount === 0) {
            return NextResponse.json({ error: "Engineer not found." }, { status: 404 });
        }

        return NextResponse.json({ success: true, message: "Engineer deleted successfully." });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ["firmAdmin", "branchManager"]);
