import { z } from "zod";
const text = z.string().trim().min(3).max(70);
export const declaration = z.object({
  description: text.regex(/^[A-Za-z][A-Za-z0-9 ,./()-]+$/),
  hs: z.string().regex(/^\d{10}$/),
  origin: z.string().regex(/^[A-Z]{2}$/),
  unitCents: z.int().min(1).max(10000000),
  netGrams: z.int().positive().max(70000),
  pickup: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/),
  close: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  terms: z.enum(["DAP", "DDP"]),
});
export type Declaration = z.infer<typeof declaration>;
const ref = z.object({
  target: z.string().min(1),
  id: z.string().regex(/^[\w-]+$/),
  rev: z.int(),
});
export const dispatchAction = z.discriminatedUnion("op", [
  ref.extend({
    op: z.literal("quote"),
    dimensions: z.object({
      grams: z.int().min(1).max(70000),
      length: z.int().min(1).max(300),
      width: z.int().min(1).max(300),
      height: z.int().min(1).max(300),
    }),
    customs: declaration,
  }),
  ref.extend({
    op: z.literal("book"),
    code: z.string().min(1),
    approval: z.literal(true),
  }),
  ref.extend({ op: z.literal("relay"), auto: z.boolean() }),
  ref.extend({ op: z.enum(["track", "cancel", "simulateDelay"]) }),
  ref.extend({
    op: z.literal("note"),
    note: z.string().trim().min(2).max(300),
  }),
  ref.extend({ op: z.literal("print"), doc: z.enum(["label", "invoice"]) }),
]);
export type DispatchAction = z.infer<typeof dispatchAction>;
export type Rate = {
  code: string;
  name: string;
  cents: number;
  currency: string;
  eta: string;
};
export type Box = {
  grams: number;
  length: number;
  width: number;
  height: number;
  qty: number;
};
export type Journey = {
  files?: string[];
  lines: { product: string; sku: string }[];
  customs: Declaration;
  box: Box;
  rates: Rate[];
  expires: number;
  pack: string;
  grant: string;
  fingerprint: string;
  provider: string;
  phase:
    | "quoted"
    | "queued"
    | "sending"
    | "unknown"
    | "booked"
    | "transit"
    | "exception"
    | "delivered";
  selected?: Rate;
  tracking?: string;
  pickup?: string;
  issue?: string;
  events: { at: string; code: string; description: string }[];
  notes: { time: number; note: string }[];
  documents?: string;
  next?: number;
  subject?: string;
  issuer?: string;
  checked?: number;
};
export const phases = {
  quoted: "待选报价",
  queued: "待自动下单",
  sending: "正在提交",
  unknown: "下单待核实",
  booked: "待揽收",
  transit: "运输中",
  exception: "物流异常",
  delivered: "已签收",
};
export type DispatchBoard = {
  target: string;
  live: boolean;
  enabled: boolean;
  rows: {
    id: string;
    rev: number;
    sku: string;
    box?: Box;
    reason: string;
    journey?: Omit<
      Journey,
      "documents" | "fingerprint" | "grant" | "issuer" | "subject"
    >;
    auto: boolean;
    canRelay: boolean;
    sent: boolean;
    docs: string[];
  }[];
};
