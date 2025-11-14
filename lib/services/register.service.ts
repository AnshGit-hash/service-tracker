import { connectToDatabase } from "@/lib/mongodb";
import bcrypt from "bcrypt";

export async function handleRegistration(registrationData: any) {
    const {
        adminName, adminEmail, adminPhone, password, role,
        firmName, firmEmail, firmPhone, address, website,
        name, email, phone
    } = registrationData;

    if (!role || !['firmAdmin', 'customer', 'service-center'].includes(role)) {
        throw new Error("Invalid role specified. Only 'firmAdmin', 'customer', or 'service-center' are allowed.");
    }
    
    const { db } = await connectToDatabase();
    const hashedPassword = await bcrypt.hash(password, 10);

    if (role === 'firmAdmin' || role === 'service-center') {
        const firmType = role === 'firmAdmin' ? 'distributor' : 'service-center';
        if (!adminName || !adminEmail || !password || !adminPhone || !firmName || !firmEmail || !firmPhone) {
            throw new Error("Admin details (name, email, phone, password) and Firm details (name, email, phone) are required.");
        }

        const existingUser = await db.collection('users').findOne({
            $or: [{ email: adminEmail }, { phone: adminPhone }],
        });

        if (existingUser) {
            if (existingUser.email === adminEmail) throw new Error("A user with this admin email already exists.");
            if (existingUser.phone === adminPhone) throw new Error("A user with this admin phone number already exists.");
        }

        const userResult = await db.collection('users').insertOne({
            name: adminName, email: adminEmail, password: hashedPassword,
            phone: adminPhone, role: role, status: 'active',
            firmId: null, createdAt: new Date(),
        });
        const newUserId = userResult.insertedId;
        
        const expiryDate = new Date();
        expiryDate.setDate(expiryDate.getDate() + 30);

        const firmResult = await db.collection('firms').insertOne({
            name: firmName, address: address || "", phone: firmPhone,
            email: firmEmail, website: website || "", type: firmType,
            adminId: newUserId, createdAt: new Date(),
            subscriptionTier: 'basic', subscriptionStatus: 'active', subscriptionExpiryDate: expiryDate,
            monthlyRequestCount: 0,
            enableWhatsApp: false, // Disabled by default for new firms
        });
        const newFirmId = firmResult.insertedId;

        await db.collection('users').updateOne({ _id: newUserId }, { $set: { firmId: newFirmId } });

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