"use client"

import type React from "react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { Users, ArrowLeft, PlayCircle } from "lucide-react"
import { otpSentDescription, serverErrorText } from "@/components/auth/otp-message"
import { BrandMark, PoweredBy, useBrand } from "@/components/branding/brand-provider"

type UserChoice = {
  id: string;
  name: string;
  email: string;
  firmName: string;
  role?: string;
  phone?: string;
};

type ForgotStep = "identifier" | "select" | "otp" | "success";
type OtpLoginStep = "identifier" | "select" | "otp";

export function LoginForm() {
  const [identifier, setIdentifier] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [choices, setChoices] = useState<UserChoice[] | null>(null);
  const { login, applySession } = useAuth()
  const brand = useBrand()
  const { toast } = useToast()

  // Forgot password state
  const [forgotMode, setForgotMode] = useState(false)
  const [forgotStep, setForgotStep] = useState<ForgotStep>("identifier")
  const [forgotIdentifier, setForgotIdentifier] = useState("")
  const [forgotChoices, setForgotChoices] = useState<UserChoice[] | null>(null)
  const [selectedResetUser, setSelectedResetUser] = useState<UserChoice | null>(null)
  const [otp, setOtp] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [maskedPhone, setMaskedPhone] = useState("")

  const resetForgotState = () => {
    setForgotMode(false)
    setForgotStep("identifier")
    setForgotIdentifier("")
    setForgotChoices(null)
    setSelectedResetUser(null)
    setOtp("")
    setNewPassword("")
    setConfirmPassword("")
    setMaskedPhone("")
  }

  // OTP login state — same WhatsApp OTP template used for password reset and
  // service closure, just authenticating with it instead of resetting anything.
  const [otpLoginMode, setOtpLoginMode] = useState(false)
  const [otpLoginStep, setOtpLoginStep] = useState<OtpLoginStep>("identifier")
  const [otpLoginIdentifier, setOtpLoginIdentifier] = useState("")
  const [otpLoginChoices, setOtpLoginChoices] = useState<UserChoice[] | null>(null)
  const [otpLoginUser, setOtpLoginUser] = useState<UserChoice | null>(null)
  const [otpLoginCode, setOtpLoginCode] = useState("")
  const [otpLoginMaskedPhone, setOtpLoginMaskedPhone] = useState("")

  const resetOtpLoginState = () => {
    setOtpLoginMode(false)
    setOtpLoginStep("identifier")
    setOtpLoginIdentifier("")
    setOtpLoginChoices(null)
    setOtpLoginUser(null)
    setOtpLoginCode("")
    setOtpLoginMaskedPhone("")
  }

  const sendLoginOtp = async (user?: UserChoice) => {
    setLoading(true)
    try {
      const res = await fetch("/api/auth/login-otp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: otpLoginIdentifier.trim() || user?.phone,
          selectedUserId: user?.id,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(serverErrorText(data, "Failed to send OTP"))

      if (data.action === "select_user") {
        setOtpLoginChoices(data.choices)
        setOtpLoginStep("select")
        return
      }

      setOtpLoginUser({
        id: data.userId,
        name: user?.name || "",
        email: user?.email || "",
        firmName: user?.firmName || "",
        phone: data.phone || user?.phone,
      })
      setOtpLoginMaskedPhone(data.maskedPhone || "****")
      setOtpLoginStep("otp")
      toast({ title: "OTP sent", description: otpSentDescription(data, "login") })
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  const handleOtpLoginLookup = async (e: React.FormEvent) => {
    e.preventDefault()
    await sendLoginOtp()
  }

  const handleVerifyLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!otpLoginUser) return
    setLoading(true)
    try {
      const res = await fetch("/api/auth/login-otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selectedUserId: otpLoginUser.id,
          phone: otpLoginUser.phone,
          otp: otpLoginCode.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Verification failed")

      applySession(data.token, data.user, data.entitlements)
      toast({ title: "Login successful", description: `Welcome back to ${brand.name} Service Tracker.` })
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  const handleInitialSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    const result = await login({ identifier, password })

    if (result.success) {
      toast({
        title: "Login successful",
        description: `Welcome back to ${brand.name} Service Tracker.`,
      })
    } else if (result.action === 'select_user' && result.choices) {
      setChoices(result.choices);
    } else {
      toast({
        title: "Login failed",
        description: result.error || "Invalid credentials. Please check your email/phone and password.",
        variant: "destructive",
      })
    }
    setLoading(false)
  }

  const handleUserSelection = async (selectedUserId: string) => {
    setLoading(true);
    setChoices(null);

    const result = await login({ identifier, password, selectedUserId });

    if (result.success) {
      toast({
        title: "Login successful",
        description: `Welcome back to ${brand.name} Service Tracker.`,
      });
    } else {
      toast({
        title: "Login failed",
        description: result.error || "An error occurred. Please try again.",
        variant: "destructive",
      });
    }
    setLoading(false);
  }

  const handleForgotLookup = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const res = await fetch("/api/auth/forgot-password/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: forgotIdentifier.trim() }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(serverErrorText(data, "Lookup failed"))

      if (data.action === "select_user" && data.choices) {
        setForgotChoices(data.choices)
        setForgotStep("select")
      } else if (data.action === "single_user" && data.user) {
        await sendForgotOtp(data.user)
      }
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  const sendForgotOtp = async (user: UserChoice) => {
    setLoading(true)
    try {
      const res = await fetch("/api/auth/forgot-password/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: forgotIdentifier.trim() || user.phone,
          selectedUserId: user.id,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(serverErrorText(data, "Failed to send OTP"))

      if (data.action === "select_user") {
        setForgotChoices(data.choices)
        setForgotStep("select")
        return
      }

      setSelectedResetUser({
        ...user,
        phone: data.phone || user.phone,
      })
      setMaskedPhone(data.maskedPhone || "****")
      setForgotStep("otp")
      toast({ title: "OTP sent", description: otpSentDescription(data, "verification") })
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  const handleForgotReset = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedResetUser) return
    if (newPassword !== confirmPassword) {
      toast({ title: "Error", description: "Passwords do not match.", variant: "destructive" })
      return
    }
    if (newPassword.trim().length < 6) {
      toast({ title: "Error", description: "Password must be at least 6 characters.", variant: "destructive" })
      return
    }

    setLoading(true)
    try {
      const res = await fetch("/api/auth/forgot-password/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selectedUserId: selectedResetUser.id,
          phone: selectedResetUser.phone,
          otp: otp.trim(),
          newPassword: newPassword.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Reset failed")

      setForgotStep("success")
      toast({ title: "Success", description: data.message || "Password updated." })
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  // --- Forgot password screens ---
  if (forgotMode) {
    if (forgotStep === "select" && forgotChoices) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-900 p-4">
          <Card className="w-full max-w-md bg-gray-800 border-gray-700">
            <CardHeader>
              <CardTitle className="text-white text-center flex items-center justify-center gap-2">
                <Users className="h-6 w-6" /> Select Account
              </CardTitle>
              <CardDescription className="text-center text-gray-400">
                Multiple accounts found. Choose which password to reset.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {forgotChoices.map((choice) => (
                <button
                  key={choice.id}
                  onClick={() => sendForgotOtp(choice)}
                  disabled={loading}
                  className="w-full text-left p-4 rounded-lg bg-gray-700 hover:bg-gray-600 border border-gray-600 focus:outline-none focus:ring-2 focus:ring-red-500 transition-colors disabled:opacity-50"
                >
                  <p className="font-semibold text-white">{choice.name}</p>
                  <p className="text-sm text-gray-300">{choice.email}</p>
                  <p className="text-xs text-gray-400 mt-1">
                    Firm: {choice.firmName}{choice.role ? ` · ${choice.role}` : ""}
                  </p>
                </button>
              ))}
              <Button
                variant="outline"
                onClick={() => { setForgotStep("identifier"); setForgotChoices(null) }}
                className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent mt-4"
                disabled={loading}
              >
                Back
              </Button>
            </CardContent>
          </Card>
        </div>
      )
    }

    if (forgotStep === "otp" && selectedResetUser) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
          <Card className="w-full max-w-md bg-gray-800 border-gray-700">
            <CardHeader>
              <CardTitle className="text-2xl font-bold text-center text-white">Reset Password</CardTitle>
              <CardDescription className="text-center text-gray-300">
                Enter the OTP sent to WhatsApp ({maskedPhone}) for {selectedResetUser.name}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleForgotReset} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="otp" className="text-white">OTP</Label>
                  <Input
                    id="otp"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="bg-gray-700 border-gray-600 text-white text-center tracking-[0.4em] font-mono text-lg"
                    placeholder="------"
                    maxLength={6}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="newPassword" className="text-white">New Password</Label>
                  <Input
                    id="newPassword"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="bg-gray-700 border-gray-600 text-white"
                    required
                    minLength={6}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirmPassword" className="text-white">Confirm Password</Label>
                  <Input
                    id="confirmPassword"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="bg-gray-700 border-gray-600 text-white"
                    required
                    minLength={6}
                  />
                </div>
                <Button type="submit" className="w-full bg-red-600 hover:bg-red-700 text-white" disabled={loading || otp.length !== 6}>
                  {loading ? "Updating..." : "Update Password"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"
                  disabled={loading}
                  onClick={() => selectedResetUser && sendForgotOtp(selectedResetUser)}
                >
                  Resend OTP
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full text-gray-300 hover:bg-gray-700"
                  onClick={resetForgotState}
                  disabled={loading}
                >
                  <ArrowLeft className="h-4 w-4 mr-2" /> Back to Login
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )
    }

    if (forgotStep === "success") {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
          <Card className="w-full max-w-md bg-gray-800 border-gray-700">
            <CardHeader>
              <CardTitle className="text-2xl font-bold text-center text-white">Password Updated</CardTitle>
              <CardDescription className="text-center text-gray-300">
                You can now sign in with your new password.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                className="w-full bg-red-600 hover:bg-red-700 text-white"
                onClick={() => {
                  resetForgotState()
                  setPassword("")
                }}
              >
                Back to Sign In
              </Button>
            </CardContent>
          </Card>
        </div>
      )
    }

    // identifier step
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
        <Card className="w-full max-w-md bg-gray-800 border-gray-700">
          <CardHeader>
            <CardTitle className="text-2xl font-bold text-center text-white">Forgot Password</CardTitle>
            <CardDescription className="text-center text-gray-300">
              Enter your phone number or email. We&apos;ll send an OTP on WhatsApp.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleForgotLookup} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="forgotIdentifier" className="text-white">Phone or Email</Label>
                <Input
                  id="forgotIdentifier"
                  type="text"
                  placeholder="9876543210 or you@example.com"
                  value={forgotIdentifier}
                  onChange={(e) => setForgotIdentifier(e.target.value)}
                  className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400"
                  required
                />
              </div>
              <Button type="submit" className="w-full bg-red-600 hover:bg-red-700 text-white" disabled={loading}>
                {loading ? "Checking..." : "Continue"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full text-gray-300 hover:bg-gray-700"
                onClick={resetForgotState}
                disabled={loading}
              >
                <ArrowLeft className="h-4 w-4 mr-2" /> Back to Login
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    )
  }

  // --- OTP login screens ---
  if (otpLoginMode) {
    if (otpLoginStep === "select" && otpLoginChoices) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-900 p-4">
          <Card className="w-full max-w-md bg-gray-800 border-gray-700">
            <CardHeader>
              <CardTitle className="text-white text-center flex items-center justify-center gap-2">
                <Users className="h-6 w-6" /> Select Account
              </CardTitle>
              <CardDescription className="text-center text-gray-400">
                Multiple accounts found. Choose which one to sign in to.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {otpLoginChoices.map((choice) => (
                <button
                  key={choice.id}
                  onClick={() => sendLoginOtp(choice)}
                  disabled={loading}
                  className="w-full text-left p-4 rounded-lg bg-gray-700 hover:bg-gray-600 border border-gray-600 focus:outline-none focus:ring-2 focus:ring-red-500 transition-colors disabled:opacity-50"
                >
                  <p className="font-semibold text-white">{choice.name}</p>
                  <p className="text-sm text-gray-300">{choice.email}</p>
                  <p className="text-xs text-gray-400 mt-1">
                    Firm: {choice.firmName}{choice.role ? ` · ${choice.role}` : ""}
                  </p>
                </button>
              ))}
              <Button
                variant="outline"
                onClick={() => { setOtpLoginStep("identifier"); setOtpLoginChoices(null) }}
                className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent mt-4"
                disabled={loading}
              >
                Back
              </Button>
            </CardContent>
          </Card>
        </div>
      )
    }

    if (otpLoginStep === "otp" && otpLoginUser) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
          <Card className="w-full max-w-md bg-gray-800 border-gray-700">
            <CardHeader>
              <CardTitle className="text-2xl font-bold text-center text-white">Enter OTP</CardTitle>
              <CardDescription className="text-center text-gray-300">
                Enter the code sent to WhatsApp ({otpLoginMaskedPhone}){otpLoginUser.name ? ` for ${otpLoginUser.name}` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleVerifyLoginOtp} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="otpLoginCode" className="text-white">OTP</Label>
                  <Input
                    id="otpLoginCode"
                    value={otpLoginCode}
                    onChange={(e) => setOtpLoginCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="bg-gray-700 border-gray-600 text-white text-center tracking-[0.4em] font-mono text-lg"
                    placeholder="------"
                    maxLength={6}
                    required
                  />
                </div>
                <Button type="submit" className="w-full bg-red-600 hover:bg-red-700 text-white" disabled={loading || otpLoginCode.length !== 6}>
                  {loading ? "Verifying..." : "Sign In"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"
                  disabled={loading}
                  onClick={() => sendLoginOtp(otpLoginUser)}
                >
                  Resend OTP
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full text-gray-300 hover:bg-gray-700"
                  onClick={resetOtpLoginState}
                  disabled={loading}
                >
                  <ArrowLeft className="h-4 w-4 mr-2" /> Back to Login
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )
    }

    // identifier step
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4">
        <Card className="w-full max-w-md bg-gray-800 border-gray-700">
          <CardHeader>
            <CardTitle className="text-2xl font-bold text-center text-white">Sign In with OTP</CardTitle>
            <CardDescription className="text-center text-gray-300">
              Enter your phone number or email. We&apos;ll send a code on WhatsApp.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleOtpLoginLookup} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="otpLoginIdentifier" className="text-white">Phone or Email</Label>
                <Input
                  id="otpLoginIdentifier"
                  type="text"
                  placeholder="9876543210 or you@example.com"
                  value={otpLoginIdentifier}
                  onChange={(e) => setOtpLoginIdentifier(e.target.value)}
                  className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400"
                  required
                />
              </div>
              <Button type="submit" className="w-full bg-red-600 hover:bg-red-700 text-white" disabled={loading}>
                {loading ? "Sending..." : "Send OTP"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full text-gray-300 hover:bg-gray-700"
                onClick={resetOtpLoginState}
                disabled={loading}
              >
                <ArrowLeft className="h-4 w-4 mr-2" /> Back to Login
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Login account selection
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
          {brand.singleFirm ? <FirmSupportFooter className="pt-4 border-t border-gray-700" /> : (
            <CardFooter className="flex flex-col items-center justify-center text-center text-xs text-gray-400 pt-4 border-t border-gray-700">
              <p>Having trouble logging in?</p>
              <p>Contact support at <a href="tel:+919026154436" className="font-medium text-red-500 hover:underline">+91-9026154436</a></p>
          </CardFooter>
          )}
        </Card>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center bg-gray-900 py-12 px-4 sm:px-6 lg:px-8">
      {/* The public product tutorial (app/tutorial/route.ts). SaaS only: a single-firm install has none. */}
      {!brand.singleFirm && (
        // eslint-disable-next-line @next/next/no-html-link-for-pages -- /tutorial is a whole page served by a route handler, not a Next page
        <a
          href="/tutorial"
          className="absolute top-2 right-4 inline-flex items-center gap-2 rounded-md border border-red-600 px-3 py-1.5 text-sm font-medium text-red-400 hover:bg-red-600 hover:text-white transition-colors"
        >
          <PlayCircle className="h-4 w-4" />
          Tutorial
        </a>
      )}
      <Card className="w-full max-w-md bg-gray-800 border-gray-700">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold text-center text-white">{brand.singleFirm ? <BrandMark size={40} className="justify-center flex-col sm:flex-row" /> : "SmartCare"}</CardTitle>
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
              <div className="flex items-center justify-between">
                <Label htmlFor="password" className="text-white">
                  Password
                </Label>
                <button
                  type="button"
                  className="text-xs text-red-400 hover:text-red-300 hover:underline"
                  onClick={() => {
                    setForgotMode(true)
                    setForgotIdentifier(identifier)
                    setForgotStep("identifier")
                  }}
                >
                  Forgot password?
                </button>
              </div>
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
            <Button
              type="button"
              variant="outline"
              className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"
              disabled={loading}
              onClick={() => {
                setOtpLoginMode(true)
                setOtpLoginIdentifier(identifier)
                setOtpLoginStep("identifier")
              }}
            >
              Sign in with OTP instead
            </Button>
          </form>
        </CardContent>
        {brand.singleFirm ? <FirmSupportFooter className="pt-4 mt-4 border-t border-gray-700" /> : (
          <CardFooter className="flex flex-col items-center justify-center text-center text-xs text-gray-400 pt-4 mt-4 border-t border-gray-700">
            <p>Having trouble logging in or subscription expired?</p>
            <p>Contact support at: <a href="tel:+919026154436" className="font-medium text-red-500 hover:underline">+91-9026154436</a></p>
            <p>Email: <a href="mailto:smartcare471@gmail.com" className="font-medium text-red-500 hover:underline">smartcare471@gmail.com</a></p>
        </CardFooter>
        )}
      </Card>
    </div>
  )
}


/** Single-firm sign-in help: no SaaS support numbers or subscription wording. Shows the firm's own contact when the instance has one. */
function FirmSupportFooter({ className }: { className: string }) {
  const { contact } = useBrand()
  return (
    <CardFooter className={`flex flex-col items-center justify-center text-center text-xs text-gray-400 gap-1 ${className}`}>
      <p>Having trouble signing in? Ask your administrator.</p>
      {contact.phone && <p>Phone: <a href={`tel:${contact.phone}`} className="font-medium text-red-500 hover:underline">{contact.phone}</a></p>}
      {contact.email && <p>Email: <a href={`mailto:${contact.email}`} className="font-medium text-red-500 hover:underline">{contact.email}</a></p>}
      <PoweredBy className="text-xs text-gray-500 pt-2" />
    </CardFooter>
  )
}
