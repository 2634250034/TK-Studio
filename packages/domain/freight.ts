import { z } from "zod";
const name = z.string().trim().min(1).max(120);
const cents = z.int().min(0).max(100000000);
const size = z.number().positive().max(300);
export const manifest = z.object({
  origin: name,
  destination: name,
  mode: z.enum(["空运", "海运", "快递"]),
  delivery: z.enum(["SMALL_PARCEL", "LTL", "FTL"]),
  eta: z.iso.date(),
  kg: z.number().positive().max(1000),
  length: size,
  width: size,
  height: size,
  item: name,
  material: name,
  use: name,
  hs: z.string().regex(/^\d{10}$/),
  country: z.string().regex(/^[A-Z]{2}$/),
  usd: cents.min(1),
  importer: name,
  rate: cents.min(1),
  minimum: cents,
  extra: cents,
  divisor: z.int().min(1000).max(10000),
});
export const expenses = z.object({
  transport: cents,
  clearance: cents,
  tax: cents,
  delivery: cents,
  other: cents,
  invoice: name,
});
export const task = z.discriminatedUnion("action", [
  z.object({ action: z.literal("estimate"), form: manifest }),
  z.object({
    action: z.enum([
      "plan",
      "placement",
      "confirm",
      "shipFBT",
      "labels",
      "quote",
      "book",
      "declare",
      "status",
    ]),
  }),
  z.object({ action: z.literal("reschedule"), eta: z.iso.date() }),
  z.object({
    action: z.literal("slot"),
    time: z.iso.datetime({ offset: true }),
  }),
  z.object({
    action: z.literal("receipt"),
    type: z.enum(["booking", "export", "release", "appointment"]),
    ref: name,
    time: z.iso.datetime({ offset: true }).optional(),
  }),
  z.object({ action: z.literal("bill"), cost: expenses }),
]);
export type Task = z.infer<typeof task>;
export type Manifest = z.infer<typeof manifest>;
export type Expenses = z.infer<typeof expenses>;
export type Freight = {
  form: Manifest;
  quote?: { id: string; cny: number; expires: number };
  gatewayBooking?: boolean;
  lastCheck?: number;
  booking?: string;
  export?: string;
  release?: string;
  appointment?: string;
  time?: string;
  declaration?: string;
  request?: string;
  plan?: string;
  window?: { start_timestamp: string; end_timestamp: string };
  option?: string;
  fee?: string;
  expiry?: number;
  inbound?: string;
  shipped?: boolean;
  printing?: boolean;
  cost?: Expenses;
};
export function estimate(f: Manifest) {
  const volume = (f.length * f.width * f.height) / f.divisor;
  const weight = Math.ceil(Math.max(f.kg, volume) * 2) / 2;
  return {
    weight,
    total: Math.max(f.minimum, Math.round(f.rate * weight)) + f.extra,
  };
}
export function allocate(cost: Expenses, good: number) {
  const total =
    cost.transport + cost.clearance + cost.tax + cost.delivery + cost.other;
  return {
    total,
    unit: good ? Math.floor(total / good) : null,
    remainder: good ? total % good : total,
  };
}
