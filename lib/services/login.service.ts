import { connectToDatabase } from "@/lib/mongodb";
import { SignJWT } from "jose";
import bcrypt from "bcrypt";
import { getJwtSecretKey } from "@/lib/auth";
import { ObjectId } from "mongodb";

// A simple regex to check if the identifier is an email.
const isEmail = (identifier: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);

async function createTokenAndUserPayload(user: any, db: any) {
    let firmName = null;
    if (user.firmId) {
        const firm = await db.collection('firms').findOne({ _id: user.firmId });
        if (firm) {
            firmName = firm.name;

            // Subscription check
            if (firm.subscriptionExpiryDate && new Date() > new Date(firm.subscriptionExpiryDate)) {
                await db.collection('firms').updateOne({ _id: firm._id }, { $set: { subscriptionStatus: 'inactive' } });
                await db.collection('users').updateMany({ firmId: firm._id }, { $set: { status: 'inactive' } });
                throw new Error('Your subscription has expired. Please contact support.');
            }
        }
    }

    const tokenPayload = {
        id: user._id.toString(),
        email: user.email,
        phone: user.phone,
        name: user.name,
        role: user.role,
        firmId: user.firmId ? user.firmId.toString() : null,
        firmName: firmName,
    };

    const token = await new SignJWT(tokenPayload)
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('1d')
        .sign(await getJwtSecretKey());

    return { user: tokenPayload, token };
}

export async function handleLogin(identifier: string, password: string, selectedUserId?: string) {
    const { db } = await connectToDatabase();

    if (selectedUserId) {
        const user = await db.collection('users').findOne({ _id: new ObjectId(selectedUserId), phone: identifier });
        if (!user) {
            throw new Error('Selected user not found or phone number does not match.');
        }
        const isPasswordValid = await bcrypt.compare(password, user.password);
        if (!isPasswordValid) {
            throw new Error('Invalid credentials');
        }
        if (user.status !== 'active') {
            throw new Error('Your account is inactive. Please contact an administrator.');
        }
        return createTokenAndUserPayload(user, db);
    }

    let user: any = null;
    const matchedUsers = [];

    if (isEmail(identifier)) {
        const foundUser = await db.collection('users').findOne({ email: identifier });
        if (foundUser) {
            const isPasswordValid = await bcrypt.compare(password, foundUser.password);
            if (isPasswordValid) {
                user = foundUser;
            }
        }
    } else {
        const potentialUsers = await db.collection('users').find({ phone: identifier }).toArray();
        for (const potentialUser of potentialUsers) {
            const isPasswordValid = await bcrypt.compare(password, potentialUser.password);
            if (isPasswordValid) {
                matchedUsers.push(potentialUser);
            }
        }

        if (matchedUsers.length === 1) {
            user = matchedUsers[0];
        } else if (matchedUsers.length > 1) {
            const choices = await Promise.all(matchedUsers.map(async (u) => {
                let firmName = 'No Firm';
                if (u.firmId) {
                    const firm = await db.collection('firms').findOne({ _id: u.firmId });
                    if (firm) firmName = firm.name;
                }
                return {
                    id: u._id.toString(),
                    name: u.name,
                    email: u.email,
                    firmName: firmName
                };
            }));
            return { action: 'select_user', choices: choices };
        }
    }

    if (!user) {
        throw new Error('Invalid credentials');
    }
    
    if (user.status !== 'active') {
        throw new Error('Your account is inactive. Please contact an administrator.');
    }

    return createTokenAndUserPayload(user, db);
}