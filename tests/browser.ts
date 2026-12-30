import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
await mkdir(".local/screens", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage({
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  p.setDefaultTimeout(7500);
  p.on("pageerror", (e) => console.error(e.message));
  p.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  await p.goto("http://127.0.0.1:43127/", { waitUntil: "networkidle" });
  console.log((await p.locator("body").innerText()).slice(0, 250));
  await p.locator(".kpi").waitFor();
  for (const theme of ["浅色", "深色"]) {
    await p.setViewportSize({ width: 1440, height: 1020 });
    await p.getByTitle(theme).click();
    for (const width of [1440, 1280, 768, 390]) {
      await p.setViewportSize({ width, height: 1020 });
      await p.waitForTimeout(300);
      await p.screenshot({
        path: ".local/screens/" + width + theme + ".png",
        fullPage: true,
      });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
  }
  await p.setViewportSize({ width: 1440, height: 1020 });
  const click = async (name: string) =>
    p.getByRole("button", { name, exact: true }).click();
  await p.getByLabel("选择店铺").click();
  await p.getByRole("option", { name: "Westbay US" }).click();
  await p.locator(".sub").filter({ hasText: "Westbay US" }).first().waitFor();
  await p.locator("tbody button").first().click();
  await p.locator("tbody button").first().click();
  await p.getByText("订单贡献明细").waitFor();
  await click("关闭");
  await click("利润试算");
  await p.getByText("通过利润初筛", { exact: true }).waitFor();
  await click("经营概览");
  await click("导入");
  await p.getByLabel("CSV 文件").setInputFiles("apps/web/public/orders.csv");
  await click("校验并预览");
  await p.getByText(/预计新增/).waitFor();
  await click("关闭");
  await p.getByTitle("浅色").click();
  await click("AI 选品中心");
  await p.locator(".itemName").first().waitFor();
  await p.screenshot({ path: ".local/screens/selection.png" });
  await p.getByLabel("重量上限").fill("500");
  await p.getByLabel("最低贡献率").fill("30");
  await p.locator(".itemName").first().waitFor();
  await click("重置");
  await click("＋ 录入候选");
  await p.getByLabel("商品名称").fill("录入预览");
  await click("关闭");
  await p.locator(".itemName").first().click();
  await p.getByText("保存报价并重算").waitFor();
  await click("关闭");
  await click("成员权限");
  await p.getByText("店铺成员", { exact: false }).waitFor();
  await p.getByLabel("成员标识").fill("test-preview");
  await click("店铺授权");
  await p.getByText("授权范围").waitFor();
  await click("API Key 管理");
  await p.getByText("FastMoss", { exact: true }).waitFor();
  await p.setViewportSize({ width: 390, height: 840 });
  for (const page of ["API Key 管理", "店铺授权", "成员权限", "AI 选品中心"]) {
    await click(page);
    await p.locator("main article").first().waitFor();
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      page,
    );
  }
  await p.screenshot({ path: ".local/screens/selection-mobile.png" });
  console.log("8 layouts, shop, drill-down, quote and import preview OK");
} finally {
  await browser.close();
}
