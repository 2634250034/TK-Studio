import { z } from "zod";
import type { Sale } from "./fulfillment.ts";
import { costOf, units, type Draft } from "./listing.ts";
const money = z.int().min(0).max(100000000);
const positive = z.int().positive().max(1000000);
export const tariff = z.object({
  grams: positive,
  length: positive,
  width: positive,
  height: positive,
  divisor: positive,
  step: positive,
  first: money,
  extra: money,
  surcharge: money,
});
export type Tariff = z.infer<typeof tariff>;
export function quote(t: Tariff) {
  const volume = Math.ceil((t.length * t.width * t.height * 1000) / t.divisor);
  const steps = Math.ceil(Math.max(t.grams, volume) / t.step);
  return {
    volume,
    billed: steps * t.step,
    cost: t.first + (steps - 1) * t.extra + t.surcharge,
  };
}
const ref = z.object({
  id: z.string().regex(/^[\w-]{1,80}$/),
  rev: z.int(),
  target: z.string().min(1),
});
const costs = z.object({ purchase: money, shipment: money, other: money });
export const operation = z.discriminatedUnion("op", [
  ref.extend({
    op: z.literal("plan"),
    spec: z
      .string()
      .trim()
      .regex(/^[\w-]{1,100}$/),
    tariff,
    rate: z
      .string()
      .trim()
      .regex(/^[\w-]{0,100}$/),
    autoBuy: z.boolean(),
  }),
  ref.extend({ op: z.literal("costs"), costs }),
  ref.extend({
    op: z.literal("extras"),
    extras: z.object({ last: money, other: money }),
  }),
  ref.extend({
    op: z.literal("receive"),
    rate: z
      .string()
      .regex(/^[\w-]{1,100}$/)
      .optional(),
    autoLabel: z.boolean(),
  }),
  ref.extend({ op: z.enum(["buy", "label", "settle", "cancelJob"]) }),
]);
export type Operation = z.infer<typeof operation>;
export type Ledger = {
  realized?: number | null;
  checkedSettlement?: number;
  settlementError?: boolean;
  fifo?: import("./loads.ts").Trace;
  extras?: { last: number; other: number };
  failure?: string;
  plan?: {
    sku: string;
    product: string;
    qty: number;
    purchaseQty: number;
    offerId: string;
    spec: string;
    rate: string;
    tariff: Tariff;
    budget: number;
    grant: string;
    pack: string;
  };
  job?: { kind: "buy" | "label"; subject: string; issuer: string };
  buy?: string;
  label?: string;
  received?: boolean;
  tracking?: string;
  charge?: number;
  costs?: z.infer<typeof costs>;
  settlement?: { net: number; detail: number; ids: string[]; at: number };
};
export function source(row: Sale, drafts: Draft[], target: string) {
  const first = row.lines[0];
  if (
    !first ||
    row.lines.some((l) => l.sku !== first.sku || l.product !== first.product)
  )
    return;
  const d = drafts.find(
    (d) =>
      d.target === target &&
      d.status === "listed" &&
      d.remote === first.product &&
      units(d).some((u) => u.sku === first.sku),
  );
  if (!d) return;
  const qty = row.lines.length,
    purchaseQty = Math.max(qty, d.offer.moq);
  return {
    sku: first.sku,
    product: first.product,
    qty,
    purchaseQty,
    offerId: d.offer.offerId,
    budget: costOf(d.offer) * purchaseQty,
    grams: d.offer.weight * qty,
    dim: d.dimensions,
    moq: d.offer.moq,
    pack: row.pack,
  };
}
export function summarize(row: Sale, l: Ledger) {
  const s = l.settlement,
    c = l.fifo
      ? l.fifo.purchase != null &&
        l.fifo.freight != null &&
        l.extras &&
        !l.fifo.issue
        ? {
            purchase: l.fifo.purchase,
            shipment: l.fifo.freight + l.extras.last,
            other: l.extras.other,
          }
        : undefined
      : l.costs;
  const difference = s ? s.net - s.detail : null;
  const profit =
    s && c && difference === 0 && row.status !== "CANCELLED"
      ? s.net - c.purchase - c.shipment - c.other
      : null;
  const alerts: string[] = l.failure ? [l.failure] : [];
  if (l.buy === "pending" || l.label === "pending")
    alerts.push("请求已提交，待核对");
  if (l.buy === "unknown" || l.label === "unknown") alerts.push("外部结果未知");
  if (row.status === "CANCELLED" && l.buy) alerts.push("取消后需核对采购");
  if (l.tracking && l.tracking !== (row.parcel?.tracking || row.tracking))
    alerts.push("运单待登记或不符");
  if (row.parcel?.error) alerts.push("回传异常");
  if (!s && ["COMPLETED", "DELIVERED"].includes(row.status))
    alerts.push("待查结算");
  if (difference) alerts.push("结算明细不符");
  if (l.settlementError) alerts.push("结算刷新失败，保留上次结果");
  if (l.fifo?.issue) alerts.push(l.fifo.issue);
  if (l.fifo && !l.extras) alerts.push("待确认平台外尾程和其他费用");
  if (s && !c && !l.fifo) alerts.push("缺实际成本");
  if (profit !== null && profit < 0) alerts.push("订单亏损");
  if (
    c &&
    l.plan &&
    c.purchase > Math.ceil((l.plan.budget * l.plan.qty) / l.plan.purchaseQty)
  )
    alerts.push("采购超预算");
  if (c && l.plan && c.shipment > quote(l.plan.tariff).cost)
    alerts.push("运费超预算");
  if (c && l.charge != null && c.shipment !== l.charge)
    alerts.push("运费与面单金额不同");
  return { profit, difference, alerts };
}
export type OperationsView = {
  owner: boolean;
  live: boolean;
  buy: boolean;
  label: boolean;
  target: string;
  poll: boolean;
  rows: {
    id: string;
    rev: number;
    status: string;
    total: string;
    block: string;
    source?: ReturnType<typeof source>;
    ledger: Ledger;
    summary: ReturnType<typeof summarize>;
  }[];
};
