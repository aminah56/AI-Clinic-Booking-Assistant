import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    env: {
      NODE_ENV: "test",
      DATABASE_URL:
        process.env.DATABASE_URL ?? "postgresql://test:test@localhost:5432/shifacare_test",
      CLINIC_TIMEZONE: "Asia/Karachi",
      CLINIC_TODAY: "2026-12-15",
      ALLOW_DEMO: "true",
      SESSION_SECRET: "vitest-secret-key-at-least-32-characters-long",
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@db": path.resolve(__dirname, "db"),
    },
  },
});
