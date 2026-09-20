/** Phones take 5–10 MB photos; shrink them (max 1600px, JPEG) before uploading. Browser only. Returns the original if it can't help. */
export async function shrinkImage(file: File): Promise<File> {
    if (!file.type.startsWith("image/") || file.type === "image/heic" || file.type === "image/heif") return file
    try {
        const bitmap = await createImageBitmap(file)
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
        const canvas = document.createElement("canvas")
        canvas.width = Math.round(bitmap.width * scale)
        canvas.height = Math.round(bitmap.height * scale)
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8))
        if (!blob || blob.size >= file.size) return file
        return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" })
    } catch {
        return file
    }
}
