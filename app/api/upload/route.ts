import { type NextRequest, NextResponse } from "next/server";
import { verifyJwtToken } from "@/lib/auth";
import * as Minio from "minio";

// --- MinIO Client Setup ---
const minioClient = new Minio.Client({
    endPoint: '127.0.0.1',
    port: 9000,
    useSSL: false,
    accessKey: 'smartcare',
    secretKey: 'Dksgkp@#135@#'
});

// --- Allowed upload types ---
const ALLOWED_TYPES = ['bills', 'slips', 'delivery-challans'];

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
        const type = formData.get("type") as string | null;

        if (!file) {
            return NextResponse.json({ error: "No file was provided." }, { status: 400 });
        }

        if (!type || !ALLOWED_TYPES.includes(type)) {
            return NextResponse.json({ error: `Invalid type provided. Must be one of: ${ALLOWED_TYPES.join(', ')}` }, { status: 400 });
        }

        const fileBuffer = await file.arrayBuffer();
        const buffer = Buffer.from(fileBuffer);

        // --- MinIO Upload Logic ---
        const bucketName = 'smart-care';
        const uniqueFilename = `${Date.now()}-${file.name.replace(/\s/g, "_")}`;
        
        // The object name now includes the type as a folder path
        const objectName = `${type}/${uniqueFilename}`;

        const metaData = {
            'Content-Type': file.type,
        };
        await minioClient.putObject(bucketName, objectName, buffer, buffer.length, metaData);

        // Construct the public URL
        const fileUrl = `https://storage.ansh.ltd/${bucketName}/${objectName}`;

        return NextResponse.json({ success: true, fileUrl: fileUrl }, { status: 200 });

    } catch (error) {
        console.error("File upload to MinIO failed:", error);
        return NextResponse.json({ error: "File upload failed." }, { status: 500 });
    }
}
