import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { verifyJwtToken } from "@/lib/services/auth.service";

/**
 * Returns the id of the active master admin behind this request's session (Bearer token or cookie), or null.
 * For public routes that stay open to everyone but may do more for a signed-in master admin. The role is
 * re-read from the database, as `withAuth` does, rather than trusted from the token.
 */
export async function getMasterAdminId(request: Request): Promise<ObjectId | null> {
    const header = request.headers.get("authorization");
    let tokenValue = header?.startsWith("Bearer ") ? header.substring(7) : undefined;
    if (!tokenValue) {
        const cookie = request.headers.get("cookie")?.split(";").map((c) => c.trim()).find((c) => c.startsWith("token="));
        tokenValue = cookie?.substring("token=".length);
    }
    if (!tokenValue) return null;

    const decoded = await verifyJwtToken(tokenValue);
    if (!decoded || !ObjectId.isValid(decoded.id)) return null;

    const { db } = await connectToDatabase();
    const user = await db.collection("users").findOne({ _id: new ObjectId(decoded.id) }, { projection: { role: 1, status: 1 } });
    return user && user.role === "masterAdmin" && user.status === "active" ? user._id : null;
}
