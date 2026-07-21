"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { X, Search, Loader2, KeyRound } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

type SearchUser = {
    id: string
    name: string
    email: string
    phone: string
    role: string
    status: string
    firmName: string | null
}

interface ResetUserPasswordModalProps {
    onClose: () => void
}

export function ResetUserPasswordModal({ onClose }: ResetUserPasswordModalProps) {
    const { toast } = useToast()
    const [query, setQuery] = useState("")
    const [results, setResults] = useState<SearchUser[]>([])
    const [selected, setSelected] = useState<SearchUser | null>(null)
    const [password, setPassword] = useState("")
    const [confirmPassword, setConfirmPassword] = useState("")
    const [searching, setSearching] = useState(false)
    const [saving, setSaving] = useState(false)

    const handleSearch = async (e?: React.FormEvent) => {
        e?.preventDefault()
        if (!query.trim()) return
        setSearching(true)
        setSelected(null)
        try {
            const res = await fetch(`/api/master-admin/users?q=${encodeURIComponent(query.trim())}`)
            const data = await res.json()
            if (!res.ok) throw new Error(data.error || "Search failed")
            setResults(Array.isArray(data) ? data : [])
            if (!data.length) {
                toast({ title: "No users found", description: "Try a different name, phone, email, or role." })
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" })
        } finally {
            setSearching(false)
        }
    }

    const handleReset = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!selected) return
        if (password.trim().length < 6) {
            toast({ title: "Error", description: "Password must be at least 6 characters.", variant: "destructive" })
            return
        }
        if (password !== confirmPassword) {
            toast({ title: "Error", description: "Passwords do not match.", variant: "destructive" })
            return
        }

        setSaving(true)
        try {
            const res = await fetch(`/api/master-admin/users/${selected.id}/password`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ password: password.trim() }),
            })
            const data = await res.json()
            if (!res.ok) throw new Error(data.error || "Failed to update password")

            toast({
                title: "Password updated",
                description: `${selected.name}'s password has been changed.`,
            })
            setPassword("")
            setConfirmPassword("")
            setSelected(null)
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" })
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-xl bg-gray-800 border-gray-700 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white flex items-center gap-2">
                                <KeyRound className="h-5 w-5 text-red-500" />
                                Reset Any User Password
                            </CardTitle>
                            <CardDescription className="text-gray-400">
                                Search by name, email, phone, or role (employee, engineer, service-center, etc.)
                            </CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="space-y-5">
                    <form onSubmit={handleSearch} className="flex gap-2">
                        <Input
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search users..."
                            className="bg-gray-700 border-gray-600 text-white"
                        />
                        <Button type="submit" disabled={searching} className="bg-red-600 hover:bg-red-700">
                            {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                        </Button>
                    </form>

                    {results.length > 0 && (
                        <div className="space-y-2 max-h-56 overflow-y-auto">
                            {results.map((user) => (
                                <button
                                    key={user.id}
                                    type="button"
                                    onClick={() => setSelected(user)}
                                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                                        selected?.id === user.id
                                            ? "bg-red-900/40 border-red-500"
                                            : "bg-gray-700 border-gray-600 hover:bg-gray-600"
                                    }`}
                                >
                                    <p className="font-medium text-white">{user.name}</p>
                                    <p className="text-sm text-gray-300">{user.email} · {user.phone}</p>
                                    <p className="text-xs text-gray-400 mt-1">
                                        {user.role} · {user.status}
                                        {user.firmName ? ` · ${user.firmName}` : ""}
                                    </p>
                                </button>
                            ))}
                        </div>
                    )}

                    {selected && (
                        <form onSubmit={handleReset} className="space-y-3 border-t border-gray-700 pt-4">
                            <p className="text-sm text-gray-300">
                                Setting new password for <span className="text-white font-medium">{selected.name}</span>
                            </p>
                            <div className="space-y-2">
                                <Label className="text-white">New Password</Label>
                                <Input
                                    type="password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    className="bg-gray-700 border-gray-600 text-white"
                                    required
                                    minLength={6}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Confirm Password</Label>
                                <Input
                                    type="password"
                                    value={confirmPassword}
                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                    className="bg-gray-700 border-gray-600 text-white"
                                    required
                                    minLength={6}
                                />
                            </div>
                            <div className="flex justify-end gap-2">
                                <Button type="button" variant="ghost" onClick={() => setSelected(null)} className="text-white hover:bg-gray-700">
                                    Cancel
                                </Button>
                                <Button type="submit" disabled={saving} className="bg-red-600 hover:bg-red-700">
                                    {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                                    Update Password
                                </Button>
                            </div>
                        </form>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}
