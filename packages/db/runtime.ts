import { createHash, randomUUID } from "node:crypto";
import type { Actor, Query } from "./index.ts";
import { day, totals, type Order } from "../domain/index.ts";
import type {
  AdSpendInput,
  AdSpendRow,
  RuleInput,
  RuleRecord,
} from "../domain/growth.ts";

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
    countsByState: () =>
      tx(async (q): Promise<Record<string, number>> => {
        const rows = await q(
          "SELECT state, count(*)::integer AS cnt FROM jobs GROUP BY state",
        );
        return Object.fromEntries(rows.map((r) => [String(r.state), Number(r.cnt)]));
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

  const ads = {
    list: (actor: Actor, org: string, shop: string) =>
      scoped(actor, org, shop, async (q): Promise<AdSpendRow[]> => {
        const rows = await q(
          "SELECT * FROM ad_spend ORDER BY report_date DESC, created_at DESC LIMIT 500",
        );
        return rows.map((r) => ({
          id: r.id,
          reportDate: r.report_date,
          campaign: r.campaign,
          sku: r.sku ?? "",
          spendCents: Number(r.spend_cents),
          gmvCents: Number(r.gmv_cents),
          currency: String(r.currency || "USD").trim(),
          source: r.source,
          createdAt: new Date(r.created_at).toISOString(),
        }));
      }),
    importRows: (
      actor: Actor,
      org: string,
      shop: string,
      rows: AdSpendInput[],
      source = "manual",
    ) =>
      scoped(actor, org, shop, async (q, write): Promise<{ added: number; updated: number }> => {
        if (!write) throw new Error("FORBIDDEN");
        let added = 0;
        let updated = 0;
        for (const row of rows) {
          const id = randomUUID();
          const res = await q(
            `INSERT INTO ad_spend (id, org, shop, report_date, campaign, sku, spend_cents, gmv_cents, source)
             VALUES ($1, $2, $3, $4, $5, $6, $7::integer, $8::integer, $9)
             ON CONFLICT (org, shop, report_date, campaign, sku)
             DO UPDATE SET spend_cents = EXCLUDED.spend_cents, gmv_cents = EXCLUDED.gmv_cents, source = EXCLUDED.source
             RETURNING (id = $1) AS inserted`,
            [
              id,
              org,
              shop,
              row.reportDate,
              row.campaign,
              row.sku || "",
              String(row.spendCents),
              String(row.gmvCents),
              source,
            ],
          );
          if (res[0]?.inserted) added++;
          else updated++;
        }
        if (rows.length) {
          await q(
            "INSERT INTO audit(org,shop,actor,action) VALUES ($1,$2,$3,$4)",
            [org, shop, actor.subject, `ads.import:${added}+${updated}`],
          );
        }
        return { added, updated };
      }),
    remove: (actor: Actor, org: string, shop: string, id: string) =>
      scoped(actor, org, shop, async (q, write): Promise<boolean> => {
        if (!write) throw new Error("FORBIDDEN");
        const rows = await q(
          "DELETE FROM ad_spend WHERE id = $1 RETURNING id",
          [id],
        );
        return rows.length > 0;
      }),
  };

  const rules = {
    list: (actor: Actor, org: string, shop: string) =>
      scoped(actor, org, shop, async (q): Promise<RuleRecord[]> => {
        const rows = await q(
          "SELECT * FROM automation_rules ORDER BY created_at DESC LIMIT 100",
        );
        return rows.map((r) => ({
          id: r.id,
          name: r.name,
          trigger: r.trigger,
          threshold: Number(r.threshold),
          action: r.action,
          enabled: Boolean(r.enabled),
          maxRunsPerDay: Number(r.max_runs_per_day),
          version: Number(r.version),
          lastRunAt: r.last_run_at ? new Date(r.last_run_at).toISOString() : null,
          createdAt: new Date(r.created_at).toISOString(),
        }));
      }),
    save: (actor: Actor, org: string, shop: string, input: RuleInput) =>
      scoped(actor, org, shop, async (q, _write, role): Promise<RuleRecord> => {
        if (!["owner", "operator"].includes(role)) throw new Error("FORBIDDEN");
        const id = input.id ?? randomUUID();
        const [r] = await q(
          `INSERT INTO automation_rules (id, org, shop, name, trigger, threshold, action, enabled, max_runs_per_day)
           VALUES ($1, $2, $3, $4, $5, $6::integer, $7, ($8::text)::boolean, $9::integer)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             trigger = EXCLUDED.trigger,
             threshold = EXCLUDED.threshold,
             action = EXCLUDED.action,
             enabled = EXCLUDED.enabled,
             max_runs_per_day = EXCLUDED.max_runs_per_day,
             version = automation_rules.version + 1
           RETURNING *`,
          [
            id,
            org,
            shop,
            input.name,
            input.trigger,
            String(input.threshold),
            input.action,
            String(input.enabled),
            String(input.maxRunsPerDay),
          ],
        );
        await q(
          "INSERT INTO audit(org,shop,actor,action) VALUES ($1,$2,$3,$4)",
          [org, shop, actor.subject, "rule.save:" + input.name],
        );
        return {
          id: r.id,
          name: r.name,
          trigger: r.trigger,
          threshold: Number(r.threshold),
          action: r.action,
          enabled: Boolean(r.enabled),
          maxRunsPerDay: Number(r.max_runs_per_day),
          version: Number(r.version),
          lastRunAt: r.last_run_at ? new Date(r.last_run_at).toISOString() : null,
          createdAt: new Date(r.created_at).toISOString(),
        };
      }),
    toggle: (actor: Actor, org: string, shop: string, id: string, enabled: boolean) =>
      scoped(actor, org, shop, async (q, _write, role): Promise<boolean> => {
        if (!["owner", "operator"].includes(role)) throw new Error("FORBIDDEN");
        const rows = await q(
          "UPDATE automation_rules SET enabled = ($2::text)::boolean, version = version + 1 WHERE id = $1 RETURNING id",
          [id, String(enabled)],
        );
        return rows.length > 0;
      }),
    markRun: (actor: Actor, org: string, shop: string, id: string) =>
      scoped(actor, org, shop, async (q, _write, role): Promise<void> => {
        if (!["owner", "operator"].includes(role)) throw new Error("FORBIDDEN");
        await q(
          "UPDATE automation_rules SET last_run_at = now() WHERE id = $1",
          [id],
        );
      }),
    remove: (actor: Actor, org: string, shop: string, id: string) =>
      scoped(actor, org, shop, async (q, _write, role): Promise<boolean> => {
        if (!["owner", "operator"].includes(role)) throw new Error("FORBIDDEN");
        const rows = await q(
          "DELETE FROM automation_rules WHERE id = $1 RETURNING id",
          [id],
        );
        return rows.length > 0;
      }),
  };

  const overview = async (
    actor: Actor,
    listShops: (a: Actor) => Promise<any[]>,
    days = 28,
  ) => {
    const allowed = await listShops(actor);
    const items = [];
    for (const s of allowed) {
      const data = await scoped(actor, s.org, s.id, async (q) => {
        const orderRows = (
          await q("SELECT data FROM orders ORDER BY data->>'day' DESC, id DESC")
        ).map((x) => x.data as Order);
        const adRows = await q(
          "SELECT report_date, spend_cents, gmv_cents FROM ad_spend",
        );
        const alertRows = await q(
          "SELECT count(*)::integer AS cnt FROM alerts WHERE resolved_at IS NULL",
        );
        return {
          orders: orderRows,
          ads: adRows,
          openAlerts: Number(alertRows[0]?.cnt ?? 0),
        };
      });
      const end = data.orders[0]?.day || new Date().toISOString().slice(0, 10);
      const start = day(end, 1 - days);
      const recent = data.orders.filter((o) => o.day >= start && o.day <= end);
      const m = totals(recent);
      const adSpend = data.ads
        .filter((a: any) => a.report_date >= start && a.report_date <= end)
        .reduce((acc: number, a: any) => acc + Number(a.spend_cents), 0);
      items.push({
        org: s.org,
        shop: s.id,
        name: s.name,
        access: s.access,
        start,
        end,
        gmv: m.gmv,
        count: m.count,
        refunds: m.refunds,
        refundRate: m.count ? Number(((m.refunds * 100) / m.count).toFixed(2)) : 0,
        contribution: m.contribution,
        missing: m.missing,
        adSpend,
        netAfterAds: m.contribution - adSpend,
        openAlerts: data.openAlerts,
      });
    }
    const combined = items.reduce(
      (acc, x) => ({
        gmv: acc.gmv + x.gmv,
        count: acc.count + x.count,
        refunds: acc.refunds + x.refunds,
        contribution: acc.contribution + x.contribution,
        missing: acc.missing + x.missing,
        adSpend: acc.adSpend + x.adSpend,
        netAfterAds: acc.netAfterAds + x.netAfterAds,
        openAlerts: acc.openAlerts + x.openAlerts,
      }),
      {
        gmv: 0,
        count: 0,
        refunds: 0,
        contribution: 0,
        missing: 0,
        adSpend: 0,
        netAfterAds: 0,
        openAlerts: 0,
      },
    );
    return {
      days,
      combined: {
        ...combined,
        refundRate: combined.count
          ? Number(((combined.refunds * 100) / combined.count).toFixed(2))
          : 0,
      },
      shops: items,
    };
  };

  return { sessions, jobs, outbox, inbox, idempotency, alerts, ads, rules, overview };
}
