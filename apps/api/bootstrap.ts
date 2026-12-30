import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { loadEnvFile, env } from "node:process";
import { z } from "zod";
import { database } from "../../packages/db/index.ts";
import { workbench } from "./workbench.ts";

export function loadStudioEnv() {
  if (existsSync(".env")) loadEnvFile(".env");
}

export async function createStudioRuntime(opts?: {
  live?: boolean;
  seed?: boolean;
}) {
  loadStudioEnv();
  const mode = z.enum(["demo", "oidc"]).parse(env.AUTH_MODE ?? "demo");
  const live = opts?.live ?? mode === "oidc";
  await mkdir(".local", { recursive: true });
  const db = await database({
    url: env.DATABASE_URL,
    dir: env.DATABASE_URL ? undefined : ".local/data",
    seed: opts?.seed ?? !live,
  });
  const studio = workbench(
    db,
    live,
    live && env.TK_MASTER_KEY
      ? Buffer.from(env.TK_MASTER_KEY, "base64")
      : undefined,
    env.TK_ENABLE_LIVE_PUBLISH === "true",
    env.TK_ENABLE_LIVE_SHIP === "true",
    {
      fbtWrite: env.TK_ENABLE_FBT_INBOUND === "true",
      gateway: env.TK_4PX_GATEWAY,
      autoSettlement: env.TK_AUTO_SETTLEMENT === "true",
      usWrite: env.TK_ENABLE_US_WAREHOUSE === "true",
      direct: env.TK_ENABLE_DIRECT === "true",
      routes: z
        .record(z.string(), z.string())
        .parse(JSON.parse(env.TK_DIRECT_ROUTES || "{}")),
      dhl: env.TK_DHL_ACCOUNTS,
      buy: env.TK_ENABLE_PURCHASE === "true",
      label: env.TK_ENABLE_LABEL === "true",
      warehouse: env.TK_1688_WAREHOUSE,
    },
  );
  return { mode, db, studio };
}
