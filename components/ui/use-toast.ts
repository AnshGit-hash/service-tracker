"use client"

// One toast store for the whole app: the Toaster reads hooks/use-toast, so a copy kept here would show nothing.
export { useToast, toast } from "@/hooks/use-toast"
