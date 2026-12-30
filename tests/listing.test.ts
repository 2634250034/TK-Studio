import { test } from "node:test";
import assert from "node:assert/strict";
import { database, demo } from "../packages/db/index.ts";
import { workbench } from "../apps/api/workbench.ts";
import {
  toUTC,
  pt,
  costOf,
  similarity,
  offerSchema,
} from "../packages/domain/listing.ts";
import { randomBytes } from "node:crypto";
const s = { actor: demo, org: "studio", shop: "north", session: "browser" };
const refs = (rows: { id: string; rev: number }[]) =>
  rows.map(({ id, rev }) => ({ id, rev }));
const offer = offerSchema.parse({
  offerId: "123456789",
  supplier: "供应商",
  title: "桌面理线夹",
  variant: "黑色",
  cny: 14,
  fx: 7,
  moq: 2,
  stock: 50,
  weight: 200,
  lead: 2,
  facts: "Black desk cable organizer",
});
test("美西时间和人民币折算", () => {
  assert.equal(toUTC("2027-03-14T02:30"), null);
  assert.equal(toUTC("2027-11-07T01:30"), null);
  assert.equal(pt(toUTC("2027-06-01T11:30")!), "2027-06-01T11:30");
  assert.equal(costOf(offer), 200);
});
test("模拟货源 → 批量修改 → 审核 → 暂停、撤销、恢复及发布回查", async () => {
  const db = await database({ seed: true });
  try {
    const w = workbench(db, false);
    const rows = await w.rows(s);
    const list = async () => (await w.catalog(s)).drafts;
    for (const r of rows.slice(0, 2)) {
      const o = (await w.catalog(s)).offers.find((x) => x.title === r.title)!;
      assert.equal(similarity(r, o), 100);
      const a = {
        op: "generate" as const,
        candidate: r.id,
        offer: o.id,
        ai: false,
      };
      await w.listing(s, a);
      await assert.rejects(w.listing(s, a), /DUPLICATE/);
    }
    assert.equal((await w.catalog({ ...s, shop: "west" })).drafts.length, 0);
    await assert.rejects(
      w.catalog({ ...s, actor: { ...demo, subject: "viewer" } }),
      /FORBIDDEN/,
    );
    const old = refs(await list());
    await w.listing(s, {
      op: "edit",
      refs: old,
      patch: { price: 3200, quantity: 10 },
    });
    await assert.rejects(
      w.listing(s, {
        op: "edit",
        refs: [refs(await list())[0], old[1]],
        patch: { price: 1 },
      }),
      /STALE/,
    );
    assert.ok((await list()).every((d) => d.price === 3200));
    const act = async (op: "cancel" | "approve") =>
      w.listing(s, { op, refs: refs(await list()) });
    await act("approve");
    await w.listing(s, {
      op: "edit",
      refs: refs(await list()),
      patch: { price: 3100 },
    });
    assert.equal((await list())[0].status, "draft");
    const now = Date.now();
    const schedule = async () =>
      w.listing(s, {
        op: "schedule",
        refs: refs(await list()),
        at: now + 60000,
        target: "demo",
      });
    await assert.rejects(schedule(), /LOCKED/);
    await act("approve");
    await schedule();
    await act("cancel");
    await schedule();
    await w.listing(s, { op: "pause", paused: true });
    await w.tick(now + 61000);
    assert.equal((await list())[0].status, "queued");
    await w.listing(s, { op: "pause", paused: false });
    const reloaded = workbench(db, false);
    await Promise.all([w.tick(now + 61000), reloaded.tick(now + 61000)]);
    assert.equal((await list())[0].status, "review");
    await reloaded.tick(now + 65000);
    assert.ok(
      (await list()).every(
        (d) =>
          d.status === "listed" &&
          d.remote?.startsWith("DEMO-") &&
          d.history.filter((e) => e.event === "开始提交").length === 1,
      ),
    );
  } finally {
    await db.close();
  }
});
test("模拟真实接口契约，关闭写开关、超时及撤权均不能重复创建", async () => {
  const db = await database({ seed: true }),
    orig = fetch,
    master = randomBytes(32);
  const w = workbench(db, true, master, true);
  let writes = 0;
  globalThis.fetch = async (url, opts) => {
    const u = new URL(String(url));
    if (u.hostname === "auth.tiktok-shops.com")
      return Response.json({
        code: 0,
        data: {
          access_token: "a",
          refresh_token: "b",
          access_token_expire_in: 86400,
        },
      });
    if (u.pathname.includes("authorization"))
      return Response.json({
        code: 0,
        data: {
          shops: [{ id: "123", name: "US", region: "US", cipher: "cipher" }],
        },
      });
    if (u.hostname === "dashscope.aliyuncs.com")
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "Cable holder",
                description: "Black desk cable organizer",
              }),
            },
          },
        ],
      });
    if (u.pathname === "/product/202309/products" && opts?.method === "POST") {
      writes++;
      const payload = JSON.parse(String(opts.body));
      assert.ok(payload.idempotency_key);
      assert.equal(payload.save_mode, "LISTING");
      throw Error("timeout");
    }
    throw Error("unexpected");
  };
  try {
    for (const service of ["bailian", "tiktok"] as const)
      await w.perform(s, {
        op: "saveKey",
        secret: "test-demo-123",
        limit: 30,
        version: "",
        service,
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
    await w.perform(s, {
      op: "manual",
      title: offer.title,
      category: "收纳",
      units: 10,
      price: 3000,
    });
    await w.listing(s, { op: "offers", offers: [offer] });
    const list = async () => (await w.catalog(s)).drafts;
    const ref = async () => refs(await list());
    await w.listing(s, {
      op: "generate",
      candidate: (await w.rows(s))[0].id,
      offer: (await w.catalog(s)).offers[0].id,
      ai: true,
    });
    assert.equal((await list())[0].origin, "ai");
    await assert.rejects(
      w.listing(s, { op: "approve", refs: await ref() }),
      /REVIEW/,
    );
    await w.listing(s, {
      op: "edit",
      refs: await ref(),
      patch: {
        category: "123",
        warehouse: "234",
        brand: "567",
        image: "tos-example/test",
        dimensions: [20, 20, 10],
        shipping: 350,
        other: 220,
      },
    });
    await w.listing(s, { op: "approve", refs: await ref() });
    const plan = {
      op: "schedule" as const,
      at: Date.now(),
      target: "123",
      refs: await ref(),
    };
    await assert.rejects(workbench(db, true, master).listing(s, plan), /BIND/);
    await w.listing(s, plan);
    await w.perform(s, { op: "disconnect" });
    await w.tick();
    assert.equal((await list())[0].status, "blocked");
    assert.equal(writes, 0);
    const second = await w.perform(s, { op: "connect", shopId: "123" });
    await w.callback(
      demo,
      s.session,
      new URL(second.url!).searchParams.get("state")!,
      "code",
    );
    await w.listing(s, { op: "approve", refs: await ref() });
    await w.listing(s, { ...plan, refs: await ref() });
    await w.tick();
    await w.tick(Date.now() + 900000);
    assert.equal(writes, 1);
    assert.equal((await list())[0].status, "unknown");
  } finally {
    globalThis.fetch = orig;
    await db.close();
  }
});
test("1688 关键词接口、CSV 更新及旧报价拦截", async () => {
  const db = await database({ seed: true }),
    orig = fetch;
  const w = workbench(db, true, randomBytes(32));
  try {
    globalThis.fetch = async (url, opts) => {
      assert.equal(new URL(String(url)).hostname, "gw.open.1688.com");
      assert.equal(
        JSON.parse((opts!.body as URLSearchParams).get("searchParams")!)
          .keyword,
        "收纳",
      );
      return Response.json({
        success: true,
        result: {
          result: [
            {
              offerId: offer.offerId,
              subject: offer.title,
              priceInfo: { price: "14" },
            },
          ],
        },
      });
    };
    await w.perform(s, {
      op: "saveKey",
      service: "sourcing",
      version: "",
      secret: "fake-secret",
      token: "fake-token",
      appKey: "1234",
      limit: 1,
    });
    assert.equal((await w.sourcing(s, "收纳"))[0].cny, 14);
    await assert.rejects(w.sourcing(s, "收纳"), /LIMIT/);
    const csv =
      "offerId,supplier,title,variant,cny,fx,moq,stock,weight,lead,facts\n123456789,供应 A,收纳,白色,14.50,7.2,2,70,150,2,White Organizer";
    await w.listing(s, { op: "csv", csv });
    await assert.rejects(
      w.listing(s, { op: "csv", csv: csv.replace("14.50", "") }),
      /BAD_OFFER/,
    );
    const [o] = (await w.catalog(s)).offers;
    assert.equal(o.cny, 14.5);
    await w.perform(s, {
      op: "manual",
      title: "收纳",
      category: "旅行",
      units: 20,
      price: 3000,
    });
    await w.listing(s, {
      op: "generate",
      candidate: (await w.rows(s))[0].id,
      offer: o.id,
      ai: false,
    });
    const ids = async () => refs((await w.catalog(s)).drafts);
    await w.listing(s, { op: "csv", csv: csv.replace("14.50", "17") });
    await assert.rejects(
      w.listing(s, { op: "approve", refs: await ids() }),
      /REVIEW/,
    );
    await w.listing(s, { op: "renew", refs: await ids() });
    assert.equal((await w.catalog(s)).drafts[0].offer.cny, 17);
  } finally {
    globalThis.fetch = orig;
    await db.close();
  }
});
