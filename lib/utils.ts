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

// Suggests an In/Out-of-Warranty default from a purchase date + the product's
// warranty period (months). Falls back to `true` (matching the existing default)
// when either input can't be parsed, rather than silently marking something out
// of warranty on bad data — staff can still override the checkbox either way.
export function computeInWarranty(purchaseDate: string | Date | null | undefined, warrantyMonths: number | undefined): boolean {
  if (!purchaseDate || !Number.isFinite(warrantyMonths) || (warrantyMonths as number) <= 0) return true
  const purchased = new Date(purchaseDate)
  if (Number.isNaN(purchased.getTime())) return true
  const expiry = new Date(purchased)
  expiry.setMonth(expiry.getMonth() + (warrantyMonths as number))
  return new Date() <= expiry
}

// Shared short-date display used by the replacement-lineage banner (item intake forms).
export function formatDateDisplay(value: string | Date): string {
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: '2-digit' })
}
