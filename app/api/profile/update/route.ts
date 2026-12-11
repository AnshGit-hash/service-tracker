import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";
import { errorResponse } from "@/lib/security/http";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { HttpError, optionalString, readJsonObject } from "@/lib/security/validation";
import { samePhone, verifyPhoneChangeOtp } from "@/lib/services/phoneChange.service";
import { isFirmAdminRole } from "@/lib/auth/roles";
import { isSingleFirm } from "@/lib/edition";
import { assertStrongPassword } from "@/lib/services/owner.service";

const updateHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const body = await readJsonObject(request);
        const name = optionalString(body.name, "Name", 120);
        const email = optionalString(body.email, "Email", 254);
        const phone = optionalString(body.phone, "Phone", 32);
        const password = optionalString(body.password, "Password", 200);
        const currentPassword = optionalString(body.currentPassword, "Current password", 200);
        const phoneOtp = optionalString(body.phoneOtp, "OTP", 12);
        const address = typeof body.address === "string" ? optionalString(body.address, "Address", 500) ?? "" : undefined;
        const firmName = optionalString(body.firmName, "Firm name", 160);
        const firmAddress = optionalString(body.firmAddress, "Firm address", 500);
        const firmPhone = optionalString(body.firmPhone, "Firm phone", 32);
        const firmWebsite = optionalString(body.firmWebsite, "Firm website", 200);

        const { db } = await connectToDatabase();
        const userId = new ObjectId(token.id);
        const currentUser = await db.collection("users").findOne({ _id: userId });

        if (!currentUser) {
            return NextResponse.json({ error: "User not found." }, { status: 404 });
        }

        const userUpdate: Record<string, unknown> = {};
        let clearMustChange = false;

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
            !samePhone(phone, String(currentUser.phone || ""));

        // A master admin signed in "as" someone must not re-point that person's phone or lock them out with a new password.
        if (token.masterOverride && (phoneChanged || (typeof password === "string" && password.trim() !== ""))) {
            throw new HttpError("The phone number and password can't be changed from a master-override session.", 403);
        }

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
            // The new number must belong to the person asking: the code goes to it (POST /api/profile/phone-otp).
            if (!phoneOtp) {
                throw new HttpError("Verify the new phone number first: request an OTP and send it as phoneOtp.", 400, { code: "PHONE_OTP_REQUIRED" });
            }
            await verifyPhoneChangeOtp(userId, phone.trim(), phoneOtp);
            userUpdate.phone = phone.trim();
        }

        if (typeof password === "string" && password.trim() !== "") {
            // A stolen session or an unlocked phone must not be enough to take the account over.
            if (!currentPassword) {
                throw new HttpError("Enter your current password to set a new one.", 400, { code: "CURRENT_PASSWORD_REQUIRED" });
            }
            await enforceRateLimits(
                [{ scope: "profile-password:user", subject: token.id, limit: 10, windowSeconds: 900 }],
                "Too many attempts. Please try again later."
            );
            const currentOk = currentUser.password ? await bcrypt.compare(currentPassword, currentUser.password) : false;
            if (!currentOk) {
                throw new HttpError("Your current password is incorrect.", 400, { code: "CURRENT_PASSWORD_INVALID" });
            }
            // Owner and firm admins of a single-firm install: 12+ characters with letters and digits (US-014).
            if (isSingleFirm() && isFirmAdminRole(token.role)) {
                assertStrongPassword(password.trim());
            } else if (password.trim().length < 6) {
                return NextResponse.json(
                    { error: "Password must be at least 6 characters." },
                    { status: 400 }
                );
            }
            if (currentUser.mustChangePassword === true && password.trim() === currentPassword) {
                throw new HttpError("Choose a new password that is different from the temporary one.", 400, { code: "VALIDATION" });
            }
            userUpdate.password = await bcrypt.hash(password.trim(), 10);
            clearMustChange = true;
        }

        if (Object.keys(userUpdate).length > 0) {
            userUpdate.updatedAt = new Date();
            await db.collection("users").updateOne(
                { _id: userId },
                { $set: userUpdate, ...(clearMustChange ? { $unset: { mustChangePassword: "" } } : {}) }
            );
        }

        if (isFirmAdminRole(token.role) && token.firmId) {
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
    } catch (error) {
        return errorResponse(error, "Failed to update profile.");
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
