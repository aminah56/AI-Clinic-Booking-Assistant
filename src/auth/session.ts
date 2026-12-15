import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getConfig, now } from "@/config/env";
import { getSql } from "@/db/client";

export type UserRole = "PATIENT" | "RECEPTION" | "DOCTOR";

export interface SessionUser {
  sessionId: string;
  userId: string;
  clinicId: string;
  email: string;
  role: UserRole;
  displayName: string;
}

export const SESSION_COOKIE_NAME = "shifacare_session";
const SESSION_TTL_HOURS = 24;

export function hashSessionToken(token: string): string {
  const cfg = getConfig();
  return crypto
    .createHmac("sha256", cfg.SESSION_SECRET)
    .update(token)
    .digest("hex");
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export async function createSession(userId: string): Promise<{
  token: string;
  expiresAt: Date;
}> {
  const sql = getSql();
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = now().plus({ hours: SESSION_TTL_HOURS }).toJSDate();

  await sql`
    insert into sessions (user_id, token_hash, expires_at)
    values (${userId}, ${tokenHash}, ${expiresAt.toISOString()}::timestamptz)
  `;

  return { token, expiresAt };
}

export async function deleteSessionByToken(token: string): Promise<void> {
  const sql = getSql();
  const tokenHash = hashSessionToken(token);
  await sql`delete from sessions where token_hash = ${tokenHash}`;
}

export async function getSessionFromToken(
  token: string | undefined | null
): Promise<SessionUser | null> {
  if (!token || token.length < 32) return null;

  const sql = getSql();
  const tokenHash = hashSessionToken(token);
  const currentUtc = now().toISO()!;

  const rows = await sql<{
    session_id: string;
    user_id: string;
    clinic_id: string;
    email: string;
    role: UserRole;
    display_name: string;
  }[]>`
    select
      s.id as session_id,
      u.id as user_id,
      u.clinic_id,
      u.email,
      u.role,
      u.display_name
    from sessions s
    join users u on u.id = s.user_id
    where s.token_hash = ${tokenHash}
      and s.expires_at > ${currentUtc}::timestamptz
    limit 1
  `;

  const row = rows[0];
  if (!row) return null;

  return {
    sessionId: row.session_id,
    userId: row.user_id,
    clinicId: row.clinic_id,
    email: row.email,
    role: row.role,
    displayName: row.display_name,
  };
}

export async function getCurrentSession(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return getSessionFromToken(token);
}

export async function requireRole(
  allowedRoles: UserRole[]
): Promise<{ user: SessionUser } | { error: "UNAUTHORIZED" | "FORBIDDEN" }> {
  const user = await getCurrentSession();
  if (!user) return { error: "UNAUTHORIZED" };
  if (!allowedRoles.includes(user.role)) return { error: "FORBIDDEN" };
  return { user };
}

export function buildSessionCookieOptions(expiresAt: Date) {
  const cfg = getConfig();
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: cfg.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  };
}
