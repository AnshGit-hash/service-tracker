import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

/**
 * Middleware to verify the JWT and check for 'masterAdmin' role.
 */
async function verifyMasterAdmin(request: NextRequest) {
 const tokenCookie = request.cookies.get("token");
 if (!tokenCookie) {
  return NextResponse.json({ error: "Authorization token not provided." }, { status: 401 });
 }

 const token = tokenCookie.value;
 const decodedToken = await verifyJwtToken(token);

 if (!decodedToken || decodedToken.role !== 'masterAdmin') {
  return NextResponse.json({ error: "Access denied. You must be a master administrator." }, { status: 403 });
 }

 return null;
}


/**
 * GET handler to fetch all firm admins.
 */
export async function GET(request: NextRequest) {
 const authError = await verifyMasterAdmin(request);
 if (authError) {
  return authError;
 }

 try {
  const { db } = await connectToDatabase();

  const admins = await db.collection('users').aggregate([
   { $match: { role: 'firmAdmin' } },
   {
    $lookup: {
     from: 'firms',
     localField: 'firmId',
     foreignField: '_id',
     as: 'firmDetails'
    }
   },
   {
    $unwind: {
     path: "$firmDetails",
     preserveNullAndEmptyArrays: true
    }
   },
   {
    $project: {
     _id: { $toString: '$_id' },
     name: 1,
     email: 1,
     phone: 1,
     role: 1,
     firmId: { $ifNull: [{ $toString: '$firmId' }, null] },
     firmName: { $ifNull: ['$firmDetails.name', 'N/A'] },
     status: { $literal: 'active' },
     createdAt: { $ifNull: ["$createdAt", new Date()] },
    }
   }]
  ).toArray();

  const formattedAdmins = admins.map(admin => ({
   id: admin._id,
   ...admin,
  }));

  return NextResponse.json(formattedAdmins);
 } catch (error) {
  console.error("Failed to fetch firm admins:", error);
  return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
 }
}

/**
 * POST handler to create a new firm admin.
 */
export async function POST(request: NextRequest) {
  const authError = await verifyMasterAdmin(request);
  if (authError) {
   return authError;
  }
 
  try {
   const { name, email, password, phone, firmId } = await request.json();
 
   if (!name || !email || !password || !firmId) {
    return NextResponse.json({ error: "Name, email, password, and firm are required." }, { status: 400 });
   }
 
   const { db } = await connectToDatabase();
 
   const firm = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
   if (!firm) {
    return NextResponse.json({ error: "The selected firm does not exist." }, { status: 404 });
   }

      // **FIXED HERE**: This check was preventing the creation of new admins for firms that already had one.
      // I have removed it. Now, creating a new admin for a firm will simply update the firm's adminId.
      /*
      if (firm.adminId) {
        return NextResponse.json({ error: "This firm already has an administrator assigned." }, { status: 409 });
      }
      */
 
   const newUser = {
    name,
    email,
    password, // IMPORTANT: Hash passwords in a real app!
    phone: phone || '',
    role: 'firmAdmin',
    firmId: new ObjectId(firmId),
    createdAt: new Date(),
   };
 
  const result = await db.collection('users').insertOne(newUser);
  const newAdminId = result.insertedId;

     // This will now update the adminId, even if one already exists.
  await db.collection('firms').updateOne(
   { _id: new ObjectId(firmId) },
    { $set: { adminId: newAdminId } }
  );

 const createdAdmin = {
    id: newAdminId.toString(),
    ...newUser,
    firmName: firm.name,
    status: "active",
   };
 
   return NextResponse.json(createdAdmin, { status: 201 });
 
  } catch (error) {
   console.error("Failed to create firm admin:", error);
   if (typeof error === 'object' && error !== null && 'code' in error && (error as any).code === 11000) {
    return NextResponse.json({ error: "A user with this email already exists." }, { status: 409 });
 }
 return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
}
 }
