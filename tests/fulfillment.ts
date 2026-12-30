import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(7000);
const click = (name: string) =>
  page.getByRole("button", { name, exact: true }).first().click();
try {
  await page.goto("http://127.0.0.1:43127/", { waitUntil: "networkidle" });
  await page.getByText("演示工作区").waitFor();
  await click("订单履约");
  await click("同步订单");
  await page.getByRole("status").filter({ hasText: "已同步" }).waitFor();
  await page.screenshot({ path: ".local/screens/orders.png" });
  if (await page.getByText("查看包裹").count()) {
    await click("查看包裹");
    if (await page.getByText("登记运单", { exact: true }).count()) {
      await click("登记运单");
      await page.getByText("保存运单").waitFor();
    }
    await page.screenshot({ path: ".local/screens/parcel.png" });
    await click("关闭");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: ".local/screens/orders-mobile.png" });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  // Read a local demo listing as an editable fixture without changing the published item.
  await page.route("**/catalog", async (route) => {
    if (route.request().method() !== "GET") return route.abort();
    const response = await route.fetch(),
      data = await response.json();
    if (data.drafts.length)
      Object.assign(data.drafts[0], {
        status: "draft",
        remote: null,
        variants: null,
      });
    await route.fulfill({ response, json: data });
  });
  await page.locator("nav").getByText("商品草稿箱").click();
  await page.locator(".draftList").waitFor();
  if (await page.locator(".draftList .itemName").count()) {
    await page.locator(".draftList .itemName").first().click();
    await click("添加规格");
    await click("添加第二属性（如尺码）");
    await page.getByLabel("第二属性 ID").fill("567");
    await page
      .getByLabel("选择主图")
      .setInputFiles(".local/screens/orders-mobile.png");
    await page.getByText("下载预览图").waitFor();
    assert.ok(
      await page
        .locator(".sheet")
        .evaluate((x) => x.scrollWidth <= x.clientWidth),
    );
  }
} finally {
  await browser.close();
}
