import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

/**
 * Middleware to verify the JWT from a cookie and ensure the user is a firmAdmin.
 * @param {NextRequest} request - The incoming Next.js request.
 * @returns {Promise<{decodedToken: any | null, error: NextResponse | null}>}
 */
async function verifyFirmAdmin(request: NextRequest) {
  const tokenCookie = request.cookies.get("token");
  if (!tokenCookie) {
    return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
  }

  const token = tokenCookie.value;
  const decodedToken = await verifyJwtToken(token);

  // Security check: Only firm administrators can manage employees.
  if (!decodedToken || decodedToken.role !== 'distributor'&& decodedToken.role !== 'dealer') {
    return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator." }, { status: 403 }) };
  }
  
  if (!decodedToken.firmId) {
      return { decodedToken: null, error: NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 }) };
  }

  return { decodedToken, error: null }; // Successful authorization
}


/**
 * GET handler to fetch all employees for the logged-in firm admin's firm.
 */
export async function GET(request: NextRequest) {
  const { decodedToken, error } = await verifyFirmAdmin(request);
  if (error) {
    return error;
  }
  
  const firmId = decodedToken.firmId;

  try {
    const { db } = await connectToDatabase();

    // Find all users who are 'employees' of the admin's firm.
    const employees = await db.collection('users').find(
      { 
        firmId: new ObjectId(firmId as string),
        role: 'employee' 
      },
      // Exclude the password field from the results for security.
      { projection: { password: 0 } }
    ).toArray();

    const formattedEmployees = employees.map(emp => ({
      ...emp,
      id: emp._id.toString(),
      username: emp.name.toLowerCase().replace(/\s/g, ''), // Create a username for display
      status: emp.status || "active", // Include status, default to active
      createdAt: emp.createdAt || new Date(),
    }));

    return NextResponse.json(formattedEmployees);
  } catch (err) {
    console.error("Failed to fetch employees:", err);
    return NextResponse.json({ error: "An internal server error occurred while fetching employees." }, { status: 500 });
  }
}

/**
 * POST handler to create a new employee for the logged-in firm admin's firm.
 */
export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyFirmAdmin(request);
    if (error) {
      return error;
    }

    const firmId = decodedToken.firmId;

    try {
      const { name, email, password, phone } = await request.json();
  
      if (!name || !email || !password) {
        return NextResponse.json({ error: "Employee name, email, and password are required." }, { status: 400 });
      }
  
      const { db } = await connectToDatabase();
      const hashedPassword = await bcrypt.hash(password, 10);
  
      const newEmployee = {
        name,
        email,
        password: hashedPassword,
        phone: phone || '',
        role: 'employee',
        status: 'active', // Default status
        firmId: new ObjectId(firmId as string),
        createdAt: new Date(),
      };
  
      const result = await db.collection('users').insertOne(newEmployee);
  
      // Prepare the response object, excluding the password.
      const { password: _, ...createdEmployee } = {
        id: result.insertedId.toString(),
        ...newEmployee,
        username: newEmployee.name.toLowerCase().replace(/\s/g, ''),
      };
  
      return NextResponse.json(createdEmployee, { status: 201 });
  
    } catch (err) {
      console.error("Failed to create employee:", err);
      // Handle duplicate email error from MongoDB.
      if (typeof err === 'object' && err !== null && 'code' in err && (err as any).code === 11000) {
        return NextResponse.json({ error: "An employee with this email already exists." }, { status: 409 });
      }
      return NextResponse.json({ error: "An internal server error occurred while creating the employee." }, { status: 500 });
    }
}
