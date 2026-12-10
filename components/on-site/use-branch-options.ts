"use client"

import { useEffect, useState } from "react"
import { apiCall } from "@/components/on-site/api"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"

export interface BranchOption {
    id: string
    name: string
    code?: string | null
    city?: string | null
    pincode?: string | null
    status?: string
}

/**
 * Active on-site service centers, for pickers. Pass `enabled: false` to skip the request (e.g. for viewers who
 * can't choose a center). With a 6-digit `pincode`, `suggestions` maps a center id to why it fits that pincode.
 */
export function useBranchOptions(enabledRequested = true, pincode?: string) {
    // Branches and Transfers off: no request (it would answer 403 FEATURE_DISABLED) and no options.
    const { isModuleOn, ready } = useEntitlements()
    const enabled = enabledRequested && ready && isModuleOn("branches")
    const [branches, setBranches] = useState<BranchOption[]>([])
    const [suggestions, setSuggestions] = useState<Record<string, string>>({})
    const [loading, setLoading] = useState(enabled)
    const query = pincode && /^\d{6}$/.test(pincode) ? pincode : ""

    useEffect(() => {
        if (!enabled) return
        let cancelled = false
        apiCall<{ branches?: BranchOption[]; suggestions?: { branchId: string; reason: string }[] }>(
            `/api/on-site/branches/options${query ? `?pincode=${encodeURIComponent(query)}` : ""}`
        ).then((res) => {
            if (cancelled) return
            if (res.ok) {
                setBranches(res.data.branches || [])
                setSuggestions(Object.fromEntries((res.data.suggestions || []).map((s) => [String(s.branchId), s.reason])))
            }
            setLoading(false)
        })
        return () => { cancelled = true }
    }, [enabled, query])

    return { branches, suggestions, loading }
}
