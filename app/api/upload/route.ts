import { type NextRequest, NextResponse } from "next/server";
import { verifyJwtToken } from "@/lib/auth";
import { writeFile } from "fs/promises";
import { join } from "path";

/**
 * This API handler takes a file from a FormData request, saves it to the
 * server's `public/uploads` directory with a unique name, and returns
 * the public URL to access the file.
 */
export async function POST(request: NextRequest) {
  // 1. Secure the endpoint
  const tokenCookie = request.cookies.get("token");
  if (!tokenCookie) {
    return NextResponse.json({ error: "Authorization token not provided." }, { status: 401 });
  }
  const decodedToken = await verifyJwtToken(tokenCookie.value);
  if (!decodedToken) {
    return NextResponse.json({ error: "Invalid token." }, { status: 401 });
  }

  try {
    // 2. Get the file from the FormData
    const formData = await request.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No file was provided." }, { status: 400 });
    }

    // 3. Convert the file to a Buffer
    const fileBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(fileBuffer);

    // 4. Create a unique filename and define the path
    const uniqueFilename = `${Date.now()}-${file.name.replace(/\s/g, "_")}`;
    const path = join(process.cwd(), "public/uploads", uniqueFilename);

    // 5. Write the file to the public directory
    await writeFile(path, buffer);

    // 6. Return the public URL of the file
    const fileUrl = `/uploads/${uniqueFilename}`;
    return NextResponse.json({ success: true, fileUrl: fileUrl }, { status: 200 });

  } catch (error) {
    console.error("File upload failed:", error);
    return NextResponse.json({ error: "File upload failed." }, { status: 500 });
  }
}
