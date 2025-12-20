import { connectToDatabase } from "@/lib/mongodb";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";

export async function handleRegistration(registrationData: any) {
    const {
        adminName, adminEmail, adminPhone, password, role,
        firmName, firmEmail, firmPhone, address, website,
        name, email, phone,
        // New fields for payment and validity
        initialPayment, subscriptionValidity
    } = registrationData;

    if (!role || !['firmAdmin', 'customer', 'service-center'].includes(role)) {
        throw new Error("Invalid role specified. Only 'firmAdmin', 'customer', or 'service-center' are allowed.");
    }
    
    const { db } = await connectToDatabase();
    const hashedPassword = await bcrypt.hash(password, 10);

    if (role === 'firmAdmin' || role === 'service-center') {
        const firmType = role === 'firmAdmin' ? 'distributor' : 'service-center';
        // Validate required fields
        if (!adminName || !adminEmail || !password || !adminPhone || !firmName || !firmEmail || !firmPhone) {
            throw new Error("Admin details (name, email, phone, password) and Firm details (name, email, phone) are required.");
        }

        // Check for existing user
        const existingUser = await db.collection('users').findOne({
            $or: [{ email: adminEmail }, { phone: adminPhone }],
        });

        if (existingUser) {
            if (existingUser.email === adminEmail) throw new Error("A user with this admin email already exists.");
            if (existingUser.phone === adminPhone) throw new Error("A user with this admin phone number already exists.");
        }

        // 1. Create User
        const userResult = await db.collection('users').insertOne({
            name: adminName, email: adminEmail, password: hashedPassword,
            phone: adminPhone, role: role, status: 'active',
            firmId: null, createdAt: new Date(),
        });
        const newUserId = userResult.insertedId;
        
        // 2. Calculate Expiry Date
        const expiryDate = new Date();
        if (subscriptionValidity && !isNaN(parseInt(subscriptionValidity))) {
            // Add months if validity is provided (e.g., from Admin approval)
            expiryDate.setMonth(expiryDate.getMonth() + parseInt(subscriptionValidity));
        } else {
            // Default 30 days trial
            expiryDate.setDate(expiryDate.getDate() + 30);
        }

        // 3. Create Firm
        const firmResult = await db.collection('firms').insertOne({
            name: firmName, address: address || "", phone: firmPhone,
            email: firmEmail, website: website || "", type: firmType,
            adminId: newUserId, createdAt: new Date(),
            subscriptionTier: 'basic', 
            subscriptionStatus: 'active', 
            subscriptionExpiryDate: expiryDate,
            monthlyRequestCount: 0,
            enableWhatsApp: false,
        });
        const newFirmId = firmResult.insertedId;

        // 4. Link Firm to User
        await db.collection('users').updateOne({ _id: newUserId }, { $set: { firmId: newFirmId } });

        // 5. Handle Initial Payment (If provided)
        if (initialPayment && initialPayment.amount > 0) {
            await db.collection('transactions').insertOne({
                firmId: newFirmId,
                amount: parseFloat(initialPayment.amount),
                type: 'credit',
                category: 'subscription_fee',
                description: 'Initial Subscription Payment via Registration Approval',
                paymentMode: initialPayment.mode || 'cash',
                referenceId: initialPayment.referenceId || null,
                date: new Date(),
                performedByUserId: newUserId, // Or the admin ID if we tracked who approved it, but linking to the firm admin is safe for ownership
                createdAt: new Date()
            });
        }

        return { message: `${firmType.charAt(0).toUpperCase() + firmType.slice(1)} account and firm created successfully!` };
    } else { // customer
        if (!name || !email || !password || !phone) {
            throw new Error("Name, email, phone, and password are required for customers.");
        }
        const existingUser = await db.collection('users').findOne({ $or: [{ email }, { phone }] });
        if (existingUser) {
            throw new Error("A user with this email or phone number already exists.");
        }

        await db.collection('users').insertOne({
            name, email, password: hashedPassword, phone,
            role: 'customer', status: 'active', firmId: null,
            createdAt: new Date(),
        });

        return { message: "Customer account created successfully!" };
    }
}