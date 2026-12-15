import { NextRequest } from "next/server";
import { getConfig } from "@/config/env";

/**
 * Verifies same-origin for mutating HTTP requests (CSRF protection).
 */
export function verifyOrigin(req: NextRequest): boolean {
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite === "cross-site") {
    return false;
  }

  const originHeader = req.headers.get("origin");
  const refererHeader = req.headers.get("referer");
  const hostHeader = req.headers.get("x-forwarded-host") || req.headers.get("host");

  let requestOrigin: string | null = originHeader;
  if (!requestOrigin && refererHeader) {
    try {
      requestOrigin = new URL(refererHeader).origin;
    } catch {
      return false;
    }
  }

  // Non-browser API clients in tests/curl without Origin or Referer:
  // If Sec-Fetch-Site is absent and neither Origin nor Referer is sent,
  // browsers always send Origin on cross-origin POSTs. Still, if Origin is present, strictly validate it.
  if (!requestOrigin) {
    return !secFetchSite || secFetchSite === "same-origin" || secFetchSite === "none";
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(requestOrigin);
  } catch {
    return false;
  }

  const cfg = getConfig();
  if (cfg.ALLOWED_ORIGINS.trim().length > 0) {
    const allowed = cfg.ALLOWED_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowed.includes(parsedOrigin.origin)) {
      return true;
    }
  }

  if (!hostHeader) return false;
  return parsedOrigin.host === hostHeader;
}

export function getClientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip") || "unknown";
}
