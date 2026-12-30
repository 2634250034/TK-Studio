import { PGlite } from "@electric-sql/pglite";
import pg from "postgres";
import { day, type Order } from "../domain/index.ts";
import { runMigrations, type AppliedMigration } from "./migrate.ts";
import { createRuntime } from "./runtime.ts";
import { createAgentStore } from "./agent.ts";
export type {
  AgentMessageRecord,
  AgentRunRecord,
  AgentThreadRecord,
  RunEventRecord,
  ToolCallRecord,
  WorkflowRecord,
  WorkflowVersionRecord,
} from "./agent.ts";
export type {
  AlertRecord,
  AlertSeverity,
  JobRecord,
  JobState,
  SessionRecord,
} from "./runtime.ts";
export type { AppliedMigration } from "./migrate.ts";
export type Query = (sql: string, values?: string[]) => Promise<any[]>;
export type Actor = { issuer: string; subject: string };
export const demo = { issuer: "local", subject: "demo" };
export const products = [
  "铝合金折叠支架",
  "帆布收纳袋",
  "桌面理线夹",
  "桌面收纳托盘",
  "旅行分装包",
  "文件收纳架",
];
function seed(index: number) {
  const rows: Order[] = [];
  for (let i = 0; i < 56; i++) {
    const count = Math.floor(
      (15 + Math.sin(i * 1.37) * 4 + Math.cos(i * 0.45) * 3 + i * 0.32) *
        (1 - index * 0.23),
    );
    for (let j = 0; j < count; j++) {
      const k = (i * 7 + j * 19) % 6;
      const paid = [2999, 2250, 1299, 1770, 1550, 2590][k] + index * 200;
      const net = paid - 420 - index * 30;
      rows.push({
        id: "US" + (index + 1) + (7000000 + i * 100 + j),
        day: day("2026-12-28", i - 55),
        title: products[k],
        sku: ["ST-01", "BG-04", "CB-06", "TR-02", "PK-18", "FL-08"][k],
        paid,
        net,
        cost: (i + j) % 41 === 0 ? null : Math.floor(paid * 0.48) + 80,
        refund: (i * 9 + j) % 43 === 0 ? net : 0,
        channel:
          (j + i) % 10 < 6 ? "短视频" : (j + i) % 10 < 9 ? "商品卡" : "直播",
      });
    }
  }
  return rows;
}
export async function database(
  opts: { url?: string; dir?: string; seed?: boolean } = {},
) {
  const remote = opts.url ? pg(opts.url, { max: 1, onnotice: () => {} }) : null;
  const local = remote ? null : new PGlite(opts.dir);
  const query: Query = async (sql, v = []) =>
    remote
      ? Array.from(await remote.unsafe(sql, v))
      : (await local!.query(sql, v)).rows;
  const exec = async (sql: string) => {
    if (remote) await remote.unsafe(sql).simple();
    else await local!.exec(sql);
  };
  await runMigrations(exec, query);
  let queue = Promise.resolve();
  function tx<T>(fn: (q: Query) => Promise<T>) {
    const work = queue.then(async () => {
      await query("BEGIN");
      try {
        const result = await fn(query);
        await query("COMMIT");
        return result;
      } catch (e) {
        await query("ROLLBACK");
        throw e;
      }
    });
    queue = work.then(
      () => {},
      () => {},
    );
    return work;
  }
  async function insert(q: Query, org: string, shop: string, rows: Order[]) {
    return q(
      "INSERT INTO orders SELECT $1,$2,value->>'id',value FROM jsonb_array_elements($3::jsonb) ON CONFLICT DO NOTHING RETURNING id",
      [org, shop, JSON.stringify(rows)],
    );
  }
  async function populate() {
    await tx(async (q) => {
      const init = await q(
        "INSERT INTO demo_initialized VALUES ('members') ON CONFLICT DO NOTHING RETURNING id",
      );
      await q(
        "INSERT INTO organizations VALUES ('studio','Studio'),('other','Other') ON CONFLICT DO NOTHING",
      );
      for (const [i, [org, id, name]] of [
        ["studio", "north", "Northline US"],
        ["studio", "west", "Westbay US"],
        ["other", "north", "Other US"],
      ].entries()) {
        await q("INSERT INTO shops VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [
          org,
          id,
          name,
        ]);
        await q(
          "INSERT INTO members VALUES ('local',$1,$2,$3,'owner') ON CONFLICT DO NOTHING",
          [i === 2 ? "other" : "demo", org, id],
        );
        await q(
          "INSERT INTO grants_store(org,shop,provider) VALUES ($1,$2,'tiktok') ON CONFLICT DO NOTHING",
          [org, id],
        );
        await insert(q, org, id, seed(i));
      }
      if (init.length)
        await q(
          "INSERT INTO members VALUES ('local','viewer','studio','north','viewer') ON CONFLICT DO NOTHING",
        );
    });
  }
  if (opts.seed) await populate();
  function as<T>(actor: Actor, fn: (q: Query) => Promise<T>) {
    return tx(async (q) => {
      await q("SET LOCAL ROLE tk_app");
      await q(
        "SELECT set_config('tk.issuer',$1,true),set_config('tk.subject',$2,true)",
        [actor.issuer, actor.subject],
      );
      return fn(q);
    });
  }
  const shops = (q: Query) =>
    q(
      "SELECT s.*,m.access FROM shops s JOIN members m ON m.org=s.org AND m.shop=s.id ORDER BY s.name",
    );
  async function scoped<T>(
    actor: Actor,
    org: string,
    shop: string,
    fn: (
      q: Query,
      write: boolean,
      role: import("../domain/workbench.ts").Role,
    ) => Promise<T>,
  ) {
    return as(actor, async (q) => {
      const grant = (await shops(q)).find(
        (x) => x.org === org && x.id === shop,
      );
      if (!grant) throw new Error("FORBIDDEN");
      await q(
        "SELECT set_config('tk.org',$1,true),set_config('tk.shop',$2,true)",
        [org, shop],
      );
      return fn(
        q,
        grant.access === "owner" || grant.access === "finance",
        grant.access,
      );
    });
  }
  const runtime = createRuntime(tx, scoped);
  const agent = createAgentStore(scoped);
  return {
    ...runtime,
    agent,
    appliedMigrations: () =>
      tx(async (q): Promise<AppliedMigration[]> =>
        (
          await q(
            "SELECT version, name, applied_at FROM schema_migrations ORDER BY version",
          )
        ).map((r) => ({
          version: String(r.version),
          name: String(r.name),
          applied_at: new Date(r.applied_at).toISOString(),
        })),
      ),
    scoped,
    pendingJourneys: (namespace: string, now: number) =>
      tx((q) =>
        q(
          `SELECT s.org,s.shop,b->>'target' AS target,j.key AS id,j.value->>'subject' AS subject,j.value->>'issuer' AS issuer FROM studio_state s CROSS JOIN LATERAL jsonb_array_elements(s.payload->'books') b CROSS JOIN LATERAL jsonb_each(b->'journeys') j WHERE namespace=$1 AND (j.value->>'next')::bigint <= $2::bigint AND b->>'target'=CASE WHEN namespace='demo' THEN 'demo' ELSE s.payload->'binding'->>'id' END ORDER BY (j.value->>'next')::bigint LIMIT 20`,
          [namespace, String(now)],
        ),
      ),
    pendingOrders: (namespace: string, now: number) =>
      tx((q) =>
        q(
          `SELECT s.org,s.shop,b->>'target' AS target,b->'poll'->>'grant' AS grant,b->'poll'->>'subject' AS subject,b->'poll'->>'issuer' AS issuer FROM studio_state s CROSS JOIN LATERAL jsonb_array_elements(s.payload->'books') b WHERE namespace=$1 AND (b->>'next')::bigint <= $2::bigint AND b->>'target'=CASE WHEN namespace='demo' THEN 'demo' ELSE s.payload->'binding'->>'id' END ORDER BY (b->>'next')::bigint LIMIT 30`,
          [namespace, String(now)],
        ),
      ),
    pendingListings: (namespace: string, now: number) =>
      tx((q) =>
        q(
          `
      SELECT s.org,s.shop,d->>'id' AS id,d->>'approvedBy' AS subject,d->>'issuer' AS issuer
      FROM studio_state s CROSS JOIN LATERAL jsonb_array_elements(s.payload->'catalog'->'drafts') d
      WHERE namespace=$1 AND (d->>'next')::bigint <= $2::bigint
      AND (d->>'status' IN ('sending','review') OR (d->>'status'='queued' AND s.payload->'catalog'->>'paused'='false'))
      ORDER BY (d->>'next')::bigint LIMIT 30`,
          [namespace, String(now)],
        ),
      ),
    team: (
      actor: Actor,
      org: string,
      shop: string,
      change?: { subject: string; role: string },
    ) =>
      tx(async (q) => {
        const args = [actor.issuer, actor.subject, org, shop];
        const [me] = await q(
          "SELECT access FROM members WHERE issuer=$1 AND subject=$2 AND org=$3 AND shop=$4 FOR UPDATE",
          args,
        );
        if (me?.access !== "owner") throw Error("FORBIDDEN");
        if (change) {
          const target = [actor.issuer, change.subject, org, shop];
          const [existing] = await q(
            "SELECT access FROM members WHERE issuer=$1 AND subject=$2 AND org=$3 AND shop=$4 FOR UPDATE",
            target,
          );
          if (existing?.access === "owner") throw Error("FORBIDDEN");
          if (change.role === "remove")
            await q(
              "DELETE FROM members WHERE issuer=$1 AND subject=$2 AND org=$3 AND shop=$4 AND access<>'owner'",
              target,
            );
          else
            await q(
              "INSERT INTO members VALUES ($1,$2,$3,$4,$5) ON CONFLICT(issuer,subject,org,shop) DO UPDATE SET access=$5 WHERE members.access<>'owner'",
              [...target, change.role],
            );
          await q(
            "INSERT INTO audit(org,shop,actor,action) VALUES ($1,$2,$3,$4)",
            [
              org,
              shop,
              actor.subject,
              "member." + change.role + " · " + change.subject,
            ],
          );
        }
        return q(
          "SELECT subject,access,subject=$4 AS self FROM members WHERE issuer=$1 AND org=$2 AND shop=$3 ORDER BY access='owner' DESC, subject",
          [actor.issuer, org, shop, actor.subject],
        );
      }),
    populate,
    list: (actor: Actor) => as(actor, shops),
    read: (actor: Actor, org: string, shop: string) =>
      scoped(actor, org, shop, async (q) =>
        (
          await q("SELECT data FROM orders ORDER BY data->>'day' DESC,id DESC")
        ).map((x) => x.data as Order),
      ),
    add: (
      actor: Actor,
      org: string,
      shop: string,
      rows: Order[],
      preview = false,
    ) =>
      scoped(actor, org, shop, async (q, write) => {
        if (!write) throw new Error("FORBIDDEN");
        const seen = new Map(
          (await q("SELECT id,data FROM orders")).map((x) => [x.id, x.data]),
        );
        const fresh: Order[] = [];
        for (const row of rows) {
          const old = seen.get(row.id);
          if (old) {
            if (Object.entries(row).some(([k, v]) => old[k] !== v))
              throw new Error("CONFLICT");
            continue;
          }
          fresh.push(row);
          seen.set(row.id, row);
        }
        if (!preview && fresh.length) {
          await insert(q, org, shop, fresh);
          await q(
            "INSERT INTO audit(org,shop,actor,action) VALUES ($1,$2,$3,$4)",
            [org, shop, actor.subject, "orders.import:" + fresh.length],
          );
        }
        return { added: fresh.length, skipped: rows.length - fresh.length };
      }),
    close: () => (remote ? remote.end() : local!.close()),
  };
}
