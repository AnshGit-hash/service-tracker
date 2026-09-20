import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { uploadFile } from "@/lib/services/upload.service";
import { DecodedToken } from "@/lib/models/user.model";
import { ONSITE_UPLOAD_MAX_BYTES, ONSITE_UPLOAD_MIME_TYPES, ONSITE_UPLOAD_TYPE } from "@/lib/utils/on-site-visit";

const ALLOWED_TYPES = ['bills', 'slips', 'delivery-challans', ONSITE_UPLOAD_TYPE];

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

        // On-site photos come from phones: only real images, and not huge ones.
        if (type === ONSITE_UPLOAD_TYPE) {
            if (!ONSITE_UPLOAD_MIME_TYPES.includes((file.type || "").toLowerCase())) {
                return NextResponse.json({ error: "Only photos (JPG, PNG, WebP or HEIC) can be uploaded here." }, { status: 400 });
            }
            if (file.size > ONSITE_UPLOAD_MAX_BYTES) {
                return NextResponse.json({ error: "That photo is too large (12 MB maximum)." }, { status: 400 });
            }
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
