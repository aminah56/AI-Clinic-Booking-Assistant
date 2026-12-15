import { now } from "@/config/env";
import { getSql } from "@/db/client";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Stateless PostgreSQL-backed sliding-bucket rate limiter.
 * Uses real wall clock `now()`.
 */
export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  const sql = getSql();
  const current = now();
  const epochSec = Math.floor(current.toSeconds());
  const bucketStartSec = epochSec - (epochSec % windowSeconds);
  const windowStartIso = new Date(bucketStartSec * 1000).toISOString();
  const retryAfterSeconds = Math.max(1, bucketStartSec + windowSeconds - epochSec);

  const rows = await sql<{ count: number }[]>`
    insert into rate_limits (key, window_start, count)
    values (${key}, ${windowStartIso}::timestamptz, 1)
    on conflict (key, window_start) do update set
      count = rate_limits.count + 1
    returning count
  `;

  const count = rows[0]?.count ?? 1;
  return {
    allowed: count <= maxRequests,
    remaining: Math.max(0, maxRequests - count),
    retryAfterSeconds,
  };
}
