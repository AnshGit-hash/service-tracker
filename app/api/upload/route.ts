import { type NextRequest, NextResponse } from "next/server";
import { verifyJwtToken } from "@/lib/auth";
import { writeFile, mkdir } from "fs/promises";
import { join } from "path";

export async function POST(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return NextResponse.json({ error: "Authorization token not provided." }, { status: 401 });
    }
    const decodedToken = await verifyJwtToken(tokenCookie.value);
    if (!decodedToken) {
        return NextResponse.json({ error: "Invalid token." }, { status: 401 });
    }

    try {
        const formData = await request.formData();
        const file = formData.get("file") as File | null;

        if (!file) {
            return NextResponse.json({ error: "No file was provided." }, { status: 400 });
        }

        const fileBuffer = await file.arrayBuffer();
        const buffer = Buffer.from(fileBuffer);

        // **MODIFIED**: Create a subdirectory based on the file type (e.g., 'bills', 'slips')
        const fileType = file.type.startsWith('image/') ? 'bills' : 'slips';
        const uploadDir = join(process.cwd(), "public/uploads", fileType);
        
        // Ensure the directory exists
        await mkdir(uploadDir, { recursive: true });

        const uniqueFilename = `${Date.now()}-${file.name.replace(/\s/g, "_")}`;
        const path = join(uploadDir, uniqueFilename);

        await writeFile(path, buffer);

        const fileUrl = `/uploads/${fileType}/${uniqueFilename}`;
        return NextResponse.json({ success: true, fileUrl: fileUrl }, { status: 200 });

    } catch (error) {
        console.error("File upload failed:", error);
        return NextResponse.json({ error: "File upload failed." }, { status: 500 });
    }
}
