import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

/**
 * Middleware to verify the JWT and extract user details.
 */
async function verifyUser(request: NextRequest) {
 const tokenCookie = request.cookies.get("token");
 if (!tokenCookie) {
  return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
 }

 const token = tokenCookie.value;
 const decodedToken = await verifyJwtToken(token);

 if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee'&& decodedToken.role !== 'dealer')) {
  return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator or employee." }, { status: 403 }) };
 }
 
 if (!decodedToken.firmId) {
   return { decodedToken: null, error: NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 }) };
 }

 return { decodedToken, error: null };
}

/**
 * GET handler to fetch all companies created by a specific firm.
 */
export async function GET(request: NextRequest) {
 const { decodedToken, error } = await verifyUser(request);
 if (error) {
  return error;
 }
 
 const firmId = decodedToken.firmId;

 try {
  const { db } = await connectToDatabase();

    // **FIXED HERE**: The logic is now much simpler.
    // It directly finds all companies that have the matching firmId.
  const companies = await db.collection('companies').find(
      { firmId: new ObjectId(firmId as string) }
    ).project({ // Format the output to match the frontend's expectation
        id: { $toString: '$_id' },
        _id: 0,
        name: 1,
        address: 1,
        contact: 1,
        email: 1,
        website: 1
    }).toArray();

  return NextResponse.json(companies);
 } catch (err) {
  console.error("Failed to fetch companies:", err);
  return NextResponse.json({ error: "An internal server error occurred while fetching companies." }, { status: 500 });
 }
}

/**
 * POST handler to create a new company and associate it with the firm.
 */
export async function POST(request: NextRequest) {
  const { decodedToken, error } = await verifyUser(request);
  if (error) {
   return error;
  }

    const firmId = decodedToken.firmId;

  // Strict check: Only firm admins can create companies
  if (decodedToken.role !== 'distributor'&& decodedToken.role !== 'dealer'&& decodedToken.role !== 'employee') {
    return NextResponse.json({ error: "Access denied. Only firm administrators can create new companies." }, { status: 403 });
  }

  try {
   const { name, email, website, contact, address } = await request.json();
 
   if (!name) {
    return NextResponse.json({ error: "Company name is required." }, { status: 400 });
   }
 
   const { db } = await connectToDatabase();
 
      // **FIXED HERE**: The check for duplicates should be scoped to the firm.
      // A different firm should be able to create a company with the same name.
   const existingCompany = await db.collection('companies').findOne({ 
    name: { $regex: `^${name}$`, $options: 'i' },
        firmId: new ObjectId(firmId as string)
   });

   if (existingCompany) {
    return NextResponse.json({ error: "You have already added a company with this name." }, { status: 409 });
   }
  const newCompany = {
    name,
    email: email || '',
    website: website || '',
    contact: contact || '',
   address: address || '',
        // **FIXED HERE**: Add the firmId to the new company document.
        firmId: new ObjectId(firmId as string),
    createdAt: new Date(),
   };
 
   const result = await db.collection('companies').insertOne(newCompany);
   
   const createdCompany = {
    id: result.insertedId.toString(),
        name: newCompany.name,
        email: newCompany.email,
        website: newCompany.website,
        contact: newCompany.contact,
        address: newCompany.address,
   };
 
   return NextResponse.json(createdCompany, { status: 201 });
 
  } catch (err) {
   console.error("Failed to create company:", err);
   return NextResponse.json({ error: "An internal server error occurred while creating the company." }, { status: 500 });
  }
}
