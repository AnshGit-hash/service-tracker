import * as Minio from "minio";

// This setup should ideally use environment variables
const minioClient = new Minio.Client({
    endPoint: process.env.MINIO_ENDPOINT || '127.0.0.1',
    port: parseInt(process.env.MINIO_PORT || '9000', 10),
    useSSL: process.env.MINIO_USE_SSL === 'true',
    accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
    secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin'
});

const BUCKET_NAME = 'smart-care';
const PUBLIC_URL_BASE = `http://127.0.0.1:9000/${BUCKET_NAME}`;

/**
 * Uploads a file to MinIO storage.
 * @param file - The file to upload.
 * @param type - The folder/category for the upload (e.g., 'bills', 'slips').
 * @returns The public URL of the uploaded file.
 */
export async function uploadFile(file: File, type: string): Promise<string> {
    const fileBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(fileBuffer);
    
    const uniqueFilename = `${Date.now()}-${file.name.replace(/\s/g, "_")}`;
    const objectName = `${type}/${uniqueFilename}`;

    await minioClient.putObject(BUCKET_NAME, objectName, buffer, buffer.length, { 'Content-Type': file.type });

    return `${PUBLIC_URL_BASE}/${objectName}`;
}
