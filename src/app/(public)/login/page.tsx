"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Lock, Mail, User } from "lucide-react";

type AuthMode = "signin" | "signup";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>("signin");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === "signin" ? "/api/auth/login" : "/api/auth/signup";
      const payload =
        mode === "signin"
          ? { email, password }
          : { displayName, email, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        error?: string;
        user?: { role: "PATIENT" | "RECEPTION" | "DOCTOR" };
      };

      if (!res.ok || !data.user) {
        setError(
          data.error ??
            (mode === "signin"
              ? "Sign in failed. Please check your credentials."
              : "Could not create your account. Please check your details.")
        );
        return;
      }

      if (data.user.role === "RECEPTION") {
        router.push("/reception");
      } else if (data.user.role === "DOCTOR") {
        router.push("/doctor");
      } else {
        router.push("/patient");
      }
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col justify-center items-center px-6 py-12 bg-light-surface">
      <div className="w-full max-w-md rounded-2xl bg-light-surface-bright border border-light-outline-variant p-8 flex flex-col gap-6 shadow-sm">
        <div className="flex items-center gap-3">
          <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="text-light-primary shrink-0"
          >
            <rect
              x="2"
              y="2"
              width="20"
              height="20"
              rx="6"
              fill="currentColor"
              fillOpacity="0.1"
            />
            <path
              d="M12 7V17M7 12H17"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          <div>
            <h1 className="font-headline text-2xl font-medium text-light-on-surface leading-tight">
              ShifaCare Family Clinic
            </h1>
            <p className="text-xs text-light-on-surface-variant">
              Islamabad · Patient &amp; Staff Portal
            </p>
          </div>
        </div>

        {/* Mode Switcher */}
        <div
          role="tablist"
          aria-label="Account access"
          className="grid grid-cols-2 rounded-full bg-light-surface-container-low p-1 border border-light-outline-variant"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signin"}
            onClick={() => switchMode("signin")}
            className={`rounded-full py-1.5 text-xs font-bold transition-colors cursor-pointer ${
              mode === "signin"
                ? "bg-light-primary text-light-on-primary"
                : "text-light-on-surface-variant hover:text-light-on-surface"
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signup"}
            onClick={() => switchMode("signup")}
            className={`rounded-full py-1.5 text-xs font-bold transition-colors cursor-pointer ${
              mode === "signup"
                ? "bg-light-primary text-light-on-primary"
                : "text-light-on-surface-variant hover:text-light-on-surface"
            }`}
          >
            New patient sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {mode === "signup" ? (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="displayName"
                className="text-xs font-bold text-light-on-surface"
              >
                Full name
              </label>
              <div className="flex items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-2.5 focus-within:border-light-primary focus-within:ring-1 focus-within:ring-light-primary">
                <User
                  className="w-4 h-4 text-light-on-surface-variant shrink-0"
                  aria-hidden="true"
                />
                <input
                  id="displayName"
                  name="displayName"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ayesha Khan"
                  className="w-full bg-transparent text-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none"
                />
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="email"
              className="text-xs font-bold text-light-on-surface"
            >
              Email address
            </label>
            <div className="flex items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-2.5 focus-within:border-light-primary focus-within:ring-1 focus-within:ring-light-primary">
              <Mail
                className="w-4 h-4 text-light-on-surface-variant shrink-0"
                aria-hidden="true"
              />
              <input
                id="email"
                name="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full bg-transparent text-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="password"
              className="text-xs font-bold text-light-on-surface"
            >
              Password
            </label>
            <div className="flex items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-2.5 focus-within:border-light-primary focus-within:ring-1 focus-within:ring-light-primary">
              <Lock
                className="w-4 h-4 text-light-on-surface-variant shrink-0"
                aria-hidden="true"
              />
              <input
                id="password"
                name="password"
                type="password"
                required
                minLength={mode === "signup" ? 8 : 1}
                autoComplete={
                  mode === "signin" ? "current-password" : "new-password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  mode === "signup"
                    ? "At least 8 characters (letters & numbers)"
                    : "Enter your password"
                }
                className="w-full bg-transparent text-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none"
              />
            </div>
          </div>

          {error ? (
            <div
              role="alert"
              className="rounded-lg bg-light-error-container px-3.5 py-2.5 text-xs font-bold text-light-on-error-container"
            >
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-full bg-light-primary text-light-on-primary py-2.5 px-5 text-sm font-bold transition-colors hover:bg-light-primary-container disabled:opacity-60 cursor-pointer"
          >
            {loading
              ? mode === "signin"
                ? "Signing in..."
                : "Creating account..."
              : mode === "signin"
                ? "Sign in"
                : "Create patient account"}
          </button>
        </form>

        <p className="text-[11px] text-center text-light-on-surface-variant">
          {mode === "signin"
            ? "New to ShifaCare? Switch to New patient sign up above to register."
            : "Already registered? Switch to Sign in above."}
        </p>
      </div>
    </div>
  );
}
