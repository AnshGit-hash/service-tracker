import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { uploadFile } from "@/lib/services/upload.service";
import { DecodedToken } from "@/lib/models/user.model";

const ALLOWED_TYPES = ['bills', 'slips', 'delivery-challans'];

const postHandler = async (request: NextRequest, token: DecodedToken) => {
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

        const fileUrl = await uploadFile(file, type);

        return NextResponse.json({ success: true, fileUrl: fileUrl });

    } catch (error) {
        console.error("File upload failed:", error);
        const errorMessage = error instanceof Error ? error.message : "File upload failed.";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

// Protects the upload route for all authenticated user roles. 'engineer' is needed
// so field engineers can upload installation bills from their own dashboard.
export const POST = withAuth(postHandler, ['masterAdmin', 'firmAdmin', 'employee', 'customer', 'engineer']);
