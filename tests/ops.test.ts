import test from "node:test";
import assert from "node:assert/strict";
import { database } from "../packages/db/index.ts";
import {
  formatPrometheusMetrics,
  redact,
} from "../apps/api/observability.ts";

test("结构化日志脱敏、Prometheus 指标与任务状态统计", async () => {
  // 1. Sensitive keys scrubbed recursively
  const cleaned = redact({
    shop: "north",
    password: "super-secret-password",
    nested: {
      accessToken: "tok_12345",
      authorization: "Bearer abc",
      cookie: "tk_sid=xyz",
      safeField: "ok",
    },
  }) as any;
  assert.equal(cleaned.shop, "north");
  assert.equal(cleaned.password, "[REDACTED]");
  assert.equal(cleaned.nested.accessToken, "[REDACTED]");
  assert.equal(cleaned.nested.authorization, "[REDACTED]");
  assert.equal(cleaned.nested.cookie, "[REDACTED]");
  assert.equal(cleaned.nested.safeField, "ok");

  // 2. Prometheus metrics format
  const prom = formatPrometheusMetrics({
    uptimeSec: 42,
    requestsTotal: 100,
    errorsTotal: 2,
    migrationsApplied: 4,
    jobsByState: { READY: 3, DONE: 12 },
  });
  assert.ok(prom.includes("tk_uptime_seconds 42"));
  assert.ok(prom.includes("tk_db_migrations_applied 4"));
  assert.ok(prom.includes('tk_jobs_count{state="READY"} 3'));
  assert.ok(prom.includes('tk_jobs_count{state="DONE"} 12'));

  // 3. DB countsByState reflects queued jobs
  const db = await database({ seed: false });
  try {
    await db.jobs.enqueue({
      org: "studio",
      shop: "north",
      kind: "ops.ping",
      dedupeKey: "ping-1",
    });
    const counts = await db.jobs.countsByState();
    assert.equal(counts.READY, 1);
  } finally {
    await db.close();
  }
});
