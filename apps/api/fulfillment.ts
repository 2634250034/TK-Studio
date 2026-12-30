import { z } from "zod";
import type {
  Sale,
  Orders,
  Parcel,
} from "../../packages/domain/fulfillment.ts";
import type { Draft } from "../../packages/domain/listing.ts";
const digits = z.string().regex(/^\d+$/);
const str = (x: unknown) => (typeof x === "string" ? x : "");
export function readOrder(raw: any): Sale {
  const packs = z.array(z.object({ id: digits })).parse(raw.packages ?? []);
  const lines = z
    .array(z.record(z.string(), z.unknown()))
    .parse(raw.line_items ?? []);
  const pack = packs.length === 1 ? packs[0].id : "";
  return {
    id: digits.parse(raw.id),
    warehouse: str(raw.warehouse_id),
    shippedAt: z.int().positive().safeParse(raw.rts_time).data,
    partialCancel: lines.some((l) => !!l.cancel_reason),
    fbt: raw.fulfillment_type === "FULFILLMENT_BY_TIKTOK",
    updated: z.int().positive().parse(raw.update_time),
    rev: 1,
    status: z.string().min(1).parse(raw.status),
    shipping: str(raw.shipping_type),
    hold:
      !!raw.is_on_hold ||
      !!raw.cancellation_initiator ||
      !!raw.is_buyer_request_cancel ||
      raw.fulfillment_type !== "FULFILLMENT_BY_SELLER" ||
      lines.some(
        (l) =>
          !!l.cancel_reason ||
          (!!l.is_gift && l.package_id !== pack) ||
          (!!l.package_id && l.package_id !== pack),
      ),
    option: digits.safeParse(raw.delivery_option_id).data ?? "",
    pack,
    lines: lines.map((l) => ({
      ...(l.cancel_reason ? { cancelled: true } : {}),
      product: str(l.product_id),
      sku: str(l.seller_sku),
    })),
    tracking:
      str(raw.tracking_number) ||
      str(lines.find((l) => l.tracking_number)?.tracking_number),
    total: [str(raw.payment?.currency), str(raw.payment?.total_amount)]
      .join(" ")
      .trim(),
  };
}
export function demoOrders(drafts: Draft[], now: number): Sale[] {
  return drafts
    .filter((d) => d.remote && d.status === "listed")
    .map((d) => ({
      id: "O-" + d.remote,
      status: "AWAITING_SHIPMENT",
      updated: Math.floor(now / 1000),
      rev: 1,
      shipping: "SELLER",
      hold: false,
      option: "1",
      pack: "P-" + d.remote,
      lines: [{ sku: d.sku, product: d.remote! }],
      total: "USD " + (d.price / 100).toFixed(2),
      tracking: "",
    }));
}
export function samePackage(a: Sale, b: Sale) {
  return (
    a.id === b.id &&
    a.pack === b.pack &&
    a.option === b.option &&
    a.lines.length === b.lines.length &&
    a.lines.every(
      (line, i) =>
        line.product === b.lines[i].product &&
        line.sku === b.lines[i].sku &&
        line.cancelled === b.lines[i].cancelled,
    )
  );
}
export function merge(o: Orders, incoming: Sale[]) {
  const map = new Map(o.rows.map((x) => [x.id, x]));
  for (const x of incoming) {
    const old = map.get(x.id);
    if (old) {
      if (old.updated > x.updated || x.id.startsWith("O-DEMO-")) continue;
      if (
        samePackage(old, x) &&
        old.status === x.status &&
        old.warehouse === x.warehouse &&
        old.shippedAt === x.shippedAt &&
        old.partialCancel === x.partialCancel &&
        old.fbt === x.fbt &&
        old.tracking === x.tracking &&
        old.hold === x.hold &&
        old.shipping === x.shipping &&
        old.updated === x.updated &&
        old.total === x.total
      )
        continue;
      x.rev = old.rev + 1;
      if (old.parcel) {
        x.parcel = old.parcel;
        if (
          !samePackage(old, x) ||
          x.status !== "AWAITING_SHIPMENT" ||
          x.hold ||
          x.shipping !== "SELLER" ||
          x.tracking
        ) {
          x.parcel.auto = false;
          if (x.tracking === x.parcel.tracking) x.parcel.result = "sent";
          else if (!samePackage(old, x)) x.parcel.result = "unknown";
        }
      }
    }
    map.set(x.id, x);
  }
  o.rows = [...map.values()].sort((a, b) => b.updated - a.updated);
}
export async function track(
  secret: string,
  p: Pick<Parcel, "tracking" | "carrier">,
) {
  const r = await fetch(
    "https://api.goshippo.com/tracks/" + p.carrier + "/" + p.tracking,
    {
      headers: { Authorization: "ShippoToken " + secret },
      signal: AbortSignal.timeout(12000),
      redirect: "error",
    },
  );
  if (!r.ok) throw Error("PROVIDER");
  const data = (await r.json()) as any;
  if (data.tracking_number !== p.tracking || data.carrier !== p.carrier)
    throw Error("PROVIDER");
  return z.string().parse(data.tracking_status?.status ?? "UNKNOWN");
}
export async function editPhoto(key: string, image: string) {
  const r = await fetch(
    "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "qwen-image-edit-plus",
        input: {
          messages: [
            {
              role: "user",
              content: [
                { image },
                {
                  text: "仅将商品背景调整为干净白色，均衡照明。严格保留商品轮廓、原色、材质、标识、文字与数量，不生成额外物体或文字。",
                },
              ],
            },
          ],
        },
        parameters: { n: 1, prompt_extend: false, watermark: false },
      }),
      signal: AbortSignal.timeout(120000),
      redirect: "error",
    },
  );
  if (!r.ok) throw Error("PROVIDER");
  const url = new URL(
    ((await r.json()) as any).output.choices[0].message.content[0].image,
  );
  if (url.protocol !== "https:" || !url.hostname.endsWith(".aliyuncs.com"))
    throw Error("PROVIDER");
  const result = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const mime = result.headers.get("content-type");
  if (
    !result.ok ||
    !["image/png", "image/jpeg", "image/webp"].includes(mime ?? "") ||
    Number(result.headers.get("content-length")) > 12000000
  )
    throw Error("PROVIDER");
  const data = Buffer.from(await result.arrayBuffer());
  if (data.length > 12000000) throw Error("PROVIDER");
  return { image: "data:" + mime + ";base64," + data.toString("base64") };
}
