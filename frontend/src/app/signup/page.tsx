"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiClientError } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function SignupPage() {
  const router = useRouter();
  const { signUp } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    setSubmitting(true);
    try {
      await signUp(name.trim(), email.trim(), password);
      router.push("/");
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to create your account. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F4F5F7] px-4 py-8">
      <div className="mb-6 flex items-center gap-3">
        <Link href="/" className="flex items-center gap-[10px] focus:outline-none">
          <span
            className="text-[32px] font-semibold tracking-[-0.02em] text-[#0B5CFF] leading-none"
            style={{ fontFamily: '"Trebuchet MS", "Segoe UI", "Inter", system-ui, sans-serif' }}
          >
            zoom
          </span>
          <span className="h-[22px] w-[1px] bg-[#CDD2D9]" aria-hidden="true" />
          <span className="text-[20px] font-semibold tracking-[-0.015em] text-[#1D1F23] leading-none">
            Workplace
          </span>
        </Link>
      </div>

      <div className="w-full max-w-[400px] rounded-[12px] border border-[#E5E7EB] bg-white p-6 sm:p-7 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <h1 className="text-[22px] font-semibold tracking-[-0.015em] text-[#131619]">
          Create Account
        </h1>
        <p className="mt-1 text-[13px] text-[#6E7680]">
          Optional account for syncing meetings across devices.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="signup-name" className="mb-1.5 block text-[12.5px] font-medium text-[#374151]">
              Full Name
            </label>
            <Input
              id="signup-name"
              type="text"
              autoComplete="name"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
            />
          </div>

          <div>
            <label htmlFor="signup-email" className="mb-1.5 block text-[12.5px] font-medium text-[#374151]">
              Email Address
            </label>
            <Input
              id="signup-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
            />
          </div>

          <div>
            <label htmlFor="signup-password" className="mb-1.5 block text-[12.5px] font-medium text-[#374151]">
              Password
            </label>
            <Input
              id="signup-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[12.5px] text-[#B91C1C]">
              {error}
            </p>
          )}

          <Button type="submit" className="w-full h-[40px]" disabled={submitting}>
            {submitting ? "Creating account…" : "Sign Up"}
          </Button>
        </form>

        <div className="mt-5 flex flex-col gap-2.5 border-t border-[#EEF0F3] pt-4 text-center text-[13px] text-[#6E7680]">
          <p>
            Already have an account?{" "}
            <Link href="/login" className="font-medium text-[#0E72ED] hover:underline">
              Sign in
            </Link>
          </p>
          <Link href="/" className="font-medium text-[#4B5563] hover:text-[#131619] hover:underline">
            Continue as Guest
          </Link>
        </div>
      </div>
    </div>
  );
}
