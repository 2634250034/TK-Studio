import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
await mkdir(".local/screens", { recursive: true });
const b = await chromium.launch({ channel: "chrome", headless: true });
const p = await b.newPage({
  viewport: { width: 1440, height: 1000 },
  reducedMotion: "reduce",
});
p.setDefaultTimeout(8500);
const btn = (name: string) => p.getByRole("button", { name, exact: true });
const shot = async (name: string) =>
  p.screenshot({ path: ".local/screens/" + name + ".png" });
p.on("pageerror", (e) => console.error(e.message));
p.on("response", (r) => {
  if (r.status() >= 400) console.log(r.status(), r.url());
});
try {
  await p.goto("http://127.0.0.1:43127/", { waitUntil: "networkidle" });
  await p.getByText("演示工作区").waitFor();
  await btn("AI 选品中心").click();
  await p.locator(".itemName").first().click();
  await btn("匹配 1688 货源").click();
  await btn("核对货源").first().waitFor();
  await shot("suppliers");
  if (process.env.TK_TEST_PUBLISH === "demo") {
    if (await p.getByText("该候选已生成草稿", { exact: false }).count())
      throw Error("Use an untouched demo database for the write test");
    else {
      await btn("核对货源").first().click();
      await btn("确认并生成模板草稿").click();
    }
    await p.getByRole("heading", { name: "商品草稿箱" }).waitFor();
    await shot("drafts");
    await p.locator("tbody input[type=checkbox]").first().check();
    p.on("dialog", (d) => d.accept());
    await btn("批量编辑").click();
    await p.getByLabel("售价 $").fill("32");
    await btn("保存修改").click();
    await p.getByText("$32.00", { exact: true }).first().waitFor();

    await btn("审核").first().click();
    await btn("排期").first().click();
    await btn("5 秒后模拟送审").click();
    await p
      .getByText("模拟上架", { exact: true })
      .first()
      .waitFor({ timeout: 30000 });
    await shot("publish");
    console.log("Demo listing OK");
  }
  for (const page of ["1688 货源", "商品草稿箱", "铺货任务"]) {
    await p.setViewportSize({ width: 390, height: 840 });
    await p.locator("nav").getByText(page, { exact: true }).click();
    await p.locator(".catalog article").first().waitFor();
    await shot(page + "-mobile");
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      page,
    );
  }
} catch (e) {
  console.log((await p.locator("body").innerText()).slice(-550));
  await shot("publish-error");
  throw e;
} finally {
  await b.close();
}
