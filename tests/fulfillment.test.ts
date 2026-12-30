import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { workbench } from "../apps/api/workbench.ts";
import { database, demo } from "../packages/db/index.ts";
import { readOrder } from "../apps/api/fulfillment.ts";
import { productApi } from "../apps/api/providers.ts";
import { block, inventory } from "../packages/domain/fulfillment.ts";
import { issue, type Draft } from "../packages/domain/listing.ts";
const s = { actor: demo, org: "studio", shop: "north", session: "demo" };
const variants = {
  attribute: "123",
  primary: "Black",
  second: { attribute: "234", primary: "S" },
  extra: [
    { sku: "white", value: "White", secondary: "L", quantity: 5, price: 3900 },
  ],
};
test("多规格审核、模拟上架、自动回传、重复同步与店铺隔离", async () => {
  const db = await database({ seed: true });
  try {
    const w = workbench(db, false);
    const c = (await w.rows(s))[0],
      o = (await w.catalog(s)).offers.find((x) => x.title === c.title)!;
    await w.listing(s, {
      op: "generate",
      candidate: c.id,
      offer: o.id,
      ai: false,
    });
    const draft = async () => (await w.catalog(s)).drafts[0];
    const ref = async () => {
      const { id, rev } = await draft();
      return [{ id, rev }];
    };
    await w.listing(s, {
      op: "edit",
      refs: await ref(),
      patch: { variants, price: 3500 },
    });
    const d = await draft();
    assert.ok(issue({ ...d, quantity: o.stock }, Date.now(), false));
    assert.ok(
      issue(
        {
          ...d,
          variants: {
            ...variants,
            extra: [{ ...variants.extra[0], price: 2 }],
          },
        },
        Date.now(),
        false,
      ),
    );
    await assert.rejects(
      w.listing(s, { op: "edit", refs: await ref(), patch: { sku: "WHITE" } }),
      /DUPLICATE/,
    );
    await w.listing(s, { op: "approve", refs: await ref() });
    const now = Date.now();
    await w.listing(s, {
      op: "schedule",
      refs: await ref(),
      target: "demo",
      at: now + 60000,
    });
    await w.tick(now + 61000);
    await w.tick(now + 65000);
    await w.fulfill(s, { op: "sync" });
    const view = async () => w.board(s);
    assert.equal((await view()).inventory.length, 2);
    const { id } = (await view()).rows[0];
    await w.fulfill(s, { op: "poll", enabled: true });
    const accounting = async () => (await w.operations(s)).rows[0];
    const version = async () => ({
      id,
      target: "demo",
      rev: (await accounting()).rev,
    });
    const plan = {
      op: "plan" as const,
      ...(await version()),
      spec: "red",
      rate: "",
      autoBuy: true,
      tariff: {
        grams: 5000,
        length: 20,
        width: 10,
        height: 10,
        divisor: 6000,
        step: 500,
        first: 100,
        extra: 100,
        surcharge: 0,
      },
    };
    await w.operate(s, plan);
    await assert.rejects(w.operate(s, plan), /STALE/);
    await w.tick(now + 66000);
    assert.equal((await accounting()).ledger.buy, "PO-" + id);
    assert.equal((await accounting()).ledger.plan?.purchaseQty, o.moq);
    await w.operate(s, {
      op: "receive",
      autoLabel: true,
      ...(await version()),
    });
    await w.tick(now + 400000);
    assert.equal((await accounting()).ledger.charge, 1000);
    const { rev } = await version();

    await w.fulfill(s, {
      op: "register",
      id,
      rev,
      provider: "1",
      carrier: "demo",
      tracking: (await accounting()).ledger.tracking!,
      auto: true,
    });
    await workbench(db, false).tick(now + 750000);
    assert.equal((await view()).rows[0].parcel?.result, "sent");
    await w.fulfill(s, { op: "sync" });
    assert.equal((await view()).rows[0].status, "IN_TRANSIT");
    assert.equal((await view()).inventory[0].used, 1);
    await w.operate(s, { op: "settle", ...(await version()) });
    assert.equal((await accounting()).summary.profit, null);
    await w.operate(s, {
      op: "costs",
      ...(await version()),
      costs: { purchase: 1000, shipment: 2500, other: 250 },
    });
    assert.equal((await accounting()).summary.profit, -600);
    assert.ok((await accounting()).summary.alerts.includes("订单亏损"));

    assert.equal((await w.board({ ...s, shop: "west" })).rows.length, 0);
    await assert.rejects(
      w.board({ ...s, actor: { ...demo, subject: "viewer" } }),
      /FORBIDDEN/,
    );
  } finally {
    await db.close();
  }
});
test("真实模式契约 · 分页、签名、轨迹、平台复核及超时防重", async () => {
  const db = await database({ seed: true }),
    master = randomBytes(32),
    w = workbench(db, true, master, false, true),
    old = fetch;
  const raw = {
    id: "12345",
    update_time: 100,
    status: "AWAITING_SHIPMENT",
    shipping_type: "SELLER",
    fulfillment_type: "FULFILLMENT_BY_SELLER",
    packages: [{ id: "555" }],
    delivery_option_id: "222",
    line_items: [{ seller_sku: "white", product_id: "333" }],
    recipient_address: { name: "PRIVATE" },
  };
  const d = {
    sku: "black",
    price: 4200,
    quantity: 5,
    target: "123",
    status: "listed",
    remote: "333",
    variants,
    offer: { weight: 100 },
    dimensions: [1, 1, 1],
    description: "test",
  } as Draft;
  const stock = inventory([d], { target: "123", rows: [] });
  for (const override of [
    { shipping_type: "TIKTOK" },
    { is_on_hold: true },
    { packages: [] },
    { packages: [{ id: "1" }, { id: "2" }] },
    { status: "CANCELLED" },
  ])
    assert.ok(block(readOrder({ ...raw, ...override }), stock));
  let sent = 0,
    held = true,
    state = "PRE_TRANSIT";
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url)),
      ok = (data: object) => Response.json({ code: 0, data });
    if (u.hostname === "dashscope.aliyuncs.com") {
      assert.equal(
        JSON.parse(String(init?.body)).model,
        "qwen-image-edit-plus",
      );
      return Response.json({
        output: {
          choices: [
            {
              message: {
                content: [{ image: "https://example.aliyuncs.com/main.jpg" }],
              },
            },
          ],
        },
      });
    }
    if (u.hostname === "example.aliyuncs.com")
      return new Response(new Uint8Array([255, 216, 255]), {
        headers: { "Content-Type": "image/jpeg" },
      });
    if (u.hostname === "auth.tiktok-shops.com")
      return ok({
        access_token: "a",
        refresh_token: "b",
        access_token_expire_in: 86400,
      });
    if (u.hostname === "api.goshippo.com")
      return Response.json({
        tracking_number: "ABC123",
        carrier: "usps",
        tracking_status: { status: state },
      });
    if (u.pathname.includes("authorization"))
      return ok({
        shops: [{ id: "123", name: "US", region: "US", cipher: "abc" }],
      });
    assert.ok(u.searchParams.get("sign"));
    if (u.pathname.endsWith("/products")) {
      const skus = JSON.parse(String(init?.body)).skus;
      assert.equal(skus[1].sales_attributes[1].value_name, "L");
      assert.equal(skus[0].sales_attributes[1].value_name, "S");
      assert.equal(skus[1].sales_attributes[0].value_name, "White");
      assert.equal(skus[0].sales_attributes[0].value_name, "Black");
      return ok({ product_id: "333" });
    }
    if (u.pathname.endsWith("/images/upload")) {
      assert.ok(init?.body instanceof FormData);
      return ok({ uri: "tos-main/file" });
    }
    if (u.pathname.endsWith("/search"))
      return ok({
        orders: [raw],
        next_page_token: u.searchParams.has("page_token") ? "" : "next",
      });
    if (u.pathname.endsWith("/shipping_providers"))
      return ok({ shipping_providers: [{ id: "101", name: "USPS" }] });
    if (u.pathname.endsWith("/orders"))
      return ok({ orders: [{ ...raw, is_on_hold: held }] });
    if (u.pathname.endsWith("/555/ship")) {
      assert.equal(
        JSON.parse(String(init?.body)).self_shipment.tracking_number,
        "ABC123",
      );
      sent++;
      throw Error("timeout");
    }
    throw Error("unexpected");
  };
  try {
    await productApi(
      { appKey: "a", secret: "secret", authorizeUrl: "" },
      { cipher: "abc", access_token: "tok" },
      d,
      false,
    );
    for (const service of ["tiktok", "shippo", "bailian"] as const)
      await w.perform(s, {
        op: "saveKey",
        service,
        version: "",
        secret: "test-secret",
        limit: 50,
        appKey: "a",
        authorizeUrl:
          "https://services.tiktokshop.com/open/authorize?service_id=1",
      });
    const { url } = await w.perform(s, { op: "connect", shopId: "123" });
    await w.callback(
      demo,
      s.session,
      new URL(url!).searchParams.get("state")!,
      "code",
    );
    await db.scoped(demo, s.org, s.shop, async (q) => {
      await q(
        "UPDATE studio_state SET payload=payload || $1::jsonb WHERE namespace='live'",
        [
          JSON.stringify({
            catalog: { drafts: [d], offers: [], paused: false },
          }),
        ],
      );
    });
    assert.deepEqual(
      await w.picture(s, {
        op: "optimize",
        target: "123",
        image: "data:image/jpeg;base64,/9j/",
      }),
      { image: "data:image/jpeg;base64,/9j/" },
    );
    assert.deepEqual(
      await w.picture(s, {
        op: "upload",
        target: "123",
        image: "data:image/jpeg;base64,/9j/",
      }),
      { uri: "tos-main/file" },
    );
    await w.fulfill(s, { op: "sync" });
    assert.ok((await w.board(s)).more);
    await w.fulfill(s, { op: "sync" });
    const view = await w.board(s);
    assert.equal(view.rows.length, 1);
    assert.ok(!JSON.stringify(view).includes("PRIVATE"));
    assert.ok(view.cursor);
    const id = raw.id;
    await w.fulfill(s, {
      op: "register",
      id,
      rev: 1,
      tracking: "ABC123",
      provider: "101",
      carrier: "usps",
      auto: false,
    });
    const ship = async (instance = w) =>
      instance.fulfill(s, {
        op: "ship",
        id,
        rev: (await w.board(s)).rows[0].rev,
      });
    await ship();
    assert.equal(sent, 0);
    state = "TRANSIT";
    await assert.rejects(ship(workbench(db, true, master)), /LOCKED/);
    await assert.rejects(ship(), /STALE/);
    held = false;
    await ship();
    assert.equal((await w.board(s)).rows[0].parcel?.result, "unknown");
    await assert.rejects(ship(), /LOCKED/);
    assert.equal(sent, 1);
  } finally {
    globalThis.fetch = old;
    await db.close();
  }
});
