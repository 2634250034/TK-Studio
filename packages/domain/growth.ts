import { z } from "zod";
import { day, profit, totals, type Order } from "./index.ts";

export const adSpendInput = z.object({
  reportDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  campaign: z.string().trim().min(1).max(120),
  sku: z.string().trim().max(48).default(""),
  spendCents: z.number().int().min(0).max(1e9),
  gmvCents: z.number().int().min(0).max(1e9).default(0),
});
export type AdSpendInput = z.infer<typeof adSpendInput>;

export type AdSpendRow = AdSpendInput & {
  id: string;
  currency: string;
  source: string;
  createdAt: string;
};

export const ruleTriggerSchema = z.enum([
  "margin_drop",
  "missing_cost",
  "refund_spike",
]);
export type RuleTrigger = z.infer<typeof ruleTriggerSchema>;

export const ruleActionSchema = z.enum(["raise_alert", "pause_publish"]);
export type RuleAction = z.infer<typeof ruleActionSchema>;

export const ruleInputSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(100),
  trigger: ruleTriggerSchema,
  /**
   * margin_drop: minimum acceptable margin % (0-100)
   * missing_cost: max allowed missing-cost orders before alert
   * refund_spike: max acceptable refund rate % (0-100)
   */
  threshold: z.number().int().min(0).max(10000),
  action: ruleActionSchema,
  enabled: z.boolean().default(true),
  maxRunsPerDay: z.number().int().min(1).max(100).default(5),
});
export type RuleInput = z.infer<typeof ruleInputSchema>;

export type RuleRecord = RuleInput & {
  id: string;
  version: number;
  lastRunAt: string | null;
  createdAt: string;
};

export type SkuAdAllocation = {
  sku: string;
  title: string;
  orders: number;
  gmvCents: number;
  contributionBeforeAds: number;
  directAdCents: number;
  sharedAdCents: number;
  totalAdCents: number;
  contributionAfterAds: number;
  roas: number | null;
};

/**
 * Allocates SKU-level ad spend directly and distributes shop-level (unattributed)
 * ad spend proportionally by GMV share with exact integer-cent conservation.
 */
export function allocateAdSpend(orders: Order[], ads: AdSpendInput[]) {
  const bySku = new Map<
    string,
    { sku: string; title: string; orders: number; gmv: number; contrib: number; directAd: number; sharedAd: number }
  >();

  for (const o of orders) {
    const entry = bySku.get(o.sku) ?? {
      sku: o.sku,
      title: o.title,
      orders: 0,
      gmv: 0,
      contrib: 0,
      directAd: 0,
      sharedAd: 0,
    };
    entry.orders += 1;
    entry.gmv += o.paid;
    const p = profit(o);
    if (p !== null) entry.contrib += p;
    bySku.set(o.sku, entry);
  }

  let totalSpend = 0;
  let totalAdGmv = 0;
  let unallocatedPool = 0;

  for (const ad of ads) {
    totalSpend += ad.spendCents;
    totalAdGmv += ad.gmvCents;
    if (ad.sku && bySku.has(ad.sku)) {
      bySku.get(ad.sku)!.directAd += ad.spendCents;
    } else if (ad.sku) {
      bySku.set(ad.sku, {
        sku: ad.sku,
        title: ad.sku,
        orders: 0,
        gmv: 0,
        contrib: 0,
        directAd: ad.spendCents,
        sharedAd: 0,
      });
    } else {
      unallocatedPool += ad.spendCents;
    }
  }

  const skuList = Array.from(bySku.values()).sort((a, b) => b.gmv - a.gmv || a.sku.localeCompare(b.sku));
  const totalOrderGmv = skuList.reduce((s, x) => s + x.gmv, 0);
  let unallocatedRemainder = 0;

  if (unallocatedPool > 0 && totalOrderGmv > 0) {
    const shares = skuList.map((item) => {
      const exact = (unallocatedPool * item.gmv) / totalOrderGmv;
      const floor = Math.floor(exact);
      return { item, floor, frac: exact - floor };
    });
    let distributed = shares.reduce((s, x) => s + x.floor, 0);
    let rem = unallocatedPool - distributed;
    const byFrac = [...shares].sort(
      (a, b) => b.frac - a.frac || b.item.gmv - a.item.gmv,
    );
    for (let i = 0; i < rem && i < byFrac.length; i++) {
      byFrac[i].floor += 1;
    }
    for (const s of shares) {
      s.item.sharedAd += s.floor;
    }
  } else if (unallocatedPool > 0) {
    unallocatedRemainder = unallocatedPool;
  }

  const rows: SkuAdAllocation[] = skuList.map((x) => {
    const totalAd = x.directAd + x.sharedAd;
    return {
      sku: x.sku,
      title: x.title,
      orders: x.orders,
      gmvCents: x.gmv,
      contributionBeforeAds: x.contrib,
      directAdCents: x.directAd,
      sharedAdCents: x.sharedAd,
      totalAdCents: totalAd,
      contributionAfterAds: x.contrib - totalAd,
      roas: totalAd > 0 ? Number((x.gmv / totalAd).toFixed(2)) : null,
    };
  });

  return {
    totalSpendCents: totalSpend,
    totalAdGmvCents: totalAdGmv,
    unallocatedCents: unallocatedRemainder,
    overallRoas: totalSpend > 0 ? Number((totalAdGmv / totalSpend).toFixed(2)) : null,
    rows,
  };
}

export type RuleSimulation = {
  matched: boolean;
  summary: string;
  hits: { ref: string; label: string; value: string }[];
};

/**
 * Simulates an automation rule against recent shop orders without side effects.
 */
export function simulateRule(
  rule: Pick<RuleInput, "name" | "trigger" | "threshold" | "action">,
  orders: Order[],
  windowDays = 28,
): RuleSimulation {
  if (!orders.length) {
    return { matched: false, summary: "当前区间暂无订单数据，未命中规则。", hits: [] };
  }
  const latest = orders.reduce((m, o) => (o.day > m ? o.day : m), orders[0].day);
  const start = day(latest, 1 - windowDays);
  const recent = orders.filter((o) => o.day >= start && o.day <= latest);
  const m = totals(recent);

  if (rule.trigger === "missing_cost") {
    const missingOrders = recent.filter((o) => o.cost === null);
    const matched = missingOrders.length > rule.threshold;
    return {
      matched,
      summary: matched
        ? `近 ${windowDays} 天共有 ${missingOrders.length} 笔缺成本订单，超过阈值 ${rule.threshold} 笔。`
        : `近 ${windowDays} 天缺成本订单 ${missingOrders.length} 笔，未超过阈值 ${rule.threshold} 笔。`,
      hits: missingOrders.slice(0, 8).map((o) => ({
        ref: o.id,
        label: `${o.title} (${o.sku})`,
        value: o.day,
      })),
    };
  }

  if (rule.trigger === "refund_spike") {
    const rate = m.count ? (m.refunds * 100) / m.count : 0;
    const matched = rate > rule.threshold;
    const refunded = recent.filter((o) => o.refund > 0);
    return {
      matched,
      summary: matched
        ? `近 ${windowDays} 天退款率 ${rate.toFixed(2)}%，超过阈值 ${rule.threshold}%。`
        : `近 ${windowDays} 天退款率 ${rate.toFixed(2)}%，在阈值 ${rule.threshold}% 以内。`,
      hits: refunded.slice(0, 8).map((o) => ({
        ref: o.id,
        label: `${o.title} (${o.sku})`,
        value: `$${(o.refund / 100).toFixed(2)}`,
      })),
    };
  }

  // margin_drop: check SKUs whose known contribution margin falls below threshold%
  const bySku = new Map<string, Order[]>();
  for (const o of recent) {
    const arr = bySku.get(o.sku) ?? [];
    arr.push(o);
    bySku.set(o.sku, arr);
  }
  const lowMargin: { ref: string; label: string; value: string }[] = [];
  for (const [sku, list] of bySku) {
    const priced = list.filter((o) => o.cost !== null);
    if (!priced.length) continue;
    const t = totals(priced);
    if (t.gmv <= 0) continue;
    const marginPct = (t.contribution * 100) / t.gmv;
    if (marginPct < rule.threshold) {
      lowMargin.push({
        ref: sku,
        label: priced[0].title,
        value: `${marginPct.toFixed(1)}%`,
      });
    }
  }
  const matched = lowMargin.length > 0;
  return {
    matched,
    summary: matched
      ? `发现 ${lowMargin.length} 个 SKU 贡献率低于 ${rule.threshold}%。`
      : `全部有成本 SKU 贡献率均不低于 ${rule.threshold}%。`,
    hits: lowMargin,
  };
}
