import { z } from "zod";
import { forecast } from "./index.ts";
export const roles = {
  owner: "店主",
  operator: "运营",
  finance: "财务",
  viewer: "只读",
};
export const labels = {
  fastmoss: "FastMoss",
  bailian: "阿里云百炼",
  tiktok: "TikTok Shop",
  fourpx: "4PX 头程合同网关",
  shipbob: "ShipBob 美国仓",
  shippo: "Shippo 物流追踪",
  sourcing: "1688 跨境寻源",
};
export const services = z.enum([
  "fastmoss",
  "bailian",
  "tiktok",
  "fourpx",
  "shipbob",
  "shippo",
  "sourcing",
]);
export type Service = z.infer<typeof services>;
export type Role = keyof typeof roles;
export type Candidate = {
  id: string;
  title: string;
  category: string;
  price: number;
  units: number;
  previous: number | null;
  weight: number | null;
  cost: number | null;
  shipping: number | null;
  other: number | null;
  source: "demo" | "fastmoss" | "manual";
  saved: boolean;
  analysis?: string;
  captured: string;
};
export type Credential = {
  version: string;
  tail: string;
  updated: string;
  enabled: boolean;
  limit: number;
  used: number;
  date: string;
};
export type Binding = {
  id: string;
  name: string;
  expires: number;
  checked: string;
  demo: boolean;
};
export type Summary = {
  role: Role;
  live: boolean;
  ready: boolean;
  keys: Partial<Record<Service, Credential>>;
  binding?: Binding;
  members: { subject: string; access: Role; self: boolean }[];
  audit: { actor: string; action: string; at: string }[];
};
export const demoRows = (shop: string): Candidate[] => {
  const names = [
    "桌面理线夹",
    "折叠收纳篮",
    "旅行洗漱包",
    "铝合金支架",
    "帆布笔袋",
    "分隔整理盒",
    "桌面文件架",
    "棉麻收纳袋",
    "旅行鞋袋",
    "抽屉分隔板",
  ];
  return Array.from({ length: 30 }, (_, i) => {
    const k = (i * 13 + (shop === "west" ? 17 : 0)) % 31;
    return {
      id: "sample-" + i,
      title:
        names[i % 10] +
        [" · 标准款", " · 两件套", " · 加大款"][Math.floor(i / 10)],
      category: ["桌面整理", "居家收纳", "旅行配件"][(i % 10) % 3],
      price: 1490 + k * 65,
      units: 250 + k * 43,
      previous: 140 + k * 29 + (i % 5) * 85,
      weight: 70 + k * 17,
      cost: i === 9 ? null : 320 + k * 19,
      shipping: 340 + (i % 4) * 105,
      other: 350 + k * 12,
      source: "demo",
      saved: false,
      captured: "2026-12-28",
    };
  });
};
export function rank(x: Candidate) {
  const growth = x.previous ? (x.units - x.previous) / x.previous : null;
  const fees =
    x.cost !== null && x.shipping !== null && x.other !== null
      ? forecast({
          price: x.price,
          cost: x.cost,
          shipping: x.shipping,
          other: x.other,
        })
      : null;
  const margin = fees ? fees.normal / x.price : null;
  const score =
    margin === null || growth === null || x.weight === null
      ? null
      : Math.round(
          45 * Math.min(1, Math.max(0, margin / 0.4)) +
            30 * Math.min(1, Math.max(0, growth / 0.6)) +
            15 * Math.min(1, x.units / 1000) +
            10 * Math.max(0, 1 - x.weight / 1000),
        );
  const status = !fees
    ? "待补报价"
    : !fees.pass
      ? "利润风险"
      : score === null
        ? "待补数据"
        : score >= 75
          ? "优先打样"
          : "继续观察";
  return { growth, fees, margin, score, status };
}
export const action = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("manual"),
    title: z.string().trim().min(1).max(120),
    category: z.string().trim().min(1).max(48),
    price: z.int().positive().max(10000000),
    units: z.int().nonnegative().max(1000000000),
  }),
  z.object({
    op: z.literal("member"),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(/^[^\x00-\x1f]+$/),
    role: z.enum(["viewer", "operator", "finance", "remove"]),
  }),
  z.object({
    op: z.literal("saveKey"),
    service: services,
    secret: z.string().max(2048),
    limit: z.int().min(1).max(500),
    version: z.string(),
    token: z.string().max(4096).optional(),
    appKey: z.string().max(150).optional(),
    authorizeUrl: z.string().max(500).optional(),
  }),
  z.object({
    op: z.literal("key"),
    service: services,
    version: z.string(),
    change: z.enum(["enable", "disable", "delete"]),
  }),
  z.object({
    op: z.literal("connect"),
    shopId: z.string().regex(/^\d{1,32}$/),
  }),
  z.object({ op: z.literal("disconnect") }),
  z.object({ op: z.literal("refresh") }),
  z.object({
    op: z.literal("search"),
    keyword: z.string().trim().min(1).max(80),
  }),
  z.object({ op: z.literal("save"), id: z.string(), saved: z.boolean() }),
  z.object({
    op: z.literal("quote"),
    id: z.string(),
    cost: z.int().min(1).max(1e7),
    shipping: z.int().nonnegative().max(1e7),
    other: z.int().nonnegative().max(1e7),
    weight: z.int().positive().max(1e6),
    previous: z.int().nonnegative().max(1e9),
  }),
  z.object({ op: z.literal("analyze"), id: z.string() }),
]);
export type Action = z.infer<typeof action>;
