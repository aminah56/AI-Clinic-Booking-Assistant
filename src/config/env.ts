import { DateTime } from "luxon";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required").refine(
    (v) => v.startsWith("postgres://") || v.startsWith("postgresql://"),
    "DATABASE_URL must be a postgres:// or postgresql:// connection string"
  ),
  CLINIC_TIMEZONE: z.string().default("Asia/Karachi").refine((tz) => {
    return DateTime.now().setZone(tz).isValid;
  }, "CLINIC_TIMEZONE must be a valid IANA timezone"),
  CLINIC_TODAY: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "CLINIC_TODAY must be YYYY-MM-DD")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  ALLOW_DEMO: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters"),
  ALLOWED_ORIGINS: z.string().optional().default(""),
  AI_API_URL: z
    .string()
    .url("AI_API_URL must be a valid URL")
    .default("https://api.x.ai/v1/chat/completions"),
  AI_API_KEY: z.string().optional().default(""),
  AI_API_KEY_BACKUP: z.string().optional().default(""),
  AI_MODEL: z.string().default("grok-3-mini"),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
});

export type AppConfig = z.infer<typeof envSchema>;

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (cachedConfig) return cachedConfig;

  const isBuildPhase =
    process.env.NEXT_PHASE === "phase-production-build" ||
    process.env.npm_lifecycle_event === "build" ||
    process.env.VERCEL_ENV === undefined && process.env.CI === "1" && !process.env.DATABASE_URL;
  const resolvedApiKey =
    process.env.GROK_API_KEY?.trim() ||
    process.env.XAI_API_KEY?.trim() ||
    process.env.AI_API_KEY?.trim() ||
    "";

  const raw = {
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL:
      process.env.DATABASE_URL ??
      (isBuildPhase ? "postgresql://build:build@localhost:5432/build" : undefined),
    CLINIC_TIMEZONE: process.env.CLINIC_TIMEZONE ?? "Asia/Karachi",
    CLINIC_TODAY: process.env.CLINIC_TODAY,
    ALLOW_DEMO: process.env.ALLOW_DEMO ?? "false",
    SESSION_SECRET:
      process.env.SESSION_SECRET ??
      (isBuildPhase ? "build-phase-placeholder-secret-32-chars-min" : undefined),
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
    AI_API_URL: process.env.AI_API_URL || "https://api.x.ai/v1/chat/completions",
    AI_API_KEY: resolvedApiKey,
    AI_API_KEY_BACKUP: process.env.AI_API_KEY_BACKUP ?? "",
    AI_MODEL: process.env.AI_MODEL || "grok-3-mini",
    AI_TIMEOUT_MS: process.env.AI_TIMEOUT_MS || "8000",
  };

  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  if (
    !isBuildPhase &&
    parsed.data.NODE_ENV === "production" &&
    parsed.data.SESSION_SECRET.startsWith("TODO_USER_")
  ) {
    throw new Error(
      "Invalid environment configuration: SESSION_SECRET must not use a TODO placeholder in production"
    );
  }

  if (!isBuildPhase) {
    cachedConfig = parsed.data;
  }
  return parsed.data;
}

export const config = new Proxy({} as AppConfig, {
  get(_target, prop: keyof AppConfig) {
    return getConfig()[prop];
  },
});

/**
 * Clinic clock: returns frozen CLINIC_TODAY at 09:00 in clinic timezone when CLINIC_TODAY is set,
 * or live clinic time when unset. Used ONLY for rules, calendar, and past-slot checks.
 */
export function clinicNow(): DateTime {
  const cfg = getConfig();
  if (cfg.CLINIC_TODAY) {
    const dt = DateTime.fromISO(cfg.CLINIC_TODAY, { zone: cfg.CLINIC_TIMEZONE }).set({
      hour: 9,
      minute: 0,
      second: 0,
      millisecond: 0,
    });
    if (!dt.isValid) {
      throw new Error("Invalid CLINIC_TODAY date");
    }
    return dt;
  }
  return DateTime.now().setZone(cfg.CLINIC_TIMEZONE);
}

/**
 * Real wall clock in UTC. Used ONLY for session expiry, pending-action expiry, rate limits, and logs.
 */
export function now(): DateTime {
  return DateTime.now().toUTC();
}

export function resetConfigCacheForTests(): void {
  cachedConfig = null;
}
