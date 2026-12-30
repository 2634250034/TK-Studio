import { createHmac } from "node:crypto";
import { z } from "zod";
import type { Ledger } from "../../packages/domain/operations.ts";
type Plan = NonNullable<Ledger["plan"]>;
const cents = z
  .string()
  .regex(/^-?\d{1,10}(\.\d{1,2}0*)?$/)
  .transform((x) => Math.round(Number(x) * 100));
export function settlement(id: string, data: unknown) {
  const r = z
    .object({
      order_id: z.literal(id),
      currency: z.literal("USD"),
      settlement_amount: cents,
      sku_transactions: z
        .array(
          z.object({
            statement_id: z.string().regex(/^\d+$/),
            settlement_amount: cents,
          }),
        )
        .min(1),
    })
    .parse(data);
  return {
    net: r.settlement_amount,
    detail: r.sku_transactions.reduce((n, x) => n + x.settlement_amount, 0),
    ids: [...new Set(r.sku_transactions.map((x) => x.statement_id))],
    at: Date.now(),
  };
}
async function request(url: string, opts: RequestInit) {
  const r = await fetch(url, {
    ...opts,
    signal: AbortSignal.timeout(20000),
    redirect: "error",
  });
  if (!r.ok) throw Error("PROVIDER");
  return (await r.json()) as any;
}
export function purchaseRequest(
  cfg: { appKey: string; secret: string; token: string },
  p: Pick<Plan, "offerId" | "spec" | "purchaseQty">,
  warehouse: string,
) {
  const address = z
    .object({
      fullName: z.string().min(1),
      mobile: z.string().min(1),
      provinceText: z.string().min(1),
      cityText: z.string().min(1),
      areaText: z.string().min(1),
      address: z.string().min(1),
      postCode: z.string().optional(),
    })
    .parse(JSON.parse(warehouse));
  const path =
    "param2/1/com.alibaba.trade/alibaba.trade.fastCreateOrder/" + cfg.appKey;
  if (!Number.isSafeInteger(Number(p.offerId))) throw Error("CONFIG");
  const params = new URLSearchParams({
    access_token: cfg.token,
    flow: "general",
    addressParam: JSON.stringify(address),
    cargoParamList: JSON.stringify([
      { offerId: Number(p.offerId), specId: p.spec, quantity: p.purchaseQty },
    ]),
  });
  const base =
    path +
    [...params.keys()]
      .sort()
      .map((k) => k + params.get(k))
      .join("");
  params.set(
    "_aop_signature",
    createHmac("sha1", cfg.secret).update(base).digest("hex").toUpperCase(),
  );
  return async () => {
    const r = await request("https://gw.open.1688.com/openapi/" + path, {
      method: "POST",
      body: params,
    });
    if (r.success === false || r.errorCode || r.error_response)
      throw Error("PROVIDER");
    const id =
      r.result?.orderIdStr ??
      r.result?.orderId ??
      r.result?.orderList?.[0]?.orderIdStr ??
      r.result?.orderList?.[0]?.orderId;
    if (typeof id === "number" && !Number.isSafeInteger(id))
      throw Error("PROVIDER");
    return { buy: z.string().regex(/^\d+$/).parse(String(id)) };
  };
}
export async function labelRequest(
  secret: string,
  p: Plan,
  id: string,
  limit: number,
) {
  if (!p.rate || secret.startsWith("shippo_test_")) throw Error("CONFIG");
  const headers = {
    Authorization: "ShippoToken " + secret,
    "Content-Type": "application/json",
  };
  const base = "https://api.goshippo.com/";
  const rate = await request(base + "rates/" + p.rate, { headers });
  if (
    rate.object_id !== p.rate ||
    rate.currency !== "USD" ||
    rate.test ||
    !rate.shipment
  )
    throw Error("RATE");
  const shipment = await request(
    base + "shipments/" + encodeURIComponent(rate.shipment),
    { headers },
  );
  const charge = cents.parse(rate.amount);
  if (
    shipment.metadata !== id ||
    shipment.test ||
    charge <= 0 ||
    charge > limit
  )
    throw Error("RATE");
  return async () => {
    const r = await request(base + "transactions", {
      headers,
      method: "POST",
      body: JSON.stringify({
        rate: p.rate,
        async: false,
        label_file_type: "PDF",
        metadata: id,
      }),
    });
    if (r.status !== "SUCCESS" || r.test) throw Error("PROVIDER");
    return {
      label: z
        .string()
        .regex(/^[\w-]+$/)
        .parse(r.object_id),
      tracking: z.string().min(1).parse(r.tracking_number).toUpperCase(),
      charge,
    };
  };
}
