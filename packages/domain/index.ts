import { z } from "zod";
export const line = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    day: z.iso.date(),
    sku: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    title: z.string().trim().min(1).max(100),
    channel: z.enum(["短视频", "商品卡", "直播"]),
    paid: z.int().positive().max(100000000),
    net: z.int().nonnegative().max(100000000),
    refund: z.int().nonnegative().max(100000000),
    cost: z.int().nonnegative().max(100000000).nullable(),
  })
  .strict();
export type Order = z.infer<typeof line>;
export const profit = (x: Order) =>
  x.cost === null ? null : x.net - x.refund - x.cost;
export function totals(rows: Order[]) {
  let gmv = 0,
    contribution = 0,
    missing = 0,
    refunds = 0;
  for (const x of rows) {
    gmv += x.paid;
    const n = profit(x);
    if (n === null) missing++;
    else contribution += n;
    if (x.refund) refunds++;
  }
  return { gmv, contribution, missing, refunds, count: rows.length };
}
export const day = (end: string, offset: number) =>
  new Date(Date.parse(end) + offset * 86400000).toISOString().slice(0, 10);
export const usd = (c: number) =>
  (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
export const quote = z.object({
  price: z.int().min(1).max(10000000),
  cost: z.int().nonnegative().max(10000000),
  shipping: z.int().nonnegative().max(10000000),
  other: z.int().nonnegative().max(10000000),
});
export function forecast(input: z.infer<typeof quote>) {
  const q = quote.parse(input);
  const normal = q.price - q.cost - q.shipping - q.other;
  const stressed =
    Math.floor((q.price * 9) / 10) -
    q.cost -
    Math.ceil((q.shipping * 12) / 10) -
    q.other;
  return { normal, stressed, pass: normal * 5 >= q.price && stressed > 0 };
}
