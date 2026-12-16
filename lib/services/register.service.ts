import { connectToDatabase } from "@/lib/mongodb";
import bcrypt from "bcrypt";
import type { Db, ObjectId } from "mongodb";
import { phoneMatchFilter } from "@/lib/utils/phone";
import { isSingleFirm } from "@/lib/edition";
import { editionNotAvailable } from "@/lib/services/singleFirm.service";
import { HttpError, isPlausiblePhone, optionalString, requireString } from "@/lib/security/validation";

const MIN_PASSWORD_LENGTH = 6;
const MAX_PASSWORD_LENGTH = 200;
const MAX_SUBSCRIPTION_MONTHS = 120;
const DEFAULT_TRIAL_DAYS = 30;

type RegistrationOptions = {
    /**
     * True only when the caller is a signed-in master admin (the "create firm / service center" screens and the
     * inquiry-approval flow). Only then are the account activated immediately and the subscription length and
     * initial payment in the body honoured. A public sign-up is always created 'pending' and those fields are ignored.
     */
    privileged: boolean;
};

export function parsePositiveMonths(value: unknown): number | null {
    if (value === undefined || value === null || value === "") return null;
    const months = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    if (!Number.isInteger(months) || months < 1 || months > MAX_SUBSCRIPTION_MONTHS) {
        throw new HttpError(`Subscription validity must be a whole number of months between 1 and ${MAX_SUBSCRIPTION_MONTHS}.`, 400);
    }
    return months;
}

export function parseInitialPayment(value: unknown) {
    if (value === undefined || value === null) return null;
    if (typeof value !== "object" || Array.isArray(value)) throw new HttpError("initialPayment must be an object.", 400);
    const payment = value as Record<string, unknown>;
    const amount = typeof payment.amount === "number" ? payment.amount : typeof payment.amount === "string" ? Number(payment.amount) : NaN;
    if (!Number.isFinite(amount) || amount < 0) throw new HttpError("Initial payment amount must be a non-negative number.", 400);
    if (amount === 0) return null;
    return {
        amount,
        mode: optionalString(payment.mode, "Payment mode", 40) ?? "cash",
        referenceId: optionalString(payment.referenceId, "Payment reference", 120) ?? null,
    };
}

export async function recordInitialPayment(
    db: Db,
    firmId: ObjectId,
    performedByUserId: ObjectId,
    payment: NonNullable<ReturnType<typeof parseInitialPayment>>,
    now: Date
) {
    await db.collection('transactions').insertOne({
        firmId,
        amount: payment.amount,
        type: 'credit',
        category: 'subscription_fee',
        description: 'Initial Subscription Payment via Registration Approval',
        paymentMode: payment.mode,
        referenceId: payment.referenceId,
        date: now,
        performedByUserId,
        createdAt: now,
    });
}

export function subscriptionExpiryFrom(start: Date, months: number | null): Date {
    const expiry = new Date(start);
    if (months) expiry.setMonth(expiry.getMonth() + months);
    else expiry.setDate(expiry.getDate() + DEFAULT_TRIAL_DAYS);
    return expiry;
}

export async function handleRegistration(registrationData: Record<string, unknown>, options: RegistrationOptions) {
    const role = optionalString(registrationData.role, "Role", 40);
    if (!role || !['firmAdmin', 'customer', 'service-center'].includes(role)) {
        throw new HttpError("Invalid role specified. Only 'firmAdmin', 'customer', or 'service-center' are allowed.", 400);
    }

    const password = requireString(registrationData.password, "Password", MAX_PASSWORD_LENGTH);
    if (password.length < MIN_PASSWORD_LENGTH) {
        throw new HttpError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`, 400);
    }

    const { db } = await connectToDatabase();

    // Single-firm: the firm is created by the setup wizard and service centers by the owner (P2.9.2); only customers sign up.
    if (isSingleFirm() && role !== 'customer') throw editionNotAvailable();

    if (role === 'firmAdmin' || role === 'service-center') {
        const firmType = role === 'firmAdmin' ? 'distributor' : 'service-center';
        const adminName = requireString(registrationData.adminName, "Admin name", 120);
        const adminEmail = requireString(registrationData.adminEmail, "Admin email", 254);
        const adminPhone = requireString(registrationData.adminPhone, "Admin phone", 32);
        const firmName = requireString(registrationData.firmName, "Firm name", 160);
        const firmEmail = requireString(registrationData.firmEmail, "Firm email", 254);
        const firmPhone = requireString(registrationData.firmPhone, "Firm phone", 32);
        const address = optionalString(registrationData.address, "Address", 500) ?? "";
        const website = optionalString(registrationData.website, "Website", 200) ?? "";
        if (!options.privileged && !isPlausiblePhone(adminPhone)) throw new HttpError("Enter a valid admin phone number.", 400);

        const months = options.privileged ? parsePositiveMonths(registrationData.subscriptionValidity) : null;
        const initialPayment = options.privileged ? parseInitialPayment(registrationData.initialPayment) : null;

        // Check for existing user
        const existingUser = await db.collection('users').findOne({
            $or: [{ email: adminEmail }, { phone: adminPhone }],
        });

        if (existingUser) {
            if (existingUser.email === adminEmail) throw new HttpError("A user with this admin email already exists.", 409);
            if (existingUser.phone === adminPhone) throw new HttpError("A user with this admin phone number already exists.", 409);
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const now = new Date();
        // A public sign-up cannot sign in until a master admin approves it (see master-admin/pending-registrations).
        const accountStatus = options.privileged ? 'active' : 'pending';

        // 1. Create User
        const userResult = await db.collection('users').insertOne({
            name: adminName, email: adminEmail, password: hashedPassword,
            phone: adminPhone, role: role, status: accountStatus,
            firmId: null, createdAt: now,
        });
        const newUserId = userResult.insertedId;

        // 2. Create Firm. A pending firm has no expiry yet: the clock starts when it is approved.
        const firmResult = await db.collection('firms').insertOne({
            name: firmName, address, phone: firmPhone,
            email: firmEmail, website, type: firmType,
            adminId: newUserId, createdAt: now,
            subscriptionTier: 'basic',
            subscriptionStatus: options.privileged ? 'active' : 'pending',
            ...(options.privileged ? { subscriptionExpiryDate: subscriptionExpiryFrom(now, months) } : {}),
            monthlyRequestCount: 0,
            enableWhatsApp: false,
        });
        const newFirmId = firmResult.insertedId;

        // 3. Link Firm to User
        await db.collection('users').updateOne({ _id: newUserId }, { $set: { firmId: newFirmId } });

        // 4. Initial payment, recorded only for a master admin's own creation of the account.
        if (initialPayment) {
            await recordInitialPayment(db, newFirmId, newUserId, initialPayment, now);
        }

        const label = firmType.charAt(0).toUpperCase() + firmType.slice(1);
        return {
            message: options.privileged
                ? `${label} account and firm created successfully!`
                : `${label} registration received. You will be able to sign in once it has been approved.`,
        };
    }

    // customer
    const customer = await prepareCustomer(db, registrationData);
    await db.collection('users').insertOne({
        ...customer, password: await bcrypt.hash(password, 10),
        role: 'customer', status: 'active', firmId: null,
        createdAt: new Date(),
    });

    return { message: "Customer account created successfully!" };
}

async function prepareCustomer(db: Db, data: Record<string, unknown>) {
    const password = requireString(data.password, "Password", MAX_PASSWORD_LENGTH);
    if (password.length < MIN_PASSWORD_LENGTH) {
        throw new HttpError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`, 400);
    }
    const name = requireString(data.name, "Name", 120);
    const email = requireString(data.email, "Email", 254);
    const phone = requireString(data.phone, "Phone", 32);
    if (!isPlausiblePhone(phone)) throw new HttpError("Enter a valid phone number.", 400);

    const existingUser = await db.collection('users').findOne({ $or: [{ email }, phoneMatchFilter(phone)] });
    if (existingUser) {
        throw new HttpError("A user with this email or phone number already exists.", 409);
    }
    return { name, email, phone };
}

/**
 * Everything that can reject a customer sign-up (fields, password length, duplicate email / phone), checked WITHOUT
 * creating anything. The route runs it before it uses up the phone's OTP, so a typo or duplicate doesn't cost a new code.
 */
export async function assertCustomerRegistrationAllowed(data: Record<string, unknown>) {
    const { db } = await connectToDatabase();
    await prepareCustomer(db, data);
}
