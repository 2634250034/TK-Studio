import { test } from "node:test";
import assert from "node:assert/strict";
import {
  settlement,
  purchaseRequest,
  labelRequest,
} from "../apps/api/operations.ts";
import {
  quote,
  summarize,
  type Ledger,
} from "../packages/domain/operations.ts";
import { readOrder } from "../apps/api/fulfillment.ts";
const plan: NonNullable<Ledger["plan"]> = {
  offerId: "123456",
  spec: "red",
  product: "123",
  qty: 1,
  purchaseQty: 5,
  sku: "test",
  grant: "demo",
  pack: "101",
  budget: 1000,
  rate: "abc",
  tariff: {
    length: 30,
    width: 20,
    height: 11,
    grams: 400,
    divisor: 6000,
    step: 500,
    first: 400,
    extra: 150,
    surcharge: 30,
  },
};
test("材积进位与跨账单退款对账", () => {
  assert.deepEqual(quote(plan.tariff), {
    volume: 1100,
    billed: 1500,
    cost: 730,
  });
  const raw = {
    order_id: "123",
    currency: "USD",
    settlement_amount: "8.90",
    sku_transactions: [
      { statement_id: "7", settlement_amount: "12.00" },
      { statement_id: "8", settlement_amount: "-3.10" },
    ],
  };
  const row = readOrder({ id: "123", status: "COMPLETED", update_time: 123 });
  const ledger = {
    costs: { purchase: 300, shipment: 100, other: 10 },
    settlement: settlement("123", raw),
  };
  assert.equal(summarize(row, ledger).profit, 480);
  assert.throws(() => settlement("124", raw));
  assert.throws(() => settlement("123", { ...raw, currency: "GBP" }));
  ledger.settlement = settlement("123", { ...raw, settlement_amount: "8.99" });
  assert.equal(summarize(row, ledger).profit, null);
  assert.equal(summarize(row, ledger).difference, 9);
});
test("1688 请求及 Shippo 购单契约 · 核对起订量、限价、绑定和单号", async () => {
  const old = globalThis.fetch;
  let writes = 0;
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.hostname === "gw.open.1688.com") {
      const params = init?.body as URLSearchParams;
      assert.equal(JSON.parse(params.get("cargoParamList")!)[0].quantity, 5);
      assert.ok(params.get("_aop_signature"));
      return Response.json({ result: { orderIdStr: "123456789123456789" } });
    }
    if (u.pathname === "/rates/abc")
      return Response.json({
        object_id: "abc",
        currency: "USD",
        shipment: "shipping",
        amount: "7.30",
      });
    if (u.pathname === "/shipments/shipping")
      return Response.json({ metadata: "123" });
    assert.equal(u.pathname, "/transactions");
    writes++;
    return Response.json({
      status: "SUCCESS",
      tracking_number: "AB123456",
      object_id: "tx",
    });
  };
  try {
    const send = purchaseRequest(
      { appKey: "123", secret: "test", token: "token" },
      plan,
      JSON.stringify({
        fullName: "test",
        mobile: "test",
        provinceText: "test",
        cityText: "test",
        areaText: "test",
        address: "test",
      }),
    );
    assert.equal((await send()).buy, "123456789123456789");
    await assert.rejects(labelRequest("example", plan, "123", 729), /RATE/);
    await assert.rejects(labelRequest("example", plan, "456", 730), /RATE/);
    assert.equal(writes, 0);
    const buy = await labelRequest("example", plan, "123", 730);
    assert.equal((await buy()).charge, 730);
    assert.equal(writes, 1);
  } finally {
    globalThis.fetch = old;
  }
});
