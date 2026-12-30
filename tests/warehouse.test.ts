import { test } from "node:test";
import assert from "node:assert/strict";
import { database, demo } from "../packages/db/index.ts";
import { workbench } from "../apps/api/workbench.ts";
import {
  balance,
  warehouseAction,
  type Lane,
} from "../packages/domain/warehouse.ts";
import { stock, inboundCounts, wro } from "../apps/api/warehouse.ts";
import { readOrder } from "../apps/api/fulfillment.ts";
const s = { actor: demo, org: "studio", shop: "north", session: "demo" };
test("按仓补货、1688 限额、国内集运、头程、部分收货及出库防重", async () => {
  const db = await database({ seed: true });
  try {
    const w = workbench(db, false);
    const candidate = (await w.rows(s))[0];
    const offer = (await w.catalog(s)).offers.find(
      (o) => o.title === candidate.title,
    )!;
    await w.listing(s, {
      op: "generate",
      offer: offer.id,
      candidate: candidate.id,
      ai: false,
    });
    const ref = async () => {
      const { id, rev } = (await w.catalog(s)).drafts[0];
      return [{ id, rev }];
    };
    await w.listing(s, {
      op: "edit",
      refs: await ref(),
      patch: { price: 3300 },
    });
    await w.listing(s, { op: "approve", refs: await ref() });
    const now = Date.now();
    await w.listing(s, {
      op: "schedule",
      at: now + 60000,
      target: "demo",
      refs: await ref(),
    });
    await w.tick(now + 61000);
    await w.tick(now + 65000);
    await w.fulfill(s, { op: "sync" });
    await w.fulfill(s, { op: "poll", enabled: true });
    const view = () => w.warehouse(s);
    const run = async (body: object) => {
      const b = await view();
      return w.storehouse(
        s,
        warehouseAction.parse({ target: b.target, rev: b.rev, ...body }),
      );
    };
    await run({
      op: "bind",
      kind: "ShipBob",
      sku: (await view()).skus[0],
      center: "8",
      goods: "11",
      channel: "22",
      product: "33",
      warehouse: "44",
      rule: { minimum: 3, goal: 10, auto: true },
    });
    const read = async () => (await view()).lanes[0];
    const lane = (await read()).id,
      batch = (await read()).batches[0].id;
    await run({ op: "authorize", lane, limit: 10, spec: "test" });
    await w.tick(now + 80000);
    assert.ok((await read()).batches[0].po);
    assert.equal((await read()).approval, undefined);
    await run({ op: "sync", lane });
    assert.equal((await read()).batches.length, 1);
    await run({
      op: "collect",
      lane,
      batch,
      actual: 10,
      po: (await read()).batches[0].po,
      domestic: "CN",
      carton: "BOX",
    });
    await run({
      op: "depart",
      lane,
      batch,
      mode: "海运",
      carrier: "demo",
      eta: "2027-06-01",
      tracking: "TR",
      create: true,
    });
    assert.equal(balance(await read()).transit, 10);
    await run({ op: "receive", lane, batch, good: 3, bad: 1, close: false });
    assert.equal(balance(await read()).transit, 6);
    await run({ op: "receive", lane, batch, good: 3, bad: 1, close: false });
    assert.equal((await read()).available, 3);
    await assert.rejects(
      run({ op: "receive", lane, batch, good: 10, bad: 1, close: false }),
      /STOCK/,
    );
    await run({ op: "receive", lane, batch, good: 4, bad: 2, close: true });
    assert.equal(balance(await read()).loss, 6);
    const order = (await view()).orders[0];
    const ship = { lane, order: order.id, orderRev: order.rev, op: "ship" };
    const results = await Promise.allSettled([run(ship), run(ship)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await read()).available, 3);
    assert.equal(balance(await read()).planned, 7);
    await run({
      ...ship,
      op: "refresh",
      orderRev: (await view()).orders[0].rev,
    });
    assert.ok((await view()).out[0].tracking);
    assert.equal((await w.warehouse({ ...s, shop: "west" })).lanes.length, 0);
    await assert.rejects(
      w.warehouse({ ...s, actor: { ...demo, subject: "viewer" } }),
      /FORBIDDEN/,
    );
  } finally {
    await db.close();
  }
});
test("FBT 与 ShipBob 按中心读取，剔除破损和占用量", () => {
  const fbt = { kind: "FBT", goods: "11", center: "8" } as Lane;
  const lot = { inbound: "123", actual: 10 } as Lane["batches"][number];
  assert.deepEqual(
    stock(fbt, {
      inventory: [
        {
          goods: { id: "11" },
          fbt_warehouse_id: "8",
          on_hand_detail: { available_quantity: 2, reserved_quantity: 5 },
        },
      ],
    }),
    { available: 2, reserved: 5 },
  );
  assert.deepEqual(
    inboundCounts(fbt, lot, {
      inbound_orders: [
        {
          order_id: "123",
          warehouse: { fbt_warehouse_id: "8" },
          inbound_goods_lot_receive_item_details: [
            {
              goods_id: "11",
              planned_count: 10,
              normal_received_count: 6,
              defective_received_count: 2,
            },
          ],
        },
      ],
    }),
    { good: 6, bad: 2 },
  );
  const sb = { ...fbt, kind: "ShipBob" as const };
  assert.equal(
    stock(sb, {
      items: [
        {
          inventory_id: 11,
          locations: [
            { location_id: 8, fulfillable_quantity: 3, committed_quantity: 1 },
          ],
        },
      ],
    }).available,
    3,
  );
  assert.equal(
    wro(sb, lot, "X", "2027-01-01").boxes[0].box_items[0].quantity,
    10,
  );
  assert.deepEqual(
    inboundCounts(sb, lot, {
      id: 123,
      status: "Completed",
      fulfillment_center: { id: 8 },
      boxes: [
        {
          inventory: [
            {
              inventory_id: 11,
              expected_quantity: 10,
              received_quantity: 9,
              stowed_quantity: 8,
            },
          ],
        },
      ],
    }),
    { good: 8, bad: 1 },
  );
  assert.equal(
    readOrder({
      id: "1",
      status: "AWAITING_SHIPMENT",
      update_time: 1,
      fulfillment_type: "FULFILLMENT_BY_TIKTOK",
    }).fbt,
    true,
  );
});
