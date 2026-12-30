import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { Query } from "./index.ts";

const migrationsDir = new URL("./migrations/", import.meta.url);

export type AppliedMigration = {
  version: string;
  name: string;
  applied_at: string;
};

/**
 * Runs all pending ordered SQL files in packages/db/migrations/ and records
 * each version in schema_migrations. Safe to re-run across restarts.
 */
export async function runMigrations(
  exec: (sql: string) => Promise<void>,
  query: Query,
): Promise<string[]> {
  await exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      name text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  const existing = new Set(
    (await query("SELECT version FROM schema_migrations")).map(
      (r) => String(r.version),
    ),
  );
  const files = (await readdir(migrationsDir))
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort();
  const newlyApplied: string[] = [];
  for (const file of files) {
    const version = file.split("_")[0];
    if (existing.has(version)) continue;
    const sql = await readFile(new URL(file, migrationsDir), "utf8");
    await exec(sql);
    await query(
      "INSERT INTO schema_migrations(version, name) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [version, file],
    );
    newlyApplied.push(file);
  }
  return newlyApplied;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
) {
  const { loadEnvFile, env } = await import("node:process");
  const { existsSync } = await import("node:fs");
  if (existsSync(".env")) loadEnvFile(".env");
  const { database } = await import("./index.ts");
  const db = await database({
    url: env.DATABASE_URL,
    dir: env.DATABASE_URL ? undefined : ".local/data",
    seed: false,
  });
  const list = await db.appliedMigrations();
  console.log(
    "Migrations up to date:",
    list.map((m) => m.name).join(", "),
  );
  await db.close();
}
