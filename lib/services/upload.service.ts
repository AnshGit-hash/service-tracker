import { assertStorageAvailable, recordStoredFile } from "@/lib/entitlements/limits";
import { getMinioClient } from "@/lib/storage/client";
import { getStorageConfig, objectNameFromUrl } from "@/lib/storage/config";

/** Prefix of the links new uploads get. Kept for the check scripts; the on-site services read the config directly. */
export const PUBLIC_URL_BASE = getStorageConfig().publicBase;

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
    const { bucket, publicBase } = getStorageConfig();
    await getMinioClient().putObject(bucket, objectName, buffer, buffer.length, { 'Content-Type': file.type });
    if (firmId) await recordStoredFile(firmId, objectName, buffer.length, type);

    return `${publicBase}/${objectName}`;
}

/**
 * Deletes a file from MinIO storage based on its public URL.
 * @param fileUrl - The public URL of the file to delete.
 */
export async function deleteFile(fileUrl: string): Promise<void> {
    if (!fileUrl) return;

    try {
        const objectName = objectNameFromUrl(fileUrl);
        if (!objectName) return;
        await getMinioClient().removeObject(getStorageConfig().bucket, objectName);
        console.log(`Successfully deleted ${objectName} from MinIO.`);
    } catch (error) {
        console.error(`Failed to delete file ${fileUrl} from MinIO:`, error);
        // Depending on your requirements, you might want to re-throw the error
        // or handle it gracefully. For now, we'll log it.
    }
}