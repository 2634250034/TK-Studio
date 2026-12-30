import { test } from "node:test";
import assert from "node:assert/strict";
import { database, demo } from "../packages/db/index.ts";
import {
  profit,
  totals,
  forecast,
  type Order,
} from "../packages/domain/index.ts";
const item: Order = {
  id: "SAMPLE",
  sku: "ST-01",
  title: "折叠支架",
  day: "2026-12-28",
  channel: "直播",
  paid: 2300,
  net: 1920,
  refund: 0,
  cost: 1220,
};
test("结算贡献、跨月退款、缺成本与报价", () => {
  assert.equal(profit(item), 700);
  assert.equal(profit({ ...item, refund: 400 }), 300);
  assert.equal(totals([{ ...item, cost: null }]).missing, 1);
  assert.equal(
    forecast({ price: 3000, cost: 1300, shipping: 600, other: 400 }).stressed,
    280,
  );
});
test("角色隔离、重复种子、原子导入", async () => {
  const db = await database({ seed: true });
  try {
    const viewer = { issuer: "local", subject: "viewer" };
    const count = (await db.read(demo, "studio", "north")).length;
    assert.ok(count > 100);
    await db.populate();
    assert.equal((await db.list(demo)).length, 2);
    assert.equal((await db.list(viewer)).length, 1);
    assert.equal((await db.list({ ...demo, subject: "" })).length, 0);
    assert.equal((await db.read(demo, "studio", "north")).length, count);
    await assert.rejects(db.read(demo, "other", "north"), /FORBIDDEN/);
    await assert.rejects(db.read(viewer, "studio", "west"), /FORBIDDEN/);
    await assert.rejects(
      db.add(viewer, "studio", "north", [item]),
      /FORBIDDEN/,
    );
    for (const preview of [true, false])
      assert.equal(
        (await db.add(demo, "studio", "north", [item], preview)).added,
        1,
      );
    assert.equal((await db.add(demo, "studio", "north", [item])).skipped, 1);
    await assert.rejects(
      db.add(demo, "studio", "north", [
        { ...item, id: "second" },
        { ...item, cost: 50 },
      ]),
      /CONFLICT/,
    );
    assert.equal((await db.read(demo, "studio", "north")).length, count + 1);
    assert.ok(
      !(await db.read(demo, "studio", "west")).some((x) => x.id === item.id),
    );
  } finally {
    await db.close();
  }
});
