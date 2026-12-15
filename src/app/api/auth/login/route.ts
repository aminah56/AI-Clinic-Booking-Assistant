import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSql } from "@/db/client";
import { verifyPassword } from "@/auth/password";
import {
  buildSessionCookieOptions,
  createSession,
  type UserRole,
} from "@/auth/session";
import { checkRateLimit } from "@/auth/rateLimit";
import { getClientIp, verifyOrigin } from "@/auth/originCheck";

export const runtime = "nodejs";

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

// Precomputed valid bcrypt hash for constant-time rejection when user doesn't exist
const DUMMY_HASH =
  "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

export async function POST(req: NextRequest) {
  if (!verifyOrigin(req)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please provide a valid email and password." },
      { status: 400 }
    );
  }

  const emailLower = parsed.data.email.toLowerCase();
  const ip = getClientIp(req);

  const rl = await checkRateLimit(`login:${ip}:${emailLower}`, 20, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many login attempts. Please wait a minute and try again." },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      }
    );
  }

  const sql = getSql();
  const rows = await sql<{
    id: string;
    email: string;
    password_hash: string;
    role: UserRole;
    display_name: string;
  }[]>`
    select id, email, password_hash, role, display_name
    from users
    where email = ${emailLower}
    limit 1
  `;

  const user = rows[0];
  const passwordValid = await verifyPassword(
    parsed.data.password,
    user?.password_hash ?? DUMMY_HASH
  );

  if (!user || !passwordValid) {
    return NextResponse.json(
      { error: "Invalid email or password." },
      { status: 401 }
    );
  }

  const { token, expiresAt } = await createSession(user.id);
  const res = NextResponse.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      displayName: user.display_name,
    },
  });

  const cookieOpts = buildSessionCookieOptions(expiresAt);
  res.cookies.set(cookieOpts.name, token, cookieOpts);
  return res;
}
