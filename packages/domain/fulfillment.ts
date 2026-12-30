import { z } from "zod";
import { units, type Draft } from "./listing.ts";

const id = z.string().regex(/^[\w-]{1,80}$/);
export const freight = z.discriminatedUnion("op", [
  z.object({ op: z.literal("sync") }),
  z.object({ op: z.literal("poll"), enabled: z.boolean() }),
  z.object({ op: z.literal("providers"), id }),
  z.object({
    op: z.literal("register"),
    id,
    rev: z.int(),
    provider: z.string().regex(/^\d+$/),
    tracking: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{6,60}$/)
      .transform((x) => x.toUpperCase()),
    carrier: z.string().regex(/^[a-z0-9_]{2,50}$/),
    auto: z.boolean(),
  }),
  z.object({ op: z.enum(["track", "stop", "ship"]), id, rev: z.int() }),
]);
export const photo = z.object({
  op: z.enum(["optimize", "upload"]),
  image: z
    .string()
    .max(4000000)
    .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/),
  target: z.string().min(1),
});
export type Freight = z.infer<typeof freight>;
export type Parcel = {
  provider: string;
  carrier: string;
  tracking: string;
  auto: boolean;
  state: string;
  checked?: number;
  result?: "pending" | "sent" | "unknown" | "failed";
  error?: string;
  submitted?: number;
  grant: string;
  actor: string;
  issuer: string;
};
export type Sale = {
  shippedAt?: number;
  partialCancel?: boolean;
  warehouse?: string;
  fbt?: boolean;
  id: string;
  status: string;
  updated: number;
  shipping: string;
  hold: boolean;
  option: string;
  pack: string;
  lines: { sku: string; product: string; cancelled?: boolean }[];
  total: string;
  rev: number;
  parcel?: Parcel;
  tracking: string;
};
export type Orders = {
  depot?: import("./warehouse.ts").Depot;
  journeys?: Record<string, import("./dispatch.ts").Journey>;
  ledgers?: Record<string, import("./operations.ts").Ledger>;
  target: string;
  rows: Sale[];
  cursor?: number;
  page?: { start: number; end: number; token: string };
  poll?: { subject: string; issuer: string; grant: string };
  next?: number;
  error?: string;
};
export type Board = {
  rows: (Sale & { suggested?: string; block: string })[];
  owner: boolean;
  live: boolean;
  enabled: boolean;
  target: string;
  poll: boolean;
  cursor?: number;
  more: boolean;
  error?: string;
  inventory: { sku: string; value: string; stock: number; used: number }[];
};
export type Carriers = { id: string; name: string }[];
export function inventory(drafts: Draft[], orders: Orders) {
  const stock = new Map<
    string,
    { sku: string; value: string; stock: number; used: number; product: string }
  >();
  for (const d of drafts)
    if (d.status === "listed" && d.target === orders.target && d.remote)
      for (const u of units(d))
        stock.set(u.sku, {
          sku: u.sku,
          value: [u.value, u.secondary].filter(Boolean).join(" / "),
          stock: u.quantity,
          used: 0,
          product: d.remote,
        });
  for (const o of orders.rows)
    if (!["CANCELLED", "UNPAID"].includes(o.status))
      for (const line of o.lines) {
        const u = stock.get(line.sku);
        if (u && u.product === line.product) u.used++;
      }
  return stock;
}
export function block(o: Sale, stock: ReturnType<typeof inventory>) {
  if (o.status !== "AWAITING_SHIPMENT" || o.tracking)
    return "平台状态不允许发货";
  if (o.hold || o.shipping !== "SELLER" || !o.pack || !o.option)
    return "冻结、平台物流或非单包裹，请到卖家后台处理";
  if (
    !o.lines.length ||
    o.lines.some((l) => stock.get(l.sku)?.product !== l.product)
  )
    return "商品或 SKU 未关联本店上架记录";
  if (
    o.lines.some((l) => {
      const u = stock.get(l.sku)!;
      return u.used > u.stock;
    })
  )
    return "订单占用超出上架数量";
  return "";
}
