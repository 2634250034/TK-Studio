import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 960 },
  });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => console.error("PAGEERROR:", e.message));

  await page.goto("http://127.0.0.1:43127/", { waitUntil: "networkidle" });
  const navClick = (name: string) =>
    page.locator("aside nav").getByRole("button", { name, exact: true }).click();

  // 1. 多店总览
  await navClick("多店总览");
  await page.getByRole("heading", { name: "多店总览" }).waitFor();
  await page.getByText("合并支付总额").waitFor();

  // 2. 广告分摊
  await navClick("广告分摊");
  await page.getByRole("heading", { name: "广告分摊" }).waitFor();
  await page.getByText("SKU 维度广告分摊与净贡献").waitFor();

  // 3. 待办与规则
  await navClick("待办与规则");
  await page.getByRole("heading", { name: "待办与规则" }).waitFor();
  await page.getByText("站内告警与今日待办").waitFor();

  // 4. Agent 工作台
  await navClick("Agent 工作台");
  await page.getByRole("heading", { name: "Agent 工作台" }).waitFor();
  await page.getByText("对话与工具执行流").waitFor();

  // 5. 工作流编排 + 模拟运行
  await navClick("工作流编排");
  await page.getByRole("heading", { name: "工作流编排" }).waitFor();
  await page.getByRole("button", { name: "模拟运行" }).click();
  await page.getByText("只读脱敏日志回显").waitFor();

  // Mobile overflow check across new pages
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ["多店总览", "广告分摊", "待办与规则", "Agent 工作台", "工作流编排"]) {
    await navClick(name);
    await page.waitForTimeout(200);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `Mobile overflow on ${name}`,
    );
  }
  console.log("Growth + Agent + Workflow browser E2E OK");
} finally {
  await browser.close();
}
