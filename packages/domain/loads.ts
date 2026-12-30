import { z } from "zod";
const positive = z.int().min(1).max(1000000);
const name = z.string().trim().min(1).max(80);
const dim = z.number().positive().max(300);
export const box = z.object({
  kg: z.number().positive().max(1000),
  length: dim,
  width: dim,
  height: dim,
  items: z
    .array(z.object({ source: z.uuid(), qty: positive }))
    .min(1)
    .max(50),
});
const bill = z.object({
  invoice: name,
  freight: z.int().min(0).max(100000000),
  fx: z.int().min(10000).max(1000000),
  purchases: z
    .array(
      z.object({ source: z.uuid(), cny: z.int().positive().max(100000000) }),
    )
    .min(1)
    .max(50),
});
const parcels = z
  .array(
    z.object({
      carton_number: z.string().regex(/^C[0-9]{4}$/),
      provider_name: z.enum(["FEDEX", "UPS", "DHL", "USPS", "OTHER"]),
      tracking_number: z
        .string()
        .trim()
        .max(80)
        .regex(/^[a-zA-Z0-9 -]+$/)
        .refine((t) => {
          const n = t.replace(/[ -]/g, "").length;
          return n >= 8 && n <= 40;
        }),
    }),
  )
  .min(1)
  .max(50);
export const loadTask = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("pack"),
    eta: z.iso.date(),
    mode: z.enum(["空运", "海运", "快递"]),
    delivery: z.enum(["SMALL_PARCEL", "LTL", "FTL"]),
    boxes: z.array(box).min(1).max(50),
  }),
  z.object({ action: z.literal("eta"), id: z.uuid(), eta: z.iso.date() }),
  z.object({
    action: z.enum(["plan", "split", "confirm", "match", "discard"]),
    id: z.uuid(),
  }),
  z.object({
    action: z.literal("parcels"),
    id: z.uuid(),
    center: name,
    parcels,
  }),
  z.object({ action: z.enum(["ship", "labels"]), id: z.uuid(), center: name }),
  z.object({
    action: z.literal("depart"),
    id: z.uuid(),
    center: name,
    tracking: name,
    carrier: name,
    wro: z
      .string()
      .regex(/^[1-9]\d{0,15}$/)
      .optional(),
  }),
  z.object({ action: z.literal("bill"), id: z.uuid(), bill }),
  z.object({
    action: z.literal("legacy"),
    id: z.uuid(),
    bill,
    received: z.iso.date(),
  }),
]);
export type LoadTask = z.infer<typeof loadTask>;
export type Billing = z.infer<typeof bill>;
export type Child = {
  parcels?: z.infer<typeof parcels>;
  center: string;
  boxes: string[];
  inbound?: string;
  shipped?: boolean;
  tracking?: string;
};
export type Load = {
  id: string;
  kind: "FBT" | "ShipBob";
  eta: string;
  mode: string;
  delivery: string;
  boxes: (z.infer<typeof box> & { no: string })[];
  sources: {
    id: string;
    sku: string;
    goods: string;
    remote: string;
    center: string;
    warehouse: string;
    po: string;
  }[];
  plan?: string;
  window?: { start_timestamp: string; end_timestamp: string };
  option?: string;
  expires?: number;
  ids?: string[];
  children: Child[];
  bill?: Billing;
  pending?: string;
};
export type Layer = {
  uses?: { order: string; qty: number }[];
  id: string;
  sku: string;
  product: string;
  center: string;
  warehouse: string;
  kind: Load["kind"];
  po: string;
  source: string;
  group: string;
  carton: string;
  inbound: string;
  at: number;
  qty: number;
  left: number;
  purchase?: number;
  freight?: number;
  invoice?: string;
  fx?: number;
};
export type Trace = {
  parts: {
    lot: string;
    sku: string;
    qty: number;
    po: string;
    carton: string;
    inbound: string;
    center: string;
    invoice?: string;
    purchase?: number;
    freight?: number;
  }[];
  issue?: string;
  purchase?: number;
  freight?: number;
};
