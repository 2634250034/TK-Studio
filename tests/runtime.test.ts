import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { database, demo } from "../packages/db/index.ts";
import { verifyWebhookSignature } from "../apps/api/webhooks.ts";
import { runWorkerCycle } from "../apps/worker/main.ts";

test("增量迁移、持久化会话、任务租约队列、Outbox/Inbox、幂等键与 RLS 告警", async () => {
  const db = await database({ seed: true });
  try {
    // 1. Migrations applied in order
    const migrations = await db.appliedMigrations();
    assert.deepEqual(
      migrations.map((m) => m.version).slice(0, 2),
      ["0001", "0002"],
    );

    // 2. Persistent sessions
    const authSid = await db.sessions.create({
      verifier: "pkce-v1",
      state: "state-1",
      expiry: Date.now() + 60_000,
    });
    const consumed = await db.sessions.consumeAuth(authSid);
    assert.equal(consumed?.verifier, "pkce-v1");
    assert.equal(consumed?.state, "state-1");
    assert.equal(await db.sessions.consumeAuth(authSid), null);

    const userSid = await db.sessions.create({
      actor: { issuer: "https://idp.example", subject: "alice" },
      expiry: Date.now() + 60_000,
    });
    const loaded = await db.sessions.get(userSid);
    assert.deepEqual(loaded?.actor, {
      issuer: "https://idp.example",
      subject: "alice",
    });
    await db.sessions.revoke(userSid);
    assert.equal(await db.sessions.get(userSid), null);

    // 3. Job queue with dedupe, generation fencing, retry & lease expiry
    const j1 = await db.jobs.enqueue({
      org: "studio",
      shop: "north",
      kind: "sync.orders",
      dedupeKey: "win-1",
      payload: { cursor: 1 },
      maxAttempts: 2,
    });
    assert.equal(j1.created, true);
    const j1Dup = await db.jobs.enqueue({
      org: "studio",
      shop: "north",
      kind: "sync.orders",
      dedupeKey: "win-1",
    });
    assert.equal(j1Dup.created, false);
    assert.equal(j1Dup.id, j1.id);

    const claimed = await db.jobs.claim("worker-a", ["sync.orders"], 5_000);
    assert.ok(claimed);
    assert.equal(claimed.id, j1.id);
    assert.equal(claimed.generation, 1);
    assert.equal(claimed.attempts, 1);

    // Stale generation cannot renew or complete
    assert.equal(await db.jobs.renewLease(claimed.id, 0, 10_000), false);
    assert.equal(await db.jobs.complete(claimed.id, 0), false);
    assert.equal(await db.jobs.renewLease(claimed.id, 1, 10_000), true);

    // Fail once -> RETRY with 0ms delay, then claim again -> generation 2
    const f1 = await db.jobs.fail(claimed.id, 1, "TEMP_ERR", 0);
    assert.deepEqual(f1, { updated: true, state: "RETRY" });
    const claimed2 = await db.jobs.claim("worker-b", ["sync.orders"], 5_000);
    assert.ok(claimed2);
    assert.equal(claimed2.generation, 2);
    assert.equal(claimed2.attempts, 2);
    assert.equal(await db.jobs.complete(claimed2.id, 1), false);
    assert.equal(await db.jobs.complete(claimed2.id, 2), true);

    // 4. Outbox -> Worker cycle dispatch & execution
    const ob1 = await db.outbox.publish({
      org: "studio",
      shop: "north",
      eventKey: "ev-100",
      topic: "notify.test",
      payload: { msg: "hello" },
    });
    assert.equal(ob1.inserted, true);
    const obDup = await db.outbox.publish({
      org: "studio",
      shop: "north",
      eventKey: "ev-100",
      topic: "notify.test",
    });
    assert.equal(obDup.inserted, false);

    const seen: string[] = [];
    const cycle = await runWorkerCycle(db, {
      workerId: "worker-test",
      handlers: {
        "notify.test": async (job) => {
          seen.push(String(job.payload.msg));
        },
      },
    });
    assert.equal(cycle.dispatched, 1);
    assert.equal(cycle.processed, 1);
    assert.deepEqual(seen, ["hello"]);

    // 5. Webhook signature & deduplicated inbox
    const body = JSON.stringify({ event_id: "wh-1", type: "ORDER_UPDATE" });
    const secret = "test-webhook-secret";
    const sig = createHmac("sha256", secret).update(body).digest("hex");
    assert.equal(verifyWebhookSignature(body, "sha256=" + sig, secret), true);
    assert.equal(verifyWebhookSignature(body, sig, secret), true);
    assert.equal(verifyWebhookSignature(body, "sha256=" + "0".repeat(64), secret), false);
    assert.equal(verifyWebhookSignature(body, sig, undefined), false);

    const in1 = await db.inbox.receive({
      provider: "tiktok",
      eventKey: "wh-1",
      org: "studio",
      shop: "north",
      payload: { type: "ORDER_UPDATE" },
    });
    assert.equal(in1.duplicate, false);
    const inDup = await db.inbox.receive({
      provider: "tiktok",
      eventKey: "wh-1",
      payload: { type: "ORDER_UPDATE" },
    });
    assert.equal(inDup.duplicate, true);
    await db.inbox.markProcessed(in1.id, "PROCESSED");

    // 6. Idempotent command_keys
    let calls = 0;
    const r1 = await db.idempotency.guard(
      "studio",
      "north",
      "publish",
      "idem-1",
      { sku: "ST-01", qty: 10 },
      async () => ({ ok: true, seq: ++calls }),
    );
    assert.equal(r1.replayed, false);
    assert.equal(calls, 1);
    const r2 = await db.idempotency.guard(
      "studio",
      "north",
      "publish",
      "idem-1",
      { qty: 10, sku: "ST-01" },
      async () => ({ ok: true, seq: ++calls }),
    );
    assert.equal(r2.replayed, true);
    assert.equal(calls, 1);
    assert.deepEqual(r2.result, r1.result);
    await assert.rejects(
      () =>
        db.idempotency.guard(
          "studio",
          "north",
          "publish",
          "idem-1",
          { sku: "ST-01", qty: 99 },
          async () => ({ ok: true }),
        ),
      /CONFLICT/,
    );

    // 7. Alerts with RLS shop & role isolation
    const alert = await db.alerts.raise(demo, "studio", "north", {
      severity: "warn",
      category: "inventory",
      title: "ST-01 低库存",
      reason: "可售库存低于安全阈值",
      targetRef: "ST-01",
    });
    assert.equal((await db.alerts.list(demo, "studio", "north")).length, 1);
    assert.equal((await db.alerts.list(demo, "studio", "west")).length, 0);
    const viewer = { issuer: "local", subject: "viewer" };
    assert.equal((await db.alerts.list(viewer, "studio", "north")).length, 1);
    await assert.rejects(
      () => db.alerts.resolve(viewer, "studio", "north", alert.id),
      /FORBIDDEN/,
    );
    assert.equal(await db.alerts.resolve(demo, "studio", "north", alert.id), true);
    assert.equal((await db.alerts.list(demo, "studio", "north")).length, 0);
    assert.equal(
      (await db.alerts.list(demo, "studio", "north", true)).length,
      1,
    );
  } finally {
    await db.close();
  }
});
