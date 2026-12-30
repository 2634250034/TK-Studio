import { loadTask, type Load, type Layer, type Billing } from "./loads.ts";
import { task, type Freight } from "./freight.ts";
import { z } from "zod";
const number = z.int().min(0).max(1000000);
const count = number.min(1);
const key = z.string().trim().min(1).max(80);
const digits = z.string().regex(/^[1-9]\d{0,24}$/);
const ref = z.object({ target: key, rev: z.int().nonnegative() });
const lane = ref.extend({ lane: z.uuid() });
const lot = lane.extend({ batch: z.uuid() });
const rule = z
  .object({ minimum: number, goal: count, auto: z.boolean() })
  .refine((x) => x.minimum < x.goal);
export const warehouseAction = z.discriminatedUnion("op", [
  ref.extend({ op: z.literal("load"), task: loadTask }),
  ref.extend({
    op: z.literal("bind"),
    sku: key,
    kind: z.enum(["FBT", "ShipBob"]),
    center: digits,
    goods: digits,
    warehouse: digits,
    channel: digits.optional(),
    product: digits.optional(),
    rule,
  }),
  lane.extend({ op: z.literal("rule"), rule }),
  lane.extend({ op: z.literal("authorize"), spec: key, limit: count }),
  lane.extend({ op: z.literal("disable") }),
  lane.extend({ op: z.literal("plan"), qty: count }),
  lane.extend({ op: z.literal("sync") }),
  lane.extend({ op: z.literal("unbind") }),
  lot.extend({ op: z.literal("freight"), task }),
  lot.extend({ op: z.literal("buy"), spec: key }),
  lot.extend({
    op: z.literal("collect"),
    po: key,
    domestic: key,
    actual: count,
    carton: key,
  }),
  lot.extend({
    op: z.literal("depart"),
    mode: z.enum(["空运", "海运", "快递"]),
    carrier: key,
    tracking: key,
    eta: z.iso.date(),
    inbound: digits.optional(),
    create: z.boolean(),
  }),
  lot.extend({
    op: z.literal("receive"),
    good: number,
    bad: number,
    close: z.boolean(),
  }),
  lot.extend({ op: z.enum(["cancel", "check", "trace"]) }),
  lane.extend({ op: z.enum(["ship", "refresh"]), order: key, orderRev: count }),
]);
export type WarehouseAction = z.infer<typeof warehouseAction>;
export type Rule = z.infer<typeof rule>;
export type Batch = {
  receipts?: { at: number; qty: number }[];
  group?: string;
  parent?: string;
  archived?: boolean;
  receivedAt?: number;
  bill?: Billing;
  freight?: Freight;
  id: string;
  qty: number;
  created: number;
  planned: boolean;
  po?: string;
  domestic?: string;
  actual?: number;
  carton?: string;
  mode?: string;
  carrier?: string;
  tracking?: string;
  eta?: string;
  inbound?: string;
  trace?: string;
  good: number;
  bad: number;
  closed?: boolean;
  cancelled?: boolean;
  pending?: string;
  issue?: string;
};
export type Lane = {
  approval?: {
    spec: string;
    remaining: number;
    subject: string;
    issuer: string;
    version: string;
    grant: string;
    expires: number;
  };
  id: string;
  sku: string;
  kind: "FBT" | "ShipBob";
  center: string;
  goods: string;
  warehouse: string;
  channel?: string;
  product?: string;
  rule: Rule;
  available: number;
  checked?: number;
  reserved: number;
  batches: Batch[];
  moq: number;
  offer: string;
  remote: string;
  error?: string;
};
export type Outbound = {
  lane: string;
  order: string;
  qty: number;
  remote?: string;
  tracking?: string;
  carrier?: string;
  status: string;
  at: number;
};
export type Depot = {
  loads?: Load[];
  layers?: Layer[];
  rev: number;
  lanes: Lane[];
  out: Outbound[];
};
export type WarehouseView = Depot & {
  target: string;
  live: boolean;
  buy: boolean;
  write: boolean;
  fbtWrite: boolean;
  gateway: boolean;
  poll: boolean;
  skus: string[];
  orders: {
    id: string;
    rev: number;
    qty: number;
    sku: string;
    status: string;
    warehouse?: string;
    fbt: boolean;
    tracking: string;
    blocked: boolean;
  }[];
};
export function balance(l: Lane) {
  let planned = 0,
    collected = 0,
    transit = 0,
    loss = 0;
  for (const b of l.batches) {
    if (b.cancelled || b.archived) continue;
    if (b.closed) {
      loss += Math.max(0, b.qty - b.good);
      continue;
    }
    if (!b.actual) planned += b.qty;
    else if (!b.tracking) collected += b.actual;
    else transit += Math.max(0, b.actual - b.good - b.bad);
  }
  const projected = l.available + planned + collected + transit;
  return {
    planned,
    collected,
    transit,
    loss,
    projected,
    suggest:
      l.checked && projected <= l.rule.minimum
        ? Math.max(l.moq, l.rule.goal - projected)
        : 0,
  };
}
export function batchState(b: Batch) {
  if (b.archived) return "已拆分";
  if (b.cancelled) return "已撤销";
  if (b.pending) return b.pending;
  if (b.closed) return b.good === b.qty ? "已入库" : "差异入库";
  if (b.tracking) return b.good || b.bad ? "部分实收" : "头程在途";
  return b.actual ? "国内集运仓" : b.po ? "采购待到货" : "待采购";
}
