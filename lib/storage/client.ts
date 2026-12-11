import * as Minio from "minio";
import { getStorageConfig } from "@/lib/storage/config";

let cached: Minio.Client | null = null;

/** The one MinIO client shared by uploads and PDFs. Created on first use, so a missing key fails the upload, not the import. */
export function getMinioClient(): Minio.Client {
    if (cached) return cached;
    const accessKey = process.env.MINIO_ACCESS_KEY;
    const secretKey = process.env.MINIO_SECRET_KEY;
    if (!accessKey) throw new Error("Please define the MINIO_ACCESS_KEY environment variable inside .env.local");
    if (!secretKey) throw new Error("Please define the MINIO_SECRET_KEY environment variable inside .env.local");
    const { endPoint, port, useSSL } = getStorageConfig();
    cached = new Minio.Client({ endPoint, port, useSSL, accessKey, secretKey });
    return cached;
}
