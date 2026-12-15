import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSql } from "@/db/client";
import { hashPassword } from "@/auth/password";
import { buildSessionCookieOptions, createSession } from "@/auth/session";
import { checkRateLimit } from "@/auth/rateLimit";
import { getClientIp, verifyOrigin } from "@/auth/originCheck";

export const runtime = "nodejs";

const signupSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(80, "Full name must be 80 characters or fewer."),
  email: z.string().trim().email("Please enter a valid email address.").max(254),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password must be 128 characters or fewer.")
    .refine(
      (p) => /[A-Za-z]/.test(p) && /\d/.test(p),
      "Password must include at least one letter and one number."
    ),
});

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

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? "Invalid registration details.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  const ip = getClientIp(req);
  const rl = await checkRateLimit(`signup:${ip}`, 10, 300);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many registration attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const emailLower = parsed.data.email.toLowerCase();
  const displayName = parsed.data.displayName;
  const sql = getSql();

  const existing = await sql<{ id: string }[]>`
    select id from users where email = ${emailLower} limit 1
  `;
  if (existing.length > 0) {
    return NextResponse.json(
      { error: "An account with this email already exists. Please sign in instead." },
      { status: 409 }
    );
  }

  const clinics = await sql<{ id: string }[]>`
    select id from clinics limit 1
  `;
  if (!clinics[0]) {
    return NextResponse.json(
      { error: "Clinic is not initialized yet. Please contact reception." },
      { status: 503 }
    );
  }

  const passwordHash = await hashPassword(parsed.data.password);

  try {
    // Role is strictly hardcoded to PATIENT on public signup
    const inserted = await sql<{
      id: string;
      email: string;
      role: "PATIENT";
      display_name: string;
    }[]>`
      insert into users (clinic_id, email, password_hash, role, display_name)
      values (${clinics[0].id}, ${emailLower}, ${passwordHash}, 'PATIENT', ${displayName})
      returning id, email, role, display_name
    `;
    const user = inserted[0]!;
    const { token, expiresAt } = await createSession(user.id);

    const res = NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          displayName: user.display_name,
        },
      },
      { status: 201 }
    );
    const cookieOpts = buildSessionCookieOptions(expiresAt);
    res.cookies.set(cookieOpts.name, token, cookieOpts);
    return res;
  } catch (err: unknown) {
    const pgCode =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code)
        : "";
    if (pgCode === "23505") {
      return NextResponse.json(
        { error: "An account with this email already exists. Please sign in instead." },
        { status: 409 }
      );
    }
    throw err;
  }
}
