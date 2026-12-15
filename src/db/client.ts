import postgres from "postgres";
import { getConfig } from "@/config/env";

const globalForDb = globalThis as unknown as {
  __shifacareSql?: postgres.Sql;
};

export function getSql(): postgres.Sql {
  if (!globalForDb.__shifacareSql) {
    const cfg = getConfig();
    globalForDb.__shifacareSql = postgres(cfg.DATABASE_URL, {
      prepare: false,
      max: 10,
      idle_timeout: 20,
      connect_timeout: 10,
    });
  }
  return globalForDb.__shifacareSql;
}

export type DbClient = postgres.Sql | postgres.TransactionSql;
