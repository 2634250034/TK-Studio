import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { database, demo } from "../packages/db/index.ts";
import { workbench } from "../apps/api/workbench.ts";
import { sellerUrl, vault } from "../apps/api/providers.ts";
import { rank, type Service } from "../packages/domain/workbench.ts";
const scope = { actor: demo, org: "studio", shop: "north", session: "browser" };
const other = { ...scope, shop: "west" };
const user = { ...scope, actor: { ...demo, subject: "viewer" } };
const key = (service: Service) => ({
  op: "saveKey" as const,
  service,
  version: "",
  limit: 2,
  secret: "fake-secret-for-unit-tests",
  appKey: "public",
  authorizeUrl: "https://services.tiktokshop.com/open/authorize?service_id=123",
});
test("角色、店铺隔离、授权轮换与报价持久化", async () => {
  const db = await database({ seed: true });
  try {
    const w = workbench(db, false);
    await assert.rejects(w.summary(user), /FORBIDDEN/);
    await assert.rejects(
      w.perform(scope, { op: "member", subject: "demo", role: "remove" }),
      /FORBIDDEN/,
    );
    await w.perform(scope, {
      op: "member",
      subject: "viewer",
      role: "operator",
    });
    await assert.rejects(w.perform(user, key("tiktok")), /FORBIDDEN/);
    const rows = await w.rows(user);
    assert.equal(rows.length, 30);
    assert.deepEqual((await w.summary(user)).members, []);
    await w.perform(other, {
      op: "manual",
      title: "户外收纳包",
      category: "旅行用品",
      price: 2050,
      units: 1010,
    });
    const [manual] = await w.rows(other);
    assert.equal(manual.source, "manual");
    assert.equal(rank(manual).status, "待补报价");
    await w.perform(other, {
      op: "quote",
      id: manual.id,
      weight: 121,
      cost: 440,
      shipping: 350,
      other: 391,
      previous: 500,
    });
    await w.perform(other, { op: "analyze", id: manual.id });
    assert.match((await w.rows(other))[0].analysis!, /规则演示/);
    assert.ok(rows.some((x) => rank(x).status === "优先打样"));
    assert.equal(rank(rows[9]).score, null);
    await w.perform(user, {
      op: "quote",
      id: rows[9].id,
      cost: 200,
      shipping: 320,
      other: 300,
      weight: 150,
      previous: 250,
    });
    assert.notEqual(rank((await w.rows(scope))[9]).score, null);
    await w.perform(user, { op: "save", id: rows[0].id, saved: true });
    assert.equal(
      (await w.rows(other)).find((c) => c.id === rows[0].id)?.saved,
      false,
    );
    assert.equal((await w.rows(scope))[0].saved, true);
    await w.perform(scope, key("tiktok"));
    assert.equal((await w.summary(other)).keys.tiktok, undefined);
    await w.perform(scope, { op: "connect", shopId: "987" });
    await w.perform(scope, { op: "refresh" });
    await assert.rejects(w.perform(scope, { op: "refresh" }), /LIMIT/);
    const state = await w.summary(scope);
    assert.equal(state.binding?.id, "987");
    assert.ok(!JSON.stringify(state).includes("fake-secret"));
    await w.perform(scope, {
      op: "key",
      version: state.keys.tiktok!.version,
      service: "tiktok",
      change: "disable",
    });
    assert.equal((await w.summary(scope)).binding, undefined);
    await w.perform(scope, { op: "member", subject: "viewer", role: "remove" });
    await db.populate();
    await assert.rejects(w.rows(user), /FORBIDDEN/);
  } finally {
    await db.close();
  }
});
test("凭据封装、授权回调、搜索及模型接口契约（模拟远端）", async () => {
  const master = randomBytes(32);
  const box = vault(master);
  const sealed = box.seal({ secret: "example" }, "a");
  assert.equal(box.open(sealed, "a").secret, "example");
  assert.throws(() => box.open(sealed, "b"));
  assert.throws(() =>
    sellerUrl("https://example.org/open/authorize?service_id=1", "nonce"),
  );
  const db = await database({ seed: true });
  const original = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    seen.push(url.hostname);
    if (url.hostname === "auth.tiktok-shops.com")
      return Response.json({
        code: 0,
        data: {
          access_token: "a",
          refresh_token: "b",
          access_token_expire_in: 86400,
        },
      });
    if (url.hostname === "open-api.tiktokglobalshop.com")
      return Response.json({
        code: 0,
        data: {
          shops: [{ id: "123", region: "US", cipher: "shop", name: "Test US" }],
        },
      });
    if (url.hostname === "openapi.fastmoss.com")
      return Response.json({
        code: 0,
        data: {
          list: [
            {
              product_id: "20",
              region: "US",
              title: "Test Item",
              day7_units_sold: 481,
              floor_price: 29.99,
            },
          ],
        },
      });
    if (url.hostname === "dashscope.aliyuncs.com") {
      assert.ok(!String(init?.body).includes("Test Item"));
      return Response.json({
        choices: [{ message: { content: "测试模型建议" } }],
      });
    }
    throw Error("UNEXPECTED");
  };
  try {
    const w = workbench(db, true, master);
    for (const name of ["fastmoss", "bailian", "tiktok"] as const)
      await w.perform(scope, key(name));
    const { url } = await w.perform(scope, { op: "connect", shopId: "123" });
    const state = new URL(url!).searchParams.get("state")!;
    await assert.rejects(w.callback(demo, "wrong", state, "code"), /STALE/);
    await w.callback(demo, scope.session, state, "code");
    await assert.rejects(
      w.callback(demo, scope.session, state, "code"),
      /STALE/,
    );
    assert.equal((await w.summary(scope)).binding?.name, "Test US");
    await w.perform(scope, { op: "refresh" });
    await w.perform(scope, { op: "search", keyword: "desk" });
    const [c] = await w.rows(scope);
    assert.equal(c.price, 2999);
    await w.perform(scope, { op: "analyze", id: c.id });
    assert.equal((await w.rows(scope))[0].analysis, "测试模型建议");
    assert.equal(seen.length, 6);
    assert.ok(!JSON.stringify(await w.summary(scope)).includes("fake-secret"));
  } finally {
    globalThis.fetch = original;
    await db.close();
  }
});
