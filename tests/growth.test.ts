import test from "node:test";
import assert from "node:assert/strict";
import { database, demo } from "../packages/db/index.ts";
import { allocateAdSpend, simulateRule } from "../packages/domain/growth.ts";
import type { Order } from "../packages/domain/index.ts";

test("广告费用精确分摊至分与自动化规则试运行", () => {
  const orders: Order[] = [
    { id: "O1", day: "2026-12-28", sku: "SKU-A", title: "A", channel: "短视频", paid: 2000, net: 1600, refund: 0, cost: 800 },
    { id: "O2", day: "2026-12-28", sku: "SKU-B", title: "B", channel: "商品卡", paid: 1000, net: 800, refund: 0, cost: 650 },
    { id: "O3", day: "2026-12-27", sku: "SKU-B", title: "B", channel: "直播", paid: 1000, net: 800, refund: 800, cost: null },
  ];

  // Direct ad $3.00 to SKU-A + shared ad $10.01 across GMV (2000 vs 2000 -> 501 + 500)
  const alloc = allocateAdSpend(orders, [
    { reportDate: "2026-12-28", campaign: "DirectA", sku: "SKU-A", spendCents: 300, gmvCents: 1500 },
    { reportDate: "2026-12-28", campaign: "ShopWide", sku: "", spendCents: 1001, gmvCents: 3000 },
  ]);
  assert.equal(alloc.totalSpendCents, 1301);
  assert.equal(alloc.unallocatedCents, 0);
  const sumAllocated = alloc.rows.reduce((s, r) => s + r.totalAdCents, 0);
  assert.equal(sumAllocated, 1301);
  const skuA = alloc.rows.find((r) => r.sku === "SKU-A")!;
  const skuB = alloc.rows.find((r) => r.sku === "SKU-B")!;
  assert.equal(skuA.directAdCents, 300);
  assert.equal(skuA.sharedAdCents + skuB.sharedAdCents, 1001);

  // Rule simulation: missing_cost
  const simMissing = simulateRule(
    { name: "缺成本", trigger: "missing_cost", threshold: 0, action: "raise_alert" },
    orders,
  );
  assert.equal(simMissing.matched, true);
  assert.equal(simMissing.hits.length, 1);

  // Rule simulation: margin_drop (SKU-B priced margin = (800-650)/1000 = 15% < 20%)
  const simMargin = simulateRule(
    { name: "低毛利", trigger: "margin_drop", threshold: 20, action: "raise_alert" },
    orders,
  );
  assert.equal(simMargin.matched, true);
  assert.equal(simMargin.hits[0].ref, "SKU-B");

  // Rule simulation: refund_spike (1/3 = 33.33% > 10%)
  const simRefund = simulateRule(
    { name: "高退款", trigger: "refund_spike", threshold: 10, action: "raise_alert" },
    orders,
  );
  assert.equal(simRefund.matched, true);
});

test("多店汇总隔离、广告表 RLS 持久化与自动化规则生命周期", async () => {
  const db = await database({ seed: true });
  try {
    const viewer = { issuer: "local", subject: "viewer" };
    const other = { issuer: "local", subject: "other" };

    // Demo owns 2 shops (Northline US & Westbay US), NOT Other US
    const ovDemo = await db.overview(demo, db.list, 28);
    assert.equal(ovDemo.shops.length, 2);
    assert.ok(ovDemo.combined.gmv > 0);

    // Other only sees 1 shop (Other US)
    const ovOther = await db.overview(other, db.list, 28);
    assert.equal(ovOther.shops.length, 1);
    assert.equal(ovOther.shops[0].org, "other");

    // Ads import idempotent upsert + viewer read-only enforcement
    const imp1 = await db.ads.importRows(demo, "studio", "north", [
      { reportDate: "2026-12-28", campaign: "GMV-Max", sku: "ST-01", spendCents: 5000, gmvCents: 25000 },
      { reportDate: "2026-12-28", campaign: "Brand", sku: "", spendCents: 2500, gmvCents: 8000 },
    ]);
    assert.deepEqual(imp1, { added: 2, updated: 0 });
    const imp2 = await db.ads.importRows(demo, "studio", "north", [
      { reportDate: "2026-12-28", campaign: "GMV-Max", sku: "ST-01", spendCents: 6000, gmvCents: 28000 },
    ]);
    assert.deepEqual(imp2, { added: 0, updated: 1 });
    assert.equal((await db.ads.list(demo, "studio", "north")).length, 2);
    assert.equal((await db.ads.list(demo, "studio", "west")).length, 0);
    await assert.rejects(
      () =>
        db.ads.importRows(viewer, "studio", "north", [
          { reportDate: "2026-12-28", campaign: "X", sku: "", spendCents: 100, gmvCents: 0 },
        ]),
      /FORBIDDEN/,
    );

    // Overview reflects ad spend and open alerts
    await db.alerts.raise(demo, "studio", "north", {
      severity: "warn",
      category: "test",
      title: "测试待办",
      reason: "检查汇总",
    });
    const ovAfter = await db.overview(demo, db.list, 28);
    assert.equal(ovAfter.combined.adSpend, 8500);
    assert.equal(ovAfter.combined.openAlerts, 1);
    assert.equal(ovAfter.combined.netAfterAds, ovAfter.combined.contribution - 8500);

    // Automation rules CRUD + RLS
    const rule = await db.rules.save(demo, "studio", "north", {
      name: "缺成本预警",
      trigger: "missing_cost",
      threshold: 2,
      action: "raise_alert",
      enabled: true,
      maxRunsPerDay: 5,
    });
    assert.equal(rule.version, 1);
    assert.equal((await db.rules.list(demo, "studio", "north")).length, 1);
    assert.equal((await db.rules.list(demo, "studio", "west")).length, 0);
    await assert.rejects(
      () => db.rules.toggle(viewer, "studio", "north", rule.id, false),
      /FORBIDDEN/,
    );
    assert.equal(await db.rules.toggle(demo, "studio", "north", rule.id, false), true);
    assert.equal(await db.rules.remove(demo, "studio", "north", rule.id), true);
    assert.equal((await db.rules.list(demo, "studio", "north")).length, 0);
  } finally {
    await db.close();
  }
});
