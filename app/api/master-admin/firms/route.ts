import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import { type NextRequest, NextResponse } from "next/server";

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

export async function GET(request: NextRequest) {
  const authError = await verifyMasterAdmin(request);
  if (authError) {
    return authError;
  }

  try {
    const { db } = await connectToDatabase();

    const firms = await db.collection('firms').aggregate([
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: 'firmId',
          as: 'users'
        }
      },
      {
        $addFields: {
          adminCount: {
            $size: {
              $filter: { input: '$users', as: 'user', cond: { $eq: ['$$user.role', 'firmAdmin'] } }
            }
          },
          employeeCount: {
            $size: {
              $filter: { input: '$users', as: 'user', cond: { $eq: ['$$user.role', 'employee'] } }
            }
          }
        }
      },
      {
        $project: {
          _id: { $toString: '$_id' },
          name: 1,
          address: 1,
          phone: 1,
          email: 1,
          website: 1,
          adminId: { $ifNull: [{ $toString: '$adminId' }, null] },
          adminCount: 1,
          employeeCount: 1,
          registrationDate: { $ifNull: ["$createdAt", new Date()] }, 
          status: { $literal: "active" }
        }
      }
    ]).toArray();

    const formattedFirms = firms.map(firm => ({
      id: firm._id,
      ...firm,
    }));

    return NextResponse.json(formattedFirms);
  } catch (error) {
    console.error("Failed to fetch firms:", error);
    return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
    const authError = await verifyMasterAdmin(request);
    if (authError) {
      return authError;
    }
  
    try {
      const firmData = await request.json();
  
      if (!firmData.name || !firmData.email) {
        return NextResponse.json({ error: "Firm name and email are required." }, { status: 400 });
      }
  
      const { db } = await connectToDatabase();
  
      const newFirm = {
        name: firmData.name,
        address: firmData.address || '',
        phone: firmData.phone || '',
        email: firmData.email,
        website: firmData.website || '',
        adminId: null,
        createdAt: new Date(),
      };
  
      const result = await db.collection('firms').insertOne(newFirm);
  
      const createdFirm = {
        id: result.insertedId.toString(),
        ...newFirm,
        adminCount: 0,
        employeeCount: 0,
        status: "active",
        registrationDate: newFirm.createdAt.toISOString().split("T")[0],
      };
  
      return NextResponse.json(createdFirm, { status: 201 });
  
    } catch (error) {
      console.error("Failed to create firm:", error);
      if (typeof error === 'object' && error !== null && 'code' in error && (error as any).code === 11000) {
          return NextResponse.json({ error: "A firm with this email already exists." }, { status: 409 });
      }
      return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
  }
