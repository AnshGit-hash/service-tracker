import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { uploadFile } from "@/lib/services/upload.service";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { DecodedToken } from "@/lib/models/user.model";
import { ONSITE_UPLOAD_MAX_BYTES, ONSITE_UPLOAD_MIME_TYPES, ONSITE_UPLOAD_TYPE } from "@/lib/utils/on-site-visit";

// 'slips' and 'delivery-challans' are generated and uploaded server-side only
// (lib/pdf-utils.ts, via a separate internal MinIO path) — no legitimate
// client ever sends them here, so this route doesn't need to accept them.
const ALLOWED_TYPES = ['bills', ONSITE_UPLOAD_TYPE];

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

        // Neither remaining type was ever meant to accept an arbitrary file:
        // on-site photos are always images; bills are a photo or (per the
        // installation-bill upload form, which accepts .pdf) sometimes a PDF
        // receipt. Cap both by size and to their real content types instead
        // of leaving this wide open to any authenticated role, including
        // 'customer'.
        const allowedMimeTypes = type === 'bills' ? [...ONSITE_UPLOAD_MIME_TYPES, 'application/pdf'] : ONSITE_UPLOAD_MIME_TYPES;
        if (!allowedMimeTypes.includes((file.type || "").toLowerCase())) {
            return NextResponse.json({ error: "Only photos (JPG, PNG, WebP or HEIC)" + (type === 'bills' ? " or a PDF" : "") + " can be uploaded here." }, { status: 400 });
        }
        if (file.size > ONSITE_UPLOAD_MAX_BYTES) {
            return NextResponse.json({ error: "That file is too large (12 MB maximum)." }, { status: 400 });
        }

        const fileUrl = await uploadFile(file, type, token.firmId);

        return NextResponse.json({ success: true, fileUrl: fileUrl });

    } catch (error) {
        console.error("File upload failed:", error);
        if (isEntitlementError(error)) return NextResponse.json(error.toBody(), { status: error.status });
        const errorMessage = error instanceof Error ? error.message : "File upload failed.";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

// Protects the upload route for all authenticated user roles. 'engineer' is needed
// so field engineers can upload installation bills from their own dashboard.
export const POST = withAuth(postHandler, ['masterAdmin', 'firmAdmin', 'employee', 'customer', 'engineer', 'branchManager']);
