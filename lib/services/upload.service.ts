import * as Minio from "minio";
import { assertStorageAvailable, recordStoredFile } from "@/lib/entitlements/limits";

const MINIO_ACCESS_KEY = process.env.MINIO_ACCESS_KEY;
const MINIO_SECRET_KEY = process.env.MINIO_SECRET_KEY;

if (!MINIO_ACCESS_KEY) {
    throw new Error('Please define the MINIO_ACCESS_KEY environment variable inside .env.local');
}

if (!MINIO_SECRET_KEY) {
    throw new Error('Please define the MINIO_SECRET_KEY environment variable inside .env.local');
}

const minioClient = new Minio.Client({
    endPoint: process.env.MINIO_ENDPOINT || '127.0.0.1',
    port: parseInt(process.env.MINIO_PORT || '9000', 10),
    useSSL: process.env.MINIO_USE_SSL === 'false',
    accessKey: MINIO_ACCESS_KEY,
    secretKey: MINIO_SECRET_KEY
});

const BUCKET_NAME = 'smart-care';
export const PUBLIC_URL_BASE = `https://storage.smarttcare.com/${BUCKET_NAME}`;

/**
 * Uploads a file to MinIO storage.
 * @param file - The file to upload.
 * @param type - The folder/category for the upload (e.g., 'bills', 'slips').
 * @param firmId - The uploading firm. New uploads are stored under `<type>/<firmId>/` and counted against the firm's
 *   storage limit; without it the file goes to `<type>/` as before. Existing URLs are unchanged.
 * @returns The public URL of the uploaded file.
 */
export async function uploadFile(file: File, type: string, firmId?: string | null): Promise<string> {
    const fileBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(fileBuffer);
    
    const uniqueFilename = `${Date.now()}-${file.name.replace(/\s/g, "_")}`;
    const objectName = firmId ? `${type}/${firmId}/${uniqueFilename}` : `${type}/${uniqueFilename}`;

    if (firmId) await assertStorageAvailable(firmId, buffer.length);
    await minioClient.putObject(BUCKET_NAME, objectName, buffer, buffer.length, { 'Content-Type': file.type });
    if (firmId) await recordStoredFile(firmId, objectName, buffer.length, type);

    return `${PUBLIC_URL_BASE}/${objectName}`;
}

/**
 * Deletes a file from MinIO storage based on its public URL.
 * @param fileUrl - The public URL of the file to delete.
 */
export async function deleteFile(fileUrl: string): Promise<void> {
    if (!fileUrl) return;

    try {
        const objectName = fileUrl.replace(`${PUBLIC_URL_BASE}/`, "");
        await minioClient.removeObject(BUCKET_NAME, objectName);
        console.log(`Successfully deleted ${objectName} from MinIO.`);
    } catch (error) {
        console.error(`Failed to delete file ${fileUrl} from MinIO:`, error);
        // Depending on your requirements, you might want to re-throw the error
        // or handle it gracefully. For now, we'll log it.
    }
}