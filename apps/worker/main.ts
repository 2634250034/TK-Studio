import { randomUUID } from "node:crypto";
import { env } from "node:process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { JobRecord } from "../../packages/db/index.ts";
import { createStudioRuntime } from "../api/bootstrap.ts";

export type JobHandler = (job: JobRecord) => Promise<void>;

export type WorkerLoopOptions = {
  workerId?: string;
  leaseMs?: number;
  handlers?: Record<string, JobHandler>;
  onTick?: () => Promise<void>;
};

/**
 * Runs one bounded worker cycle:
 * 1. Reclaim expired RUNNING job leases
 * 2. Dispatch pending transactional outbox events into jobs
 * 3. Claim and execute up to maxJobs READY/RETRY jobs using SKIP LOCKED
 * 4. Invoke legacy scheduler tick if provided
 */
export async function runWorkerCycle(
  db: Awaited<ReturnType<typeof createStudioRuntime>>["db"],
  opts: WorkerLoopOptions & { maxJobs?: number } = {},
) {
  const workerId = opts.workerId ?? "worker-" + randomUUID().slice(0, 8);
  const leaseMs = opts.leaseMs ?? 60_000;
  const maxJobs = opts.maxJobs ?? 10;

  const reclaimed = await db.jobs.reclaimExpired();
  const dispatched = await db.outbox.dispatchPending(50);

  let processed = 0;
  let failed = 0;
  const handlers = opts.handlers ?? {};

  for (let i = 0; i < maxJobs; i++) {
    const job = await db.jobs.claim(workerId, undefined, leaseMs);
    if (!job) break;
    const handler = handlers[job.kind];
    if (!handler) {
      await db.jobs.fail(job.id, job.generation, "UNKNOWN_JOB_KIND:" + job.kind, 60_000);
      failed++;
      continue;
    }
    try {
      await handler(job);
      await db.jobs.complete(job.id, job.generation);
      processed++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db.jobs.fail(job.id, job.generation, msg);
      failed++;
    }
  }

  if (opts.onTick) {
    await opts.onTick();
  }

  return { reclaimed, dispatched, processed, failed };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
) {
  const workerId = env.TK_WORKER_ID || "worker-" + randomUUID().slice(0, 8);
  const intervalMs = Math.max(1000, Number(env.TK_WORKER_INTERVAL_MS) || 5000);
  const { db, studio, mode } = await createStudioRuntime();
  console.log(
    `[worker] started id=${workerId} mode=${mode} interval=${intervalMs}ms`,
  );

  let running = false;
  let stopped = false;

  const cycle = async () => {
    if (running || stopped) return;
    running = true;
    try {
      const res = await runWorkerCycle(db, {
        workerId,
        handlers: {
          "webhook.tiktok": async (job) => {
            const inboxId = String(job.payload.inboxId ?? "");
            await studio.tick();
            if (inboxId) await db.inbox.markProcessed(inboxId, "PROCESSED");
          },
          "scheduler.tick": async () => {
            await studio.tick();
          },
        },
        onTick: () => studio.tick(),
      });
      if (res.processed || res.failed || res.reclaimed || res.dispatched) {
        console.log(
          `[worker] cycle processed=${res.processed} failed=${res.failed} reclaimed=${res.reclaimed} dispatched=${res.dispatched}`,
        );
      }
    } catch (e) {
      console.warn(
        "[worker] cycle error:",
        e instanceof Error ? e.message : String(e),
      );
    } finally {
      running = false;
    }
  };

  await cycle();
  const timer = setInterval(cycle, intervalMs);
  const pruneTimer = setInterval(() => {
    db.sessions.prune().catch(() => {});
  }, 60_000);
  pruneTimer.unref();

  const shutdown = async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    clearInterval(pruneTimer);
    await db.close();
    console.log(`[worker] stopped id=${workerId}`);
    process.exit(0);
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
