import { createHash, randomUUID } from "node:crypto";
import type { Actor, Query } from "./index.ts";

export type SessionRecord = {
  id: string;
  actor?: Actor;
  verifier?: string;
  state?: string;
  expiry: number;
};

export type JobState =
  | "READY"
  | "RUNNING"
  | "RETRY"
  | "DONE"
  | "FAILED"
  | "CANCELLED";

export type JobRecord = {
  id: string;
  org: string;
  shop: string;
  kind: string;
  dedupeKey: string | null;
  payload: Record<string, unknown>;
  state: JobState;
  runAt: string;
  leaseUntil: string | null;
  workerId: string | null;
  generation: number;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
};

export type AlertSeverity = "info" | "warn" | "critical";

export type AlertRecord = {
  id: string;
  org: string;
  shop: string;
  severity: AlertSeverity;
  category: string;
  title: string;
  reason: string;
  targetRef: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  createdAt: string;
};

function mapJob(r: any): JobRecord {
  return {
    id: r.id,
    org: r.org,
    shop: r.shop,
    kind: r.kind,
    dedupeKey: r.dedupe_key ?? null,
    payload: r.payload ?? {},
    state: r.state,
    runAt: new Date(r.run_at).toISOString(),
    leaseUntil: r.lease_until ? new Date(r.lease_until).toISOString() : null,
    workerId: r.worker_id ?? null,
    generation: Number(r.generation),
    attempts: Number(r.attempts),
    maxAttempts: Number(r.max_attempts),
    lastError: r.last_error ?? null,
  };
}

function mapAlert(r: any): AlertRecord {
  return {
    id: r.id,
    org: r.org,
    shop: r.shop,
    severity: r.severity,
    category: r.category,
    title: r.title,
    reason: r.reason,
    targetRef: r.target_ref ?? null,
    resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
    resolvedBy: r.resolved_by ?? null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export function stableHash(value: unknown): string {
  const canonical = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canonical);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

export function createRuntime(
  tx: <T>(fn: (q: Query) => Promise<T>) => Promise<T>,
  scoped: <T>(
    actor: Actor,
    org: string,
    shop: string,
    fn: (
      q: Query,
      write: boolean,
      role: import("../domain/workbench.ts").Role,
    ) => Promise<T>,
  ) => Promise<T>,
) {
  const sessions = {
    create: (data: {
      id?: string;
      actor?: Actor;
      verifier?: string;
      state?: string;
      expiry: number;
    }) =>
      tx(async (q) => {
        const id = data.id ?? randomUUID();
        await q(
          `INSERT INTO sessions (id, issuer, subject, verifier, state, expires_at)
           VALUES ($1, $2, $3, $4, $5, to_timestamp($6::double precision / 1000.0))`,
          [
            id,
            data.actor?.issuer ?? null,
            data.actor?.subject ?? null,
            data.verifier ?? null,
            data.state ?? null,
            String(data.expiry),
          ] as any,
        );
        return id;
      }),
    get: (id: string) =>
      tx(async (q): Promise<SessionRecord | null> => {
        if (!id) return null;
        const [r] = await q(
          `SELECT id, issuer, subject, verifier, state,
                  (EXTRACT(EPOCH FROM expires_at) * 1000)::bigint AS expiry
           FROM sessions
           WHERE id = $1 AND revoked_at IS NULL AND expires_at > now()`,
          [id],
        );
        if (!r) return null;
        return {
          id: r.id,
          actor:
            r.issuer && r.subject
              ? { issuer: r.issuer, subject: r.subject }
              : undefined,
          verifier: r.verifier ?? undefined,
          state: r.state ?? undefined,
          expiry: Number(r.expiry),
        };
      }),
    consumeAuth: (id: string) =>
      tx(async (q): Promise<SessionRecord | null> => {
        if (!id) return null;
        const [r] = await q(
          `DELETE FROM sessions
           WHERE id = $1 AND verifier IS NOT NULL AND revoked_at IS NULL AND expires_at > now()
           RETURNING id, verifier, state,
                     (EXTRACT(EPOCH FROM expires_at) * 1000)::bigint AS expiry`,
          [id],
        );
        if (!r) return null;
        return {
          id: r.id,
          verifier: r.verifier ?? undefined,
          state: r.state ?? undefined,
          expiry: Number(r.expiry),
        };
      }),
    revoke: (id: string) =>
      tx(async (q) => {
        if (!id) return;
        await q("UPDATE sessions SET revoked_at = now() WHERE id = $1", [id]);
      }),
    prune: () =>
      tx(async (q) => {
        const rows = await q(
          "DELETE FROM sessions WHERE expires_at <= now() OR revoked_at IS NOT NULL RETURNING id",
        );
        return rows.length;
      }),
  };

  const jobs = {
    enqueue: (input: {
      org: string;
      shop: string;
      kind: string;
      dedupeKey?: string;
      payload?: Record<string, unknown>;
      runAt?: number;
      maxAttempts?: number;
    }) =>
      tx(async (q): Promise<{ id: string; created: boolean }> => {
        const id = randomUUID();
        const runAtMs = input.runAt ?? Date.now();
        if (input.dedupeKey) {
          const [existing] = await q(
            `SELECT id FROM jobs
             WHERE org = $1 AND shop = $2 AND kind = $3 AND dedupe_key = $4
               AND state IN ('READY','RETRY','RUNNING')`,
            [input.org, input.shop, input.kind, input.dedupeKey],
          );
          if (existing) return { id: existing.id, created: false };
        }
        await q(
          `INSERT INTO jobs (id, org, shop, kind, dedupe_key, payload, state, run_at, max_attempts)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'READY',
                   to_timestamp($7::double precision / 1000.0), $8::integer)`,
          [
            id,
            input.org,
            input.shop,
            input.kind,
            input.dedupeKey ?? null,
            JSON.stringify(input.payload ?? {}),
            String(runAtMs),
            String(input.maxAttempts ?? 5),
          ] as any,
        );
        return { id, created: true };
      }),
    claim: (workerId: string, kinds?: string[], leaseMs = 60_000) =>
      tx(async (q): Promise<JobRecord | null> => {
        const hasKinds = Boolean(kinds && kinds.length);
        const [picked] = await q(
          hasKinds
            ? `SELECT id FROM jobs
               WHERE state IN ('READY','RETRY') AND run_at <= now() AND kind = ANY($1::text[])
               ORDER BY run_at ASC, id ASC
               FOR UPDATE SKIP LOCKED
               LIMIT 1`
            : `SELECT id FROM jobs
               WHERE state IN ('READY','RETRY') AND run_at <= now()
               ORDER BY run_at ASC, id ASC
               FOR UPDATE SKIP LOCKED
               LIMIT 1`,
          hasKinds ? ([kinds] as any) : [],
        );
        if (!picked) return null;
        const [updated] = await q(
          `UPDATE jobs
           SET state = 'RUNNING',
               worker_id = $1,
               generation = generation + 1,
               attempts = attempts + 1,
               lease_until = now() + ($2::bigint * interval '1 millisecond'),
               updated_at = now()
           WHERE id = $3
           RETURNING *`,
          [workerId, String(leaseMs), picked.id],
        );
        return updated ? mapJob(updated) : null;
      }),
    renewLease: (jobId: string, generation: number, leaseMs = 60_000) =>
      tx(async (q): Promise<boolean> => {
        const rows = await q(
          `UPDATE jobs
           SET lease_until = now() + ($3::bigint * interval '1 millisecond'),
               updated_at = now()
           WHERE id = $1 AND generation = $2::integer AND state = 'RUNNING'
           RETURNING id`,
          [jobId, String(generation), String(leaseMs)],
        );
        return rows.length > 0;
      }),
    complete: (jobId: string, generation: number) =>
      tx(async (q): Promise<boolean> => {
        const rows = await q(
          `UPDATE jobs
           SET state = 'DONE', lease_until = NULL, updated_at = now()
           WHERE id = $1 AND generation = $2::integer AND state = 'RUNNING'
           RETURNING id`,
          [jobId, String(generation)],
        );
        return rows.length > 0;
      }),
    fail: (
      jobId: string,
      generation: number,
      error: string,
      retryDelayMs?: number,
    ) =>
      tx(async (q): Promise<{ updated: boolean; state?: JobState }> => {
        const [row] = await q(
          `SELECT attempts, max_attempts FROM jobs
           WHERE id = $1 AND generation = $2::integer AND state = 'RUNNING'`,
          [jobId, String(generation)],
        );
        if (!row) return { updated: false };
        const exhaust = Number(row.attempts) >= Number(row.max_attempts);
        const nextState: JobState = exhaust ? "FAILED" : "RETRY";
        const delay =
          retryDelayMs ??
          Math.min(300_000, 5_000 * Math.pow(2, Math.max(0, Number(row.attempts) - 1)));
        await q(
          `UPDATE jobs
           SET state = $3,
               last_error = $4,
               lease_until = NULL,
               run_at = CASE WHEN $3 = 'RETRY' THEN now() + ($5::bigint * interval '1 millisecond') ELSE run_at END,
               updated_at = now()
           WHERE id = $1 AND generation = $2::integer`,
          [jobId, String(generation), nextState, error.slice(0, 500), String(delay)],
        );
        return { updated: true, state: nextState };
      }),
    reclaimExpired: () =>
      tx(async (q): Promise<number> => {
        const rows = await q(
          `UPDATE jobs
           SET state = CASE WHEN attempts >= max_attempts THEN 'FAILED' ELSE 'RETRY' END,
               lease_until = NULL,
               last_error = COALESCE(last_error, 'LEASE_EXPIRED'),
               updated_at = now()
           WHERE state = 'RUNNING' AND lease_until < now()
           RETURNING id`,
        );
        return rows.length;
      }),
    list: (org: string, shop: string, limit = 50) =>
      tx(async (q): Promise<JobRecord[]> => {
        const rows = await q(
          `SELECT * FROM jobs WHERE org = $1 AND shop = $2 ORDER BY created_at DESC LIMIT $3::integer`,
          [org, shop, String(limit)],
        );
        return rows.map(mapJob);
      }),
  };

  const outbox = {
    publish: (input: {
      org: string;
      shop: string;
      eventKey: string;
      topic: string;
      payload?: Record<string, unknown>;
    }) =>
      tx(async (q): Promise<{ id: string; inserted: boolean }> => {
        const id = randomUUID();
        const rows = await q(
          `INSERT INTO outbox (id, org, shop, event_key, topic, payload)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT (org, shop, event_key) DO NOTHING
           RETURNING id`,
          [
            id,
            input.org,
            input.shop,
            input.eventKey,
            input.topic,
            JSON.stringify(input.payload ?? {}),
          ],
        );
        return { id: rows[0]?.id ?? "", inserted: rows.length > 0 };
      }),
    dispatchPending: (limit = 50) =>
      tx(async (q): Promise<number> => {
        const pending = await q(
          `SELECT * FROM outbox WHERE dispatched_at IS NULL ORDER BY created_at ASC LIMIT $1::integer FOR UPDATE SKIP LOCKED`,
          [String(limit)],
        );
        let count = 0;
        for (const ev of pending) {
          const jobId = randomUUID();
          await q(
            `INSERT INTO jobs (id, org, shop, kind, dedupe_key, payload, state)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'READY')
             ON CONFLICT DO NOTHING`,
            [
              jobId,
              ev.org,
              ev.shop,
              ev.topic,
              ev.event_key,
              JSON.stringify(ev.payload ?? {}),
            ],
          );
          await q("UPDATE outbox SET dispatched_at = now() WHERE id = $1", [
            ev.id,
          ]);
          count++;
        }
        return count;
      }),
  };

  const inbox = {
    receive: (input: {
      provider: string;
      eventKey: string;
      org?: string;
      shop?: string;
      payload: Record<string, unknown>;
    }) =>
      tx(async (q): Promise<{ id: string; duplicate: boolean }> => {
        const id = randomUUID();
        const rows = await q(
          `INSERT INTO inbox (id, provider, event_key, org, shop, payload)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT (provider, event_key) DO NOTHING
           RETURNING id`,
          [
            id,
            input.provider,
            input.eventKey,
            input.org ?? null,
            input.shop ?? null,
            JSON.stringify(input.payload),
          ] as any,
        );
        if (!rows.length) return { id: "", duplicate: true };
        return { id: rows[0].id, duplicate: false };
      }),
    markProcessed: (
      id: string,
      state: "PROCESSED" | "IGNORED" | "FAILED" = "PROCESSED",
    ) =>
      tx(async (q) => {
        await q(
          "UPDATE inbox SET state = $2, processed_at = now() WHERE id = $1",
          [id, state],
        );
      }),
  };

  const idempotency = {
    guard: async <T>(
      org: string,
      shop: string,
      action: string,
      idemKey: string,
      payload: unknown,
      fn: () => Promise<T>,
    ): Promise<{ result: T; replayed: boolean }> => {
      const hash = stableHash(payload);
      const existing = await tx(async (q) => {
        const [row] = await q(
          `SELECT payload_hash, result FROM command_keys
           WHERE org = $1 AND shop = $2 AND action = $3 AND idem_key = $4`,
          [org, shop, action, idemKey],
        );
        return row ?? null;
      });
      if (existing) {
        if (existing.payload_hash !== hash) throw new Error("CONFLICT");
        return { result: existing.result as T, replayed: true };
      }
      const result = await fn();
      await tx(async (q) => {
        await q(
          `INSERT INTO command_keys (org, shop, action, idem_key, payload_hash, result)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT DO NOTHING`,
          [org, shop, action, idemKey, hash, JSON.stringify(result ?? null)],
        );
      });
      return { result, replayed: false };
    },
  };

  const alerts = {
    list: (actor: Actor, org: string, shop: string, includeResolved = false) =>
      scoped(actor, org, shop, async (q): Promise<AlertRecord[]> => {
        const rows = await q(
          includeResolved
            ? "SELECT * FROM alerts ORDER BY created_at DESC LIMIT 100"
            : "SELECT * FROM alerts WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 100",
        );
        return rows.map(mapAlert);
      }),
    raise: (
      actor: Actor,
      org: string,
      shop: string,
      input: {
        severity: AlertSeverity;
        category: string;
        title: string;
        reason: string;
        targetRef?: string;
      },
    ) =>
      scoped(actor, org, shop, async (q, _write, role): Promise<AlertRecord> => {
        if (!["owner", "operator", "finance"].includes(role))
          throw new Error("FORBIDDEN");
        const id = randomUUID();
        const [row] = await q(
          `INSERT INTO alerts (id, org, shop, severity, category, title, reason, target_ref)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING *`,
          [
            id,
            org,
            shop,
            input.severity,
            input.category,
            input.title,
            input.reason,
            input.targetRef ?? null,
          ] as any,
        );
        return mapAlert(row);
      }),
    resolve: (actor: Actor, org: string, shop: string, id: string) =>
      scoped(actor, org, shop, async (q, _write, role): Promise<boolean> => {
        if (!["owner", "operator", "finance"].includes(role))
          throw new Error("FORBIDDEN");
        const rows = await q(
          `UPDATE alerts SET resolved_at = now(), resolved_by = $2
           WHERE id = $1 AND resolved_at IS NULL
           RETURNING id`,
          [id, actor.subject],
        );
        return rows.length > 0;
      }),
  };

  return { sessions, jobs, outbox, inbox, idempotency, alerts };
}
