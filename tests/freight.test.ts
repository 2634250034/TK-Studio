import { test } from "node:test";
import assert from "node:assert/strict";
import {
  estimate,
  allocate,
  manifest,
  type Task,
} from "../packages/domain/freight.ts";
import type { Batch, Lane } from "../packages/domain/warehouse.ts";
import { execute, gateway } from "../apps/api/freight.ts";
const form = manifest.parse({
  origin: "深圳",
  destination: "LA",
  mode: "海运",
  delivery: "LTL",
  eta: "2030-05-12",
  kg: 6.3,
  length: 50,
  width: 40,
  height: 35,
  item: "textiles",
  material: "cotton",
  use: "home",
  hs: "1234567890",
  country: "CN",
  usd: 400,
  importer: "demo",
  rate: 3000,
  minimum: 5000,
  extra: 1200,
  divisor: 6000,
});
const now = Date.parse("2030-05-01");
const l = { kind: "FBT", center: "101", goods: "11", sku: "test" } as Lane;
function scenario() {
  const b: Batch = {
    id: "demo",
    qty: 10,
    actual: 10,
    created: now,
    planned: false,
    good: 0,
    bad: 0,
    carton: "box",
    freight: { form },
  } as Batch;
  async function run(
    t: Task,
    cb: Parameters<typeof execute>[3] = async (_, __, mock) => mock,
    at = now,
  ) {
    const r = await execute(l, b, t, cb, at);
    b.freight = r.value;
    return r;
  }
  return { b, run };
}
test("头程报价按材积进位，入库分摊精确到分", () => {
  assert.deepEqual(estimate(form), { weight: 12, total: 37200 });
  assert.equal(estimate({ ...form, minimum: 40000 }).total, 41200);
  const costs = {
    transport: 37200,
    tax: 130,
    delivery: 300,
    clearance: 200,
    other: 1,
    invoice: "t",
  };
  const a = allocate(costs, 7);
  assert.equal(a.unit! * 7 + a.remainder, 37831);
  assert.equal(allocate(costs, 0).unit, null);
  assert.throws(() => manifest.parse({ ...form, hs: "abc" }));
});
test("FBT 分仓验证、过期、重试、确认、装箱和箱唛", async () => {
  const { run, b } = scenario();
  await run({ action: "plan" }, async (path, body: any, mock) => {
    assert.match(path, /create_update/);
    assert.equal(body.cartons[0].items[0].quantity, 10);
    return mock;
  });
  await assert.rejects(run({ action: "plan" }), /LOCKED/);
  await assert.rejects(
    run({ action: "placement" }, async (_, __, m) => {
      if (m.info) m.info[0].allocation_shipments[0].warehouse_id = "999";
      return m;
    }),
    /PLACEMENT/,
  );
  await run({ action: "placement" }, async (_, __, m) =>
    m.info ? { placement_task_status: "Executing" } : m,
  );
  assert.equal(b.freight?.option, undefined);
  await run({ action: "placement" });
  await assert.rejects(
    run({ action: "confirm" }, undefined, now + 3700000),
    /LOCKED/,
  );
  await run({ action: "confirm" });
  await assert.rejects(run({ action: "confirm" }), /LOCKED/);
  await assert.rejects(run({ action: "labels" }), /LOCKED/);
  await run({ action: "shipFBT" });
  await run({ action: "labels" });
  assert.ok(b.freight?.printing);
  await assert.rejects(
    run({ action: "labels" }, async () => ({
      task_status: "SUCCESS",
      download_url: "javascript:bad",
    })),
  );
  assert.equal(
    (
      await run({ action: "labels" }, async () => ({
        task_status: "SUCCESS",
        download_url: "https://example.com/a.zip",
      }))
    ).download,
    "https://example.com/a.zip",
  );
});
test("4PX 合同报价、订舱锁、申报、预约申请与放行回执分离", async () => {
  const { run, b } = scenario();
  await run({ action: "quote" });
  await assert.rejects(
    run({ action: "book" }, undefined, now + 3700000),
    /LOCKED/,
  );
  await run({ action: "book" });
  await assert.rejects(run({ action: "book" }), /LOCKED/);
  await run({ action: "declare" });
  b.inbound = "12";
  b.tracking = "track";
  await run({ action: "slot", time: "2030-05-12T10:00:00-07:00" });
  assert.ok(!b.freight?.appointment && !b.freight?.release);
  await assert.rejects(
    run({ action: "status" }, async () => ({ booking: "other" })),
    /PROVIDER/,
  );
  await run({ action: "status" });
  assert.ok(b.freight?.appointment && b.freight?.release);
  await assert.rejects(
    gateway("http://example.com", "test", {}, "123"),
    /CONFIG/,
  );
});
test("合同网关传输使用 Bearer、批次幂等键并拒绝重定向", async (t) => {
  const call = t.mock.method(
    globalThis,
    "fetch",
    async (url: URL, opts: RequestInit) => {
      assert.equal(url.origin, "https://example.com");
      assert.equal(opts.redirect, "error");
      const headers = new Headers(opts.headers);
      assert.equal(headers.get("Idempotency-Key"), "b-book");
      assert.equal(headers.get("Authorization"), "Bearer demo");
      assert.deepEqual(JSON.parse(String(opts.body)), { action: "book" });
      return Response.json({ booking: "b1" });
    },
  );
  assert.deepEqual(
    await gateway(
      "https://example.com/freight",
      "demo",
      { action: "book" },
      "b-book",
    ),
    { booking: "b1" },
  );
  assert.equal(call.mock.callCount(), 1);
});
test("手工回执、变更到仓日、不可重复入账", async () => {
  const { b, run } = scenario();
  await run({ action: "quote" });
  await run({ action: "plan" });
  await run({ action: "placement" });
  await run({ action: "reschedule", eta: "2030-06-09" });
  assert.ok(!b.freight?.option && !b.freight?.quote);
  await run({ action: "placement" });
  await run({ action: "confirm" });
  await run({ action: "receipt", type: "booking", ref: "ABC" });
  await assert.rejects(
    run({ action: "receipt", type: "release", ref: "1" }),
    /LOCKED/,
  );
  await run({ action: "receipt", type: "export", ref: "2" });
  await run({ action: "receipt", type: "release", ref: "3" });
  const cost = {
    invoice: "001",
    transport: 12345,
    clearance: 300,
    tax: 300,
    delivery: 500,
    other: 0,
  };
  await assert.rejects(run({ action: "bill", cost }), /LOCKED/);
  b.tracking = "demo";
  b.closed = true;
  await run({ action: "bill", cost });
  await assert.rejects(run({ action: "bill", cost }), /LOCKED/);
});
