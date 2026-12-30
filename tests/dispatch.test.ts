import { test } from "node:test";
import assert from "node:assert/strict";
import { database, demo } from "../packages/db/index.ts";
import { workbench } from "../apps/api/workbench.ts";
import * as dhl from "../apps/api/dhl.ts";
import type { Journey, Declaration } from "../packages/domain/dispatch.ts";
const s = { actor: demo, org: "studio", shop: "north", session: "demo" };
const dimensions = { grams: 500, width: 10, length: 20, height: 15 };
const customs: Declaration = {
  description: "Cotton bag",
  unitCents: 2000,
  netGrams: 350,
  origin: "CN",
  hs: "0000000000",
  terms: "DAP",
  pickup:
    new Date(Date.now() + 32 * 3600000).toISOString().slice(0, 11) + "10:00",
  close: "17:30",
};
test("中国仓发货 · 报价、撤销、并发下单、打印、异常处理及签收", async () => {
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
    const refs = async () => {
      const { id, rev } = (await w.catalog(s)).drafts[0];
      return [{ id, rev }];
    };
    await w.listing(s, {
      op: "edit",
      refs: await refs(),
      patch: { price: 3500 },
    });
    await w.listing(s, { op: "approve", refs: await refs() });
    const now = Date.now();
    await w.listing(s, {
      op: "schedule",
      refs: await refs(),
      target: "demo",
      at: now + 60000,
    });
    await w.tick(now + 61000);
    await w.tick(now + 65000);
    await w.fulfill(s, { op: "sync" });
    const first = async () => (await w.logistics(s)).rows[0];
    const ref = async () => {
      const { id, rev } = await first();
      return { id, rev, target: "demo" };
    };
    await w.transport(s, {
      op: "quote",
      ...(await ref()),
      customs,
      dimensions,
    });
    const book = async () =>
      w.transport(s, {
        op: "book",
        code: "P",
        approval: true,
        ...(await ref()),
      });
    await book();
    await w.transport(s, { op: "cancel", ...(await ref()) });
    await book();
    await Promise.all([
      w.tick(now + 70000),
      workbench(db, false).tick(now + 70000),
    ]);
    assert.equal((await first()).journey?.phase, "booked");
    assert.ok((await first()).journey?.pickup);
    await assert.rejects(book(), /LOCKED/);
    assert.deepEqual(
      await w.transport(s, { op: "print", doc: "label", ...(await ref()) }),
      { demo: true },
    );
    await w.transport(s, { op: "simulateDelay", ...(await ref()) });
    assert.ok((await first()).journey?.issue);
    await w.transport(s, { op: "note", note: "资料已提交", ...(await ref()) });
    await w.transport(s, { op: "track", ...(await ref()) });
    assert.equal((await first()).journey?.phase, "transit");
    const { id, rev } = await ref();
    await w.fulfill(s, { op: "ship", id, rev });
    await w.transport(s, { op: "track", ...(await ref()) });
    assert.equal((await first()).journey?.phase, "delivered");
    assert.equal((await first()).journey?.notes.length, 1);
    assert.equal((await w.board(s)).rows[0].status, "DELIVERED");
    assert.equal((await w.logistics({ ...s, shop: "west" })).rows.length, 0);
  } finally {
    await db.close();
  }
});
test("DHL 模拟接口 · 报价币种、申报净重、面单、揽收确认与事件排序", async () => {
  const old = fetch;
  const sender = {
    name: "demo",
    phone: "123",
    company: "demo",
    city: "Shenzhen",
    postal: "518000",
    address: "sample",
  };
  const cfg = { user: "demo", password: "test", account: "123456789", sender };
  const b = { ...dimensions, qty: 2 };
  assert.throws(
    () => dhl.validate({ ...customs, netGrams: 501 }, b),
    /CUSTOMS/,
  );
  globalThis.fetch = async (url) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/rates"))
      return Response.json({
        products: [
          {
            productCode: "P",
            productName: "express",
            totalPrice: [
              { currencyType: "BIL", priceCurrency: "CNY", price: 123.45 },
            ],
          },
        ],
      });
    if (path.endsWith("/shipments"))
      return Response.json({
        shipmentTrackingNumber: "1234567890",
        dispatchConfirmationNumber: "PU",
        documents: [{ typeCode: "label", content: "JVBERi0=" }],
      });
    return Response.json({
      shipments: [
        {
          shipmentTrackingNumber: "1234567890",
          events: ["OK", "PU"].map((typeCode, i) => ({
            typeCode,
            date: "2026-01-0" + (2 - i),
            time: "10:00:00",
            description: typeCode,
          })),
        },
      ],
    });
  };
  try {
    const [selected] = await dhl.rates(cfg, sender, b, customs);
    assert.equal(selected.cents, 12345);
    const j = {
      box: b,
      customs,
      selected,
      phase: "booked",
      events: [],
    } as unknown as Journey;
    const body = dhl.shipment(cfg, sender, "1", j);
    assert.equal(body.content.declaredValue, 40);
    assert.equal(body.pickup.isRequested, true);
    const result = await dhl.bookDhl(cfg, body);
    assert.equal(result.pickup, "PU");
    assert.ok(result.docs.label);
    dhl.applyTrace(j, await dhl.trace(cfg, result.tracking), Date.now());
    assert.equal(j.phase, "delivered");
  } finally {
    globalThis.fetch = old;
  }
});
