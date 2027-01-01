"use client";

import * as React from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { Eye, EyeOff } from "lucide-react";
import { BrandMark } from "@/components/shared/brand-logo";
import { validateEmail, validateName, validatePassword } from "@/lib/auth-shared";
import { FINTECH_EASE, FINTECH_SPRING } from "@/components/shared/motion";

type Mode = "checking" | "login" | "setup" | "mfa";

export default function LoginPage() {
  const [mode, setMode] = React.useState<Mode>("checking");
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [challengeToken, setChallengeToken] = React.useState<string | null>(null);
  const [mfaCode, setMfaCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [demoBusy, setDemoBusy] = React.useState(false);
  const [demoEnabled, setDemoEnabled] = React.useState(false);
  const [signupEnabled, setSignupEnabled] = React.useState(false);
  const [setupRequired, setSetupRequired] = React.useState(false);
  const [showPassword, setShowPassword] = React.useState(false);
  const [showConfirm, setShowConfirm] = React.useState(false);

  function nextPath(): string {
    const raw = new URLSearchParams(window.location.search).get("next") ?? "";
    // Only allow in-app paths, never another site.
    if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
    return "/dashboard";
  }

  React.useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    if (params.get("signedout") === "1") setNotice("You signed out.");

    fetch("/api/auth/session", { cache: "no-store" })
      .then((res) => res.json().catch(() => null))
      .then(
        (payload: {
          enabled?: boolean;
          demoEnabled?: boolean;
          signupEnabled?: boolean;
          signedIn?: boolean;
          setupRequired?: boolean;
        } | null) => {
          if (cancelled) return;
          if (!payload || payload.enabled === false) {
            // No database connected: the app runs in open local demo mode.
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload resets app state when no database is connected
            window.location.href = "/dashboard";
            return;
          }
          if (payload.signedIn) {
            window.location.href = nextPath();
            return;
          }
          setDemoEnabled(payload.demoEnabled !== false);
          setSignupEnabled(Boolean(payload.signupEnabled));
          setSetupRequired(Boolean(payload.setupRequired));
          const requestedCreate = new URLSearchParams(window.location.search).get("mode") === "create";
          setMode(payload.setupRequired || requestedCreate ? "setup" : "login");
        },
      )
      .catch(() => {
        if (!cancelled) {
          setMode("login");
          setError("Could not reach the server. Check your connection and try again.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (mode === "mfa") {
      if (!challengeToken || !mfaCode.trim()) {
        setError("Enter your 6-digit authenticator code or a recovery code.");
        return;
      }
      setBusy(true);
      try {
        const res = await fetch("/api/auth/mfa/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ challengeToken, code: mfaCode.trim() }),
        });
        const payload = (await res.json().catch(() => null)) as
          | { ok?: boolean; error?: string }
          | null;
        if (!res.ok || !payload?.ok) {
          setError(payload?.error ?? "Invalid verification code.");
          return;
        }
        window.location.href = nextPath();
      } catch {
        setError("Could not reach the server.");
      } finally {
        setBusy(false);
      }
      return;
    }

    if (mode === "setup") {
      const problem = validateName(name) ?? validateEmail(email) ?? validatePassword(password);
      if (problem) {
        setError(problem);
        return;
      }
      if (password !== confirm) {
        setError("The two passwords do not match.");
        return;
      }
    } else if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }

    const createEndpoint = setupRequired ? "/api/auth/setup" : "/api/auth/register";
    setBusy(true);
    try {
      const res = await fetch(mode === "setup" ? createEndpoint : "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "setup" ? { name, email, password } : { email, password },
        ),
      });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string; mfaRequired?: boolean; challengeToken?: string }
        | null;
      if (payload?.mfaRequired && payload.challengeToken) {
        setChallengeToken(payload.challengeToken);
        setMfaCode("");
        setMode("mfa");
        return;
      }
      if (!res.ok || !payload?.ok) {
        setError(payload?.error ?? (mode === "setup" ? "Could not create the account." : "Could not sign in."));
        return;
      }
      window.location.href = nextPath();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function onDemo() {
    setError(null);
    setNotice(null);
    setDemoBusy(true);
    try {
      const res = await fetch("/api/auth/demo", { method: "POST" });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null;
      if (!res.ok || !payload?.ok) {
        setError(payload?.error ?? "Could not open the demo account.");
        return;
      }
      window.location.href = nextPath();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setDemoBusy(false);
    }
  }

  const setup = mode === "setup";
  const mfa = mode === "mfa";
  const disabled = busy || demoBusy || mode === "checking";

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 left-1/2 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-[#CFA14D]/[0.10] blur-3xl dark:bg-[#CFA14D]/[0.12]"
      />
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.38, ease: FINTECH_EASE }}
        className="relative w-full max-w-[410px] rounded-[22px] border border-border bg-card p-6 shadow-[0_18px_48px_-24px_rgba(15,17,21,0.18)] sm:p-7 dark:shadow-[0_18px_48px_-24px_rgba(0,0,0,0.65)]"
      >
        <Link href="/" className="mb-6 flex w-fit items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B4832E]">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F2137] shadow-sm">
            <BrandMark tone="dark" className="h-7 w-7" />
          </div>
          <div>
            <p className="text-[14.5px] font-bold leading-none tracking-[0.14em] text-[#0F2137] dark:text-[#F8F9FA]">ASSET VAULT</p>
            <p className="mt-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#CBA154]">
              Personal Assets &amp; Private Loans
            </p>
          </div>
        </Link>

        <h1 className="font-display text-[26px] leading-tight text-foreground">
          {mode === "checking"
            ? "Checking sign-in…"
            : setup
              ? setupRequired
                ? "Create the owner account"
                : "Create account"
              : mfa
                ? "Two-factor verification"
                : "Sign in"}
        </h1>
        <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
          {setup
            ? setupRequired
              ? "No account exists yet. Create your owner account to sign in to clean personal and lending workspaces."
              : signupEnabled
                ? "Create your own private account. You get isolated personal and lending workspaces that never mix with anyone else's data."
                : "An owner account is already set up. Additional users must be added by the owner in Settings."
            : mfa
              ? `Enter the 6-digit code from your authenticator app or a recovery code for ${email}.`
              : "Use your email and password to open your records."}
        </p>

        {mode !== "checking" && !mfa ? (
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="mt-5 grid grid-cols-2 rounded-xl border border-border/80 bg-muted/50 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              disabled={busy || demoBusy}
              onClick={() => {
                setMode("login");
                setError(null);
                setNotice(null);
              }}
              className={`relative h-8 rounded-lg text-[12px] font-medium transition-colors ${
                mode === "login"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {mode === "login" ? (
                <motion.span
                  layoutId="login-tab-pill"
                  transition={FINTECH_SPRING}
                  className="absolute inset-0 rounded-lg bg-card shadow-sm ring-1 ring-border/70"
                />
              ) : null}
              <span className="relative z-10">Sign in</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "setup"}
              disabled={busy || demoBusy}
              onClick={() => {
                setMode("setup");
                setError(null);
                setNotice(null);
              }}
              className={`relative h-8 rounded-lg text-[12px] font-medium transition-colors ${
                mode === "setup"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {mode === "setup" ? (
                <motion.span
                  layoutId="login-tab-pill"
                  transition={FINTECH_SPRING}
                  className="absolute inset-0 rounded-lg bg-card shadow-sm ring-1 ring-border/70"
                />
              ) : null}
              <span className="relative z-10">Create account</span>
            </button>
          </div>
        ) : null}

        {mode === "checking" ? (
          <div className="mt-5 space-y-3 animate-pulse" aria-hidden="true">
            <div className="h-4 w-20 rounded bg-muted" />
            <div className="h-9 w-full rounded-md bg-muted" />
            <div className="h-4 w-20 rounded bg-muted" />
            <div className="h-9 w-full rounded-md bg-muted" />
            <div className="h-9 w-full rounded-md bg-muted" />
          </div>
        ) : setup && !setupRequired && !signupEnabled ? (
          <div className="mt-4 space-y-3 rounded-lg border border-border bg-muted/30 p-3.5 text-[12px] leading-relaxed text-muted-foreground">
            <p>
              For security, public self-registration is disabled after the owner account is created.
            </p>
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
              }}
              className="h-9 w-full rounded-xl bg-[#141518] px-3 text-[13px] font-medium text-white transition-colors hover:bg-[#262930] dark:bg-[#D4AA56] dark:text-[#0F1115]"
            >
              Go to sign in
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="mt-4 space-y-3" noValidate={false}>
            {mfa ? (
              <Field label="Authenticator or recovery code" htmlFor="mfa-code">
                <input
                  id="mfa-code"
                  name="mfa-code"
                  type="text"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  disabled={disabled}
                  placeholder="123456 or A1B2C-3D4E5"
                  className={`${inputClass} font-mono tracking-wider`}
                />
              </Field>
            ) : (
              <>
            {setup ? (
              <Field label="Your name" htmlFor="name">
                <input
                  id="name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  autoFocus
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={disabled}
                  className={inputClass}
                />
              </Field>
            ) : null}

            <Field label="Email" htmlFor="email">
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                autoFocus={!setup}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={disabled}
                className={inputClass}
              />
            </Field>

            <Field label="Password" htmlFor="password">
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={setup ? "new-password" : "current-password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={disabled}
                  className={`${inputClass} pr-9`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </Field>

            {setup ? (
              <>
                <p className="-mt-1 text-[11px] text-muted-foreground">
                  Use at least 8 characters, with at least one letter and one number.
                </p>
                <Field label="Confirm password" htmlFor="confirm-password">
                  <div className="relative">
                    <input
                      id="confirm-password"
                      name="confirm-password"
                      type={showConfirm ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      disabled={disabled}
                      className={`${inputClass} pr-9`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm((v) => !v)}
                      aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                    >
                      {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </Field>
              </>
            ) : null}
              </>
            )}

            {notice ? (
              <p role="status" className="text-[12px] text-emerald-700 dark:text-emerald-400">
                {notice}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-[12px] text-red-600 dark:text-red-400">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={
                disabled ||
                (mfa ? mfaCode.trim().length === 0 : password.length === 0 || email.trim().length === 0)
              }
              className="h-10 w-full rounded-xl bg-[#141518] px-3 text-[13.5px] font-medium text-white shadow-[0_1px_2px_rgba(15,17,21,0.22)] transition-all hover:bg-[#262930] active:scale-[0.985] disabled:opacity-60 dark:bg-[#D4AA56] dark:text-[#0F1115] dark:hover:bg-[#E2BF73]"
            >
              {busy
                ? setup
                  ? "Creating account…"
                  : mfa
                    ? "Verifying…"
                    : "Signing in…"
                : setup
                  ? setupRequired
                    ? "Create owner account"
                    : "Create account"
                  : mfa
                    ? "Verify & sign in"
                    : "Sign in"}
            </button>
            {mfa ? (
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setChallengeToken(null);
                  setMfaCode("");
                  setPassword("");
                  setError(null);
                }}
                disabled={busy}
                className="h-8 w-full rounded-md border border-border text-[12px] text-muted-foreground hover:bg-muted/40"
              >
                Back to sign in
              </button>
            ) : null}
          </form>
        )}

        {mode !== "checking" ? (
          <div className="mt-4 space-y-2 border-t border-border pt-4">
            {demoEnabled ? (
              <>
                <button
                  type="button"
                  onClick={() => void onDemo()}
                  disabled={disabled}
                  className="h-10 w-full rounded-xl border border-[#E6D6B8] bg-[#FBF8F1] px-3 text-[13px] font-medium text-[#75501B] transition-all hover:bg-[#F5ECDA] active:scale-[0.985] disabled:opacity-60 dark:border-[#75501B]/60 dark:bg-[#2B2214] dark:text-[#E8CB88] dark:hover:bg-[#382C18]"
                >
                  {demoBusy ? "Opening demo account…" : "Open demo account — no password"}
                </button>
                <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
                  One click. No sign-up. The demo account uses the same database, in its own separate
                  demo workspace with sample data. It never sees real workspace data.
                </p>
              </>
            ) : null}
            <p className="text-center text-[11px] text-muted-foreground">
              Have a reset token?{" "}
              <a href="/reset" className="underline">
                Set a new password
              </a>
            </p>
          </div>
        ) : null}
      </motion.div>
    </div>
  );
}

const inputClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-[12px] font-medium" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}
