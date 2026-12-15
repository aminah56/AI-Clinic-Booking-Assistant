import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { getConfig } from "../src/config/env";

async function runMigrations() {
  const cfg = getConfig();
  const sql = postgres(cfg.DATABASE_URL, { prepare: false, max: 1 });

  try {
    await sql`
      create table if not exists schema_migrations (
        filename text primary key,
        applied_at timestamptz not null default now()
      )
    `;

    const migrationsDir = path.join(process.cwd(), "db", "migrations");
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const file of files) {
      const existing = await sql<{ filename: string }[]>`
        select filename from schema_migrations where filename = ${file}
      `;
      if (existing.length > 0) {
        console.log(`Skipping already applied migration: ${file}`);
        continue;
      }

      const content = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      await sql.begin(async (tx) => {
        await tx.unsafe(content);
        await tx`insert into schema_migrations (filename) values (${file})`;
      });
      console.log(`Applied migration: ${file}`);
    }
  } finally {
    await sql.end();
  }
}

runMigrations().catch((err) => {
  console.error("Migration failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
