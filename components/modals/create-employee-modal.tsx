"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { X } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { useEntitlements, permissionPickerState, readApiError } from "@/components/entitlements"

interface CreateEmployeeModalProps {
  onClose: () => void
  onSubmit: () => void
}

export function CreateEmployeeModal({ onClose, onSubmit }: CreateEmployeeModalProps) {
  const { user } = useAuth()
  const { toast } = useToast()
  const { entitlements, describeError } = useEntitlements()
  // Only keys of modules the firm has are offered (a key of an off module would be refused with 400).
  const picker = permissionPickerState(entitlements)
  const [formError, setFormError] = useState<string | null>(null)
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    phone: "",
    password: "",
  })
  // Full access by default — a new employee behaves exactly like today unless the
  // firm admin deliberately narrows it here.
  const [permissions, setPermissions] = useState<string[]>(() => permissionPickerState(entitlements).available.map((p) => p.key))
  const [loading, setLoading] = useState(false)

  const handleInputChange = (field: string, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

  const togglePermission = (key: string) => {
    setPermissions((prev) => prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key])
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    // Add event listener when the modal is mounted
    document.addEventListener('keydown', handleKeyDown);

    // Remove event listener when the modal is unmounted
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setFormError(null)

    try {
      const response = await fetch("/api/firm-admin/employees", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...formData, firmId: user?.firmId, permissions: permissions.filter((k) => picker.available.some((p) => p.key === k)) }),
      })

      if (response.ok) {
        onSubmit()
        toast({
          title: "Employee Created",
          description: `Employee account for ${formData.name} has been created successfully.`,
        })
      } else {
        const body = await readApiError(response)
        const described = describeError(body)
        if (described.code === "MODULE_NOT_ENABLED") {
          setFormError(described.message) // shown inline, next to the picker
          return
        }
        throw new Error(body.error ? described.message : "Failed to create employee")
      }
    } catch (error) {
      toast({
        title: "Error",
        description: error instanceof Error && error.message !== "Failed to create employee" ? error.message : "Failed to create employee account. Please try again.",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <Card className="w-full max-w-2xl bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
        <CardHeader>
          <div className="flex justify-between items-center">
            <div>
              <CardTitle className="text-white">Create Employee</CardTitle>
              <CardDescription className="text-gray-400">Add a new employee to your firm</CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name" className="text-white">
                  Name *
                </Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => handleInputChange("name", e.target.value)}
                  className="bg-gray-700 border-gray-600 text-white"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="username" className="text-white">
                  Username *
                </Label>
                <Input
                  id="username"
                  type="text"
                  value={formData.email}
                  onChange={(e) => handleInputChange("email", e.target.value)}
                  className="bg-gray-700 border-gray-600 text-white"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="phone" className="text-white">
                  Phone *
                </Label>
                <Input
                  id="phone"
                  value={formData.phone}
                  onChange={(e) => handleInputChange("phone", e.target.value)}
                  className="bg-gray-700 border-gray-600 text-white"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password" className="text-white">
                  Password *
                </Label>
                <Input
                  id="password"
                  type="password"
                  value={formData.password}
                  onChange={(e) => handleInputChange("password", e.target.value)}
                  className="bg-gray-700 border-gray-600 text-white"
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-white">Module Access</Label>
              <p className="text-xs text-gray-400">
                Which tabs this employee can use. All are checked by default — uncheck any this employee shouldn&apos;t see or access.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-md border border-gray-700 bg-gray-900/40 p-3">
                {picker.available.map((perm) => (
                  <label key={perm.key} className="flex items-center gap-2 text-sm text-gray-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permissions.includes(perm.key)}
                      onChange={() => togglePermission(perm.key)}
                      className="h-4 w-4"
                    />
                    {perm.label}
                  </label>
                ))}
              </div>
              {picker.note && <p className="text-xs text-amber-200 rounded-md border border-amber-500/40 bg-amber-500/10 p-2">{picker.note}</p>}
              {formError && <p role="alert" className="text-sm text-red-400">{formError}</p>}
            </div>

            <div className="flex justify-end space-x-4 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"
              >
                Cancel
              </Button>
              <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700">
                {loading ? "Creating..." : "Create Employee"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
