import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cartons, execute, split } from "../apps/api/loads.ts";
import { portion, recost } from "../apps/api/costing.ts";
import { receive } from "../apps/api/warehouse.ts";
import {
  balance,
  type Depot,
  type Lane,
} from "../packages/domain/warehouse.ts";
import type { Orders, Sale } from "../packages/domain/fulfillment.ts";
import { summarize } from "../packages/domain/operations.ts";
import { loadTask } from "../packages/domain/loads.ts";
const now = Date.parse("2029-05-01");
function setup() {
  const lanes: Lane[] = [];
  for (const center of ["11", "22"])
    for (const sku of ["A", "B"]) {
      const lane: Lane = {
        id: randomUUID(),
        kind: "FBT",
        sku,
        goods: sku === "A" ? "123" : "456",
        remote: "P" + sku,
        warehouse: "80",
        center,
        rule: { auto: false, minimum: 0, goal: 1 },
        available: 0,
        reserved: 0,
        moq: 1,
        offer: "A",
        batches: [],
      };
      if (center === "11")
        lane.batches.push({
          id: randomUUID(),
          planned: false,
          qty: 4,
          actual: 4,
          good: 0,
          bad: 0,
          carton: sku,
          po: "PO" + sku,
          created: now,
        });
      lanes.push(lane);
    }
  const d: Depot = { lanes, rev: 0, out: [] };
  const [a, b] = lanes.slice(0, 2).map((x) => x.batches[0].id);
  const boxes = [1, 3].map((q) => ({
    kg: 12,
    length: 20,
    width: 30,
    height: 40,
    items: [
      { source: a, qty: q },
      { source: b, qty: 4 - q },
    ],
  }));
  const pack = {
    action: "pack",
    eta: "2029-05-15",
    delivery: "LTL",
    mode: "空运",
    boxes,
  };
  const run = (action: string, more: object = {}) =>
    execute(
      d,
      loadTask.parse({ id: d.loads?.[0]?.id, action, ...more }),
      async (_, __, mock) => mock,
      now,
    );
  const bill = {
    invoice: "INV",
    freight: 707,
    fx: 70000,
    purchases: [
      { source: a, cny: 1407 },
      { source: b, cny: 2807 },
    ],
  };
  return { d, pack, run, bill };
}
function sale(id: string, skus: string, time = now + 30000): Sale {
  return {
    id,
    rev: 1,
    updated: time / 1000,
    shippedAt: time / 1000,
    status: "DELIVERED",
    fbt: true,
    warehouse: "80",
    shipping: "TIKTOK",
    hold: true,
    option: "",
    pack: "",
    tracking: "",
    total: "USD 30",
    lines: skus.split("").map((sku) => ({ sku, product: "P" + sku })),
  };
}
test("混装数量守恒、丢箱错仓拦截、乱序子单绑定", async () => {
  const { d, pack, run } = setup();
  await assert.rejects(
    run("pack", { ...pack, boxes: pack.boxes.slice(0, 1) }),
    /STOCK/,
  );
  await run("pack", pack);
  const g = d.loads![0];
  assert.equal(cartons(g)[0].carton_type, "MULTI_SKU");
  await run("plan");
  await run("split");
  assert.equal(g.children.length, 2);
  const s = {
    warehouse_id: "11",
    cartons: cartons(g).slice(0, 1),
    shipment_options: [{ shipping_method: "FREIGHT" }],
  };
  assert.throws(() => split(d, g, [s]));
  assert.throws(() => split(d, g, [s, { ...s, warehouse_id: "22" }]));
  assert.throws(() =>
    split(d, g, [{ ...s, warehouse_id: "99", cartons: cartons(g) }]),
  );
  await run("confirm");
  await run("match");
  assert.equal(g.children[0].inbound, g.ids![0]);
  assert.equal(
    d.lanes.reduce((n, l) => n + balance(l).collected, 0),
    8,
  );
  await assert.rejects(run("match"), /LOCKED/);
});
test("多 SKU 跨仓 FIFO、差异收货、晚到账单、取消回滚与退款重算", async () => {
  const { d, pack, run, bill } = setup();
  await run("pack", pack);
  for (const action of ["plan", "split", "confirm", "match"]) await run(action);
  await assert.rejects(run("bill", { bill }));
  for (const center of ["11", "22"]) {
    await run("ship", { center });
    await run("depart", { center, tracking: "TR" + center, carrier: "demo" });
    for (const l of d.lanes.filter((x) => x.center === center)) {
      const b = l.batches[0];
      const bad = l.sku === "B" && center === "22" ? 1 : 0;
      receive(l, b, b.qty - bad, bad, true, true, now + Number(center) * 1000);
    }
  }
  const first = sale("1", "AAB"),
    second = sale("2", "AABB", now + 40000);
  const o: Orders = {
    target: "t",
    depot: d,
    rows: [second, first],
    ledgers: {
      "1": {
        settlement: { net: 2000, detail: 2000, ids: ["s"], at: now },
        extras: { last: 50, other: 40 },
      },
    },
  };
  recost(o);
  assert.equal(o.ledgers!["1"].realized, null);
  await run("bill", { bill });
  await assert.rejects(run("bill", { bill }), /DUPLICATE/);
  recost(o);
  const one = o.ledgers!["1"],
    two = o.ledgers!["2"];
  assert.deepEqual(
    one.fifo!.parts.map((x) => x.center),
    ["11", "22", "11"],
  );
  assert.equal(one.fifo!.purchase! + two.fifo!.purchase!, 602);
  assert.equal(one.fifo!.freight! + two.fifo!.freight!, 101);
  assert.equal(one.realized, 1910 - one.fifo!.purchase! - one.fifo!.freight!);
  const snapshot = JSON.stringify(o);
  recost(o);
  assert.equal(JSON.stringify(o), snapshot);
  one.settlement!.net = 1000;
  recost(o);
  assert.equal(one.realized, null);
  one.settlement!.detail = 1000;
  recost(o);
  assert.equal(one.realized, summarize(first, one).profit);
  first.status = "CANCELLED";
  recost(o);
  assert.equal(one.fifo, undefined);
  assert.equal(
    d.layers!.reduce((n, x) => n + x.left, 0),
    3,
  );
  second.warehouse = "99";
  recost(o);
  assert.ok(two.fifo!.issue);
});
test("部分到货按时间入队、后续收货不得填补早期缺口", () => {
  const { d } = setup();
  const l = d.lanes[0],
    b = l.batches[0];
  b.inbound = "1";
  b.tracking = "TR";
  receive(l, b, 1, 0, false, true, now);
  receive(l, b, 1, 0, false, true, now + 100);
  receive(l, b, 4, 0, true, true, now + 60000);
  const o: Orders = { target: "t", depot: d, rows: [sale("3", "AA")] };
  recost(o);
  assert.equal(d.layers!.length, 2);
  assert.equal(d.layers![1].left, 3);
  assert.ok(o.ledgers!["3"].fifo!.issue);
  for (let n = 1; n < 70; n++)
    assert.equal(
      Array.from({ length: n }, (_, i) => portion(10001, n, i, 1)).reduce(
        (a, b) => a + b,
      ),
      10001,
    );
});
test("整单全损不生成可用层，不将采购损失摊给其他商品", async () => {
  const { d, pack, run, bill } = setup();
  await run("pack", pack);
  for (const action of ["plan", "split", "confirm", "match"]) await run(action);
  for (const center of ["11", "22"]) {
    await run("ship", { center });
    await run("depart", { center, tracking: "TR" + center, carrier: "demo" });
    for (const l of d.lanes.filter((x) => x.center === center))
      receive(l, l.batches[0], 0, l.batches[0].qty, true, true, now);
  }
  await run("bill", { bill });
  const o: Orders = { target: "t", depot: d, rows: [sale("3", "AB")] };
  recost(o);
  assert.equal(d.layers!.length, 0);
  assert.equal(o.ledgers!["3"].realized, null);
});
test("入账并发防重、跨店隔离、结算后持久化利润及批次反查", async () => {
  const { database, demo } = await import("../packages/db/index.ts");
  const { workbench } = await import("../apps/api/workbench.ts");
  const { warehouseAction } = await import("../packages/domain/warehouse.ts");
  const db = await database({ seed: true });
  try {
    const s = { actor: demo, org: "studio", shop: "north", session: "demo" };
    const w = workbench(db, false);
    const { d, pack, run, bill } = setup();
    await run("pack", pack);
    for (const a of ["plan", "split", "confirm", "match"]) await run(a);
    for (const center of ["11", "22"]) {
      await run("ship", { center });
      await run("depart", { center, tracking: "TR" + center, carrier: "demo" });
      for (const l of d.lanes.filter((x) => x.center === center))
        receive(l, l.batches[0], l.batches[0].qty, 0, true, true, now);
    }
    const o: Orders = { target: "demo", depot: d, rows: [sale("42", "AAB")] };
    await db.scoped(demo, s.org, s.shop, async (q) => {
      await q(
        "INSERT INTO studio_state VALUES ('studio','north','demo',$1::jsonb)",
        [JSON.stringify({ books: [o], keys: {}, rows: [] })],
      );
    });
    const act = warehouseAction.parse({
      op: "load",
      target: "demo",
      rev: 0,
      task: { action: "bill", id: d.loads![0].id, bill },
    });
    const both = await Promise.allSettled([
      w.storehouse(s, act),
      w.storehouse(s, act),
    ]);
    assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
    const row = async () => (await w.operations(s)).rows[0];
    assert.equal((await row()).summary.profit, null);
    await w.operate(s, {
      op: "extras",
      id: "42",
      target: "demo",
      rev: (await row()).rev,
      extras: { last: 100, other: 30 },
    });
    await w.operate(s, {
      op: "settle",
      id: "42",
      target: "demo",
      rev: (await row()).rev,
    });
    const r = await row();
    assert.equal(
      r.ledger.realized,
      2700 - r.ledger.fifo!.purchase! - r.ledger.fifo!.freight! - 130,
    );
    assert.equal(r.ledger.realized, r.summary.profit);
    assert.equal(
      (await w.warehouse(s))
        .layers!.flatMap((x) => x.uses ?? [])
        .reduce((n, u) => n + u.qty, 0),
      3,
    );
    assert.equal((await w.operations({ ...s, shop: "west" })).rows.length, 0);
  } finally {
    await db.close();
  }
});
test("同仓多箱末端运单必须完整且不得重复使用", async () => {
  const { d, pack, run } = setup();
  d.lanes = d.lanes.filter((l) => l.center === "11");
  await run("pack", { ...pack, delivery: "SMALL_PARCEL" });
  for (const a of ["plan", "split", "confirm", "match"]) await run(a);
  const center = "11";
  await run("ship", { center });
  const parcels = ["C0001", "C0002"].map((carton_number, i) => ({
    carton_number,
    provider_name: "UPS",
    tracking_number: "DEMO000" + i,
  }));
  await assert.rejects(
    run("parcels", { center, parcels: parcels.slice(0, 1) }),
    /STOCK/,
  );
  await assert.rejects(
    run("parcels", {
      center,
      parcels: parcels.map((x) => ({ ...x, tracking_number: "DEMO-0000" })),
    }),
    /DUPLICATE/,
  );
  await run("parcels", { center, parcels });
  await assert.rejects(run("parcels", { center, parcels }), /LOCKED/);
  assert.deepEqual(d.loads![0].children[0].parcels, parcels);
});
