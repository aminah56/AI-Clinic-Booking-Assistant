"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Clock, LogOut } from "lucide-react";

interface ClinicHeaderProps {
  clinicDateLabel: string;
  user: {
    displayName: string;
    email: string;
    role: string;
  };
  subtitle?: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function ClinicHeader({
  clinicDateLabel,
  user,
  subtitle,
}: ClinicHeaderProps) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-20 bg-light-surface-bright border-b border-light-outline-variant">
      <div className="max-w-[1360px] mx-auto px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <svg
              width="26"
              height="26"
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
            <span className="font-headline text-[18px] font-semibold text-light-on-surface">
              ShifaCare
            </span>
          </div>

          {subtitle ? (
            <span className="hidden md:inline-block pl-4 border-l border-light-outline-variant text-xs font-bold text-light-on-surface-variant">
              {subtitle}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-light-surface-container-low border border-light-outline-variant px-3 py-1 shrink-0">
            <Clock className="w-3.5 h-3.5 text-light-primary" aria-hidden="true" />
            <span className="font-mono text-[11px] font-medium text-light-on-surface tabular-nums">
              {clinicDateLabel}
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-2 pl-3 border-l border-light-outline-variant shrink-0">
            <div className="w-7 h-7 rounded-full bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
              <span className="text-[11px] font-bold">
                {getInitials(user.displayName)}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-xs font-bold text-light-on-surface leading-none">
                {user.displayName}
              </span>
              <span className="text-[11px] text-light-on-surface-variant leading-tight">
                {user.email}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="inline-flex items-center gap-1.5 rounded-full bg-light-surface-bright text-light-on-surface border border-light-outline-variant px-3.5 py-1.5 text-xs font-bold transition-colors hover:bg-light-surface-container-low disabled:opacity-60 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{signingOut ? "Signing out..." : "Sign out"}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
