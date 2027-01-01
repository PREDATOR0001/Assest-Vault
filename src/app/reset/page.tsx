"use client";

import * as React from "react";
import Link from "next/link";
import { BrandMark } from "@/components/shared/brand-logo";
import { validatePassword } from "@/lib/auth-shared";

/** Finish a password reset with a one-time token from the workspace owner. */
export default function ResetPage() {
  const [token, setToken] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!token.trim()) {
      setError("Enter the reset token.");
      return;
    }
    const problem = validatePassword(next);
    if (problem) {
      setError(problem);
      return;
    }
    if (next !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim(), newPassword: next }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setError(payload?.error ?? "Could not reset the password.");
        return;
      }
      setDone(true);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F7F5] px-4 py-10 text-[#141518]">
      <div className="w-full max-w-[400px] rounded-[22px] border border-[#E6E4DE] bg-white p-7 shadow-[0_18px_48px_-24px_rgba(20,21,24,0.14)]">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F2137] shadow-sm">
            <BrandMark tone="dark" className="h-7 w-7" />
          </div>
          <div>
            <p className="text-[14.5px] font-bold leading-none tracking-[0.14em] text-[#0F2137]">ASSET VAULT</p>
            <p className="mt-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#CBA154]">
              Password reset
            </p>
          </div>
        </div>

        {done ? (
          <div className="space-y-3">
            <h1 className="font-display text-[24px] font-normal text-[#141518]">Password updated</h1>
            <p className="text-[12.5px] leading-relaxed text-[#5F6268]">
              Your password was changed and all old sessions were signed out. You can sign in now.
            </p>
            <Link
              href="/login"
              className="inline-flex h-10 w-full items-center justify-center rounded-xl bg-[#141518] px-3 text-[13.5px] font-medium text-white transition-colors hover:bg-[#262930]"
            >
              Go to sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-3">
            <h1 className="font-display text-[24px] font-normal text-[#141518]">Set a new password</h1>
            <p className="text-[12.5px] leading-relaxed text-[#5F6268]">
              Enter the one-time reset token from your workspace owner and choose a new password.
            </p>
            <div className="space-y-1">
              <label className="block text-[12px] font-medium" htmlFor="reset-token">
                Reset token
              </label>
              <input
                id="reset-token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                disabled={busy}
                autoComplete="off"
                className={inputClass}
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[12px] font-medium" htmlFor="reset-new">
                New password
              </label>
              <input
                id="reset-new"
                type="password"
                autoComplete="new-password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                disabled={busy}
                className={inputClass}
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[12px] font-medium" htmlFor="reset-confirm">
                Confirm new password
              </label>
              <input
                id="reset-confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                disabled={busy}
                className={inputClass}
              />
            </div>
            {error ? (
              <p role="alert" className="text-[12px] text-red-600 dark:text-red-400">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={busy}
              className="h-10 w-full rounded-xl bg-[#141518] px-3 text-[13.5px] font-medium text-white shadow-[0_1px_2px_rgba(20,21,24,0.22)] transition-all hover:bg-[#262930] active:scale-[0.985] disabled:opacity-60"
            >
              {busy ? "Saving…" : "Set new password"}
            </button>
            <p className="text-center text-[11px] text-[#5F6268]">
              <Link href="/login" className="underline hover:text-[#75501B]">
                Back to sign in
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

const inputClass =
  "h-10 w-full rounded-xl border border-[#E6E4DE] bg-white px-3 text-[13px] text-[#141518] outline-none focus-visible:border-[#B4832E] focus-visible:ring-2 focus-visible:ring-[#B4832E]/20 disabled:opacity-60";
