"use client";

import { useState } from "react";
import Link from "next/link";
import { createSupabaseBrowser } from "@/lib/supabase/client";

// Landing page for password-reset emails: Supabase signs the user in via the
// recovery link; this page sets the new password.
export default function ResetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Passwords do not match");
      return;
    }
    setBusy(true);
    try {
      const supabase = createSupabaseBrowser();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      window.location.assign("/dashboard");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Reset failed — the link may have expired. Request a new one from the login page."
      );
      setBusy(false);
    }
  }

  return (
    <main className="flex-1 flex items-center justify-center px-6 py-16">
      <div className="w-full max-w-sm">
        <Link
          href="/"
          className="block text-center text-sm font-medium tracking-widest uppercase text-indigo-900"
        >
          ScholarLens
        </Link>
        <h1 className="mt-3 text-center font-serif text-2xl font-semibold text-stone-900">
          Set a new password
        </h1>

        <form
          onSubmit={submit}
          className="mt-8 rounded-lg border border-stone-200 bg-white p-6 space-y-4"
        >
          <label className="block">
            <span className="text-sm font-medium text-stone-700">New password</span>
            <input
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-stone-700">Confirm password</span>
            <input
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
            />
          </label>

          {error && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-md bg-indigo-950 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
          >
            {busy ? "Saving…" : "Set password"}
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-stone-600">
          <Link href="/login" className="font-medium text-indigo-900 hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
