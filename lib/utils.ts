import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Serial numbers are sometimes saved with stray leading/trailing whitespace
// (manual entry, paste from Excel, etc). Comparisons across collections
// (service requests, transport challans) must not be sensitive to that.
export function normalizeSerial(value: unknown): string {
  return String(value ?? "").trim()
}
