"use client"

import type React from "react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card" // <-- IMPORTED CardFooter
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { User, Users } from "lucide-react"

// Define a type for the user choices returned by the API
type UserChoice = {
  id: string;
  name: string;
  email: string;
  firmName: string;
};

export function LoginForm() {
  const [identifier, setIdentifier] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [choices, setChoices] = useState<UserChoice[] | null>(null);
  const { login } = useAuth()
  const { toast } = useToast()

  const handleInitialSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    const result = await login({ identifier, password })

    if (result.success) {
      toast({
        title: "Login successful",
        description: "Welcome back to SmartCare Service Tracker.",
      })
    } else if (result.action === 'select_user' && result.choices) {
      // If ambiguity is detected, show the selection modal
      setChoices(result.choices);
    } else {
      // --- MODIFIED BLOCK: Display the error message from the API ---
      toast({
        title: "Login failed",
        description: result.error || "Invalid credentials. Please check your email/phone and password.",
        variant: "destructive",
      })
      // --- END MODIFICATION ---
    }
    setLoading(false)
  }

  const handleUserSelection = async (selectedUserId: string) => {
    setLoading(true);
    setChoices(null); // Close the modal immediately

    const result = await login({ identifier, password, selectedUserId });

    if (result.success) {
      toast({
        title: "Login successful",
        description: "Welcome back to SmartCare Service Tracker.",
      });
    } else {
      // --- MODIFIED BLOCK: Also handle errors here ---
      toast({
        title: "Login failed",
        description: result.error || "An error occurred. Please try again.",
        variant: "destructive",
      });
      // --- END MODIFICATION ---
    }
    setLoading(false);
  }

  // If choices are available, render the selection modal instead of the login form
  if (choices) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-900 p-4">
        <Card className="w-full max-w-md bg-gray-800 border-gray-700">
          <CardHeader>
            <CardTitle className="text-white text-center flex items-center justify-center gap-2">
              <Users className="h-6 w-6" /> Select Your Account
            </CardTitle>
            <CardDescription className="text-center text-gray-400">
              Multiple accounts were found with this phone number. Please choose the correct account to continue.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {choices.map((choice) => (
              <button
                key={choice.id}
                onClick={() => handleUserSelection(choice.id)}
                disabled={loading}
                className="w-full text-left p-4 rounded-lg bg-gray-700 hover:bg-gray-600 border border-gray-600 focus:outline-none focus:ring-2 focus:ring-red-500 transition-colors disabled:opacity-50"
              >
                <p className="font-semibold text-white">{choice.name}</p>
                <p className="text-sm text-gray-300">{choice.email}</p>
                <p className="text-xs text-gray-400 mt-1">Firm: {choice.firmName}</p>
              </button>
            ))}
            <Button
              variant="outline"
              onClick={() => setChoices(null)}
              className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent mt-4"
              disabled={loading}
            >
              Back to Login
            </Button>
          </CardContent>
          {/* --- ADDED CONTACT FOOTER HERE AS WELL --- */}
          <CardFooter className="flex flex-col items-center justify-center text-center text-xs text-gray-400 pt-4 border-t border-gray-700">
              <p>Having trouble logging in?</p>
              <p>Contact support at <a href="tel:+919598413413" className="font-medium text-red-500 hover:underline">+91-9598413413</a></p>
          </CardFooter>
          {/* --- END ADDITION --- */}
        </Card>
      </div>
    );
  }

  // Default login form
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4 sm:px-6 lg:px-8">
      <Card className="w-full max-w-md bg-gray-800 border-gray-700">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold text-center text-white">SmartCare</CardTitle>
          <CardDescription className="text-center text-gray-300">
            Service Status Tracker - Sign in to your account
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleInitialSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="identifier" className="text-white">
                Username or Phone Number
              </Label>
              <Input
                id="identifier"
                type="text"
                placeholder="ansh or 1234567890"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password" className="text-white">
                Password
              </Label>
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="bg-gray-700 border-gray-600 text-white"
                required
              />
            </div>
            <Button type="submit" className="w-full bg-red-600 hover:bg-red-700 text-white" disabled={loading}>
              {loading ? "Signing in..." : "Sign In"}
            </Button>
          </form>
        </CardContent>
        {/* --- ADDED CONTACT FOOTER --- */}
        <CardFooter className="flex flex-col items-center justify-center text-center text-xs text-gray-400 pt-4 mt-4 border-t border-gray-700">
            <p>Having trouble logging in or subscription expired?</p>
            <p>Contact support at: <a href="tel:+919598413413" className="font-medium text-red-500 hover:underline">+91-9598413413</a></p>
            <p>Email: <a href="mailto:smartcare471@gmail.com" className="font-medium text-red-500 hover:underline">smartcare471@gmail.com</a></p>
        </CardFooter>
        {/* --- END ADDITION --- */}
      </Card>
    </div>
  )
}