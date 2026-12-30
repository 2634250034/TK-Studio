import { z } from "zod";
import { forecast } from "./index.ts";
import type { Candidate } from "./workbench.ts";

const text = z.string().trim().min(1).max(150);
const count = z.int().min(1).max(99999);
export const offerSchema = z.object({
  offerId: z.string().regex(/^\d{5,30}$/),
  supplier: text,
  title: text,
  variant: text,
  cny: z.number().positive().max(100000),
  fx: z.number().min(1).max(100),
  moq: count,
  stock: z.int().min(0).max(99999),
  weight: count,
  lead: z.int().min(0).max(90),
  facts: z.string().trim().min(3).max(700),
});
export type OfferInput = z.infer<typeof offerSchema>;
export type Offer = OfferInput & {
  id: string;
  updated: number;
  demo?: boolean;
};
export const costOf = (o: OfferInput) => Math.ceil((o.cny * 100) / o.fx);
export const supplierUrl = (o: Offer) =>
  "https://detail.1688.com/offer/" + o.offerId + ".html";
function tokens(text: string) {
  const t = new Set<string>();
  for (const word of text.toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]+/g) ??
    []) {
    if (/^[a-z0-9]/.test(word)) t.add(word);
    else for (let i = 1; i < word.length; i++) t.add(word.slice(i - 1, i + 1));
  }
  return [...t];
}
export function similarity(item: Candidate, o: Offer) {
  const a = tokens(item.title),
    b = tokens(o.title + " " + o.variant);
  const overlap = a.filter((k) => b.includes(k)).length;
  return Math.round((100 * overlap) / Math.max(1, a.length));
}
const amount = z.int().nonnegative().max(1e7);
export const copySchema = z.object({
  title: z.string().trim().min(5).max(180),
  description: z.string().trim().min(10).max(3000),
});
const skuCode = z.string().regex(/^[\w-]{2,50}$/);
const option = z.string().trim().min(1).max(50);
export const matrix = z
  .object({
    attribute: z.string().regex(/^\d{1,30}$/),
    primary: option,
    second: z
      .object({ attribute: z.string().regex(/^\d{1,30}$/), primary: option })
      .optional(),
    extra: z
      .array(
        z.object({
          sku: skuCode,
          value: option,
          secondary: option.optional(),
          price: amount.min(1),
          quantity: count,
        }),
      )
      .min(1)
      .max(49),
  })
  .refine(
    (m) =>
      m.attribute !== m.second?.attribute &&
      m.extra.every((x) => !!x.secondary === !!m.second),
  );
const fields = copySchema.extend({
  variants: matrix.nullable().optional(),
  price: amount.min(1),
  shipping: amount.nullable(),
  other: amount.nullable(),
  quantity: count,
  sku: skuCode,
  category: z.string().trim().max(40),
  warehouse: z.string().trim().max(40),
  image: z.string().trim().max(300),
  brand: z.string().trim().max(40),
  dimensions: z.tuple([count, count, count]).nullable(),
});
const refs = z
  .array(z.object({ id: z.uuid(), rev: count }))
  .min(1)
  .max(30);
export const command = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("offers"),
    offers: z.array(offerSchema).min(1).max(300),
  }),
  z.object({ op: z.literal("csv"), csv: z.string().max(450000) }),
  z.object({
    op: z.literal("generate"),
    candidate: text,
    offer: z.string().min(1).max(500),
    ai: z.boolean(),
  }),
  z.object({ op: z.literal("edit"), refs, patch: fields.partial().strict() }),
  z.object({ op: z.literal("approve"), refs }),
  z.object({ op: z.literal("renew"), refs }),
  z.object({
    op: z.literal("schedule"),
    refs,
    at: z.int().positive(),
    target: text,
  }),
  z.object({ op: z.literal("cancel"), refs }),
  z.object({ op: z.literal("remove"), refs }),
  z.object({ op: z.literal("check"), refs }),
  z.object({ op: z.literal("pause"), paused: z.boolean() }),
]);
export type Command = z.infer<typeof command>;
export const stages = {
  draft: "待编辑",
  approved: "已审核",
  queued: "已排期",
  sending: "提交中",
  review: "平台审核中",
  listed: "已上架",
  blocked: "已拦截",
  unknown: "待核对",
  rejected: "已驳回",
};
export type Draft = z.infer<typeof fields> & {
  id: string;
  candidate: string;
  offer: Offer;
  rev: number;
  origin: "template" | "ai";
  status: keyof typeof stages;
  approvedBy?: string;
  issuer?: string;
  target?: string;
  grant?: string;
  at?: number;
  job?: string;
  remote?: string;
  next?: number;
  reason?: string;
  history: { time: number; event: string; actor: string }[];
};
export type Catalog = { offers: Offer[]; drafts: Draft[]; paused: boolean };
export type CatalogView = Catalog & {
  live: boolean;
  owner: boolean;
  target: string;
  allowLive: boolean;
  ai: boolean;
};
export function economics(d: Draft) {
  if (d.shipping === null || d.other === null) return null;
  return forecast({
    price: d.price,
    cost: costOf(d.offer),
    shipping: d.shipping,
    other: d.other,
  });
}
export function units(d: Draft) {
  return [
    {
      sku: d.sku,
      secondary: d.variants?.second?.primary,
      value: d.variants?.primary ?? d.offer.variant,
      quantity: d.quantity,
      price: d.price,
    },
    ...(d.variants?.extra ?? []),
  ];
}
export function optionKey(x: { value: string; secondary?: string }) {
  return JSON.stringify([x.value, x.secondary]).toLowerCase();
}
export function issue(d: Draft, now: number, live: boolean) {
  if (!d.offer.demo && now - d.offer.updated > 7 * 86400000)
    return "报价超过 7 天，请重新核价";
  const all = units(d);
  if (new Set(all.map(optionKey)).size !== all.length) return "规格值重复";
  if (
    all.reduce((sum, x) => sum + x.quantity, 0) > d.offer.stock ||
    all.some((x) => x.quantity < d.offer.moq)
  )
    return "数量不符合库存或起订量";
  if (all.some((x) => !economics({ ...d, price: x.price })?.pass))
    return "请补齐成本并满足 20% 贡献率及压力测试";
  if (
    !/[A-Za-z]/.test(d.title) ||
    /[\u3400-\u9fff]/.test(d.title + d.description) ||
    /https?:|www\.|[<>]/i.test(d.title + d.description)
  )
    return "请核对英文文案并移除链接和标签";
  if (
    live &&
    (d.offer.demo ||
      !/^\d+$/.test(d.category) ||
      !/^\d+$/.test(d.warehouse) ||
      !/^\d+$/.test(d.brand) ||
      !d.dimensions ||
      !/^tos-[\w-]+\/[\w./~-]+$/.test(d.image))
  )
    return "请补齐平台类目、品牌、仓库、包装尺寸和授权图片 URI";
  return "";
}
export function samples(rows: Candidate[]): Offer[] {
  const names = [
    "Cable Organizer Clips",
    "Foldable Storage Basket",
    "Travel Toiletry Bag",
    "Aluminum Stand",
    "Canvas Pencil Case",
    "Divided Storage Box",
    "Desktop File Holder",
    "Fabric Storage Bag",
    "Travel Shoe Bag",
    "Drawer Divider",
  ];
  return rows
    .filter((r) => r.source === "demo")
    .flatMap((r, i) =>
      [0, 1].map((j) => ({
        id: "example-" + i + "-" + j,
        offerId: String(100000 + i * 2 + j),
        demo: true,
        updated: Date.now(),
        supplier: j ? "示例工厂 B" : "示例工厂 A",
        title: r.title,
        variant: ["标准款", "两件套", "加大款"][Math.floor(i / 10)],
        facts:
          names[i % 10] +
          [" · Standard", " · Set of 2", " · Large"][Math.floor(i / 10)],
        cny: Math.round(((r.cost ?? 530) * 0.055 + j * 2) * 100) / 100,
        fx: 7.2,
        stock: j ? 130 : 80,
        moq: j ? 1 : 5,
        weight: r.weight ?? 200,
        lead: j ? 1 : 3,
      })),
    );
}
export const pt = (ms: number) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(ms)
    .replace(" ", "T");
export function toUTC(local: string) {
  const base = Date.parse(local + "Z");
  if (!Number.isFinite(base)) return null;
  const times = [7, 8]
    .map((h) => base + h * 3600000)
    .filter((t) => pt(t) === local);
  return times.length === 1 ? times[0] : null;
}
