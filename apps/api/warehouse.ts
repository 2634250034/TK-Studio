import { z } from "zod";
import type { Lane, Batch, Depot } from "../../packages/domain/warehouse.ts";
import { balance } from "../../packages/domain/warehouse.ts";
import { randomUUID } from "node:crypto";
import { receiver } from "./dhl.ts";
const count = z.int().nonnegative();
const positive = z.int().positive();
export function makeLot(l: Lane, qty: number, planned = false) {
  if (qty < l.moq) throw Error("STOCK");
  l.batches.unshift({
    id: randomUUID(),
    created: Date.now(),
    qty,
    planned,
    good: 0,
    bad: 0,
  });
}
export function restock(l: Lane) {
  const n = balance(l).suggest;
  if (l.rule.auto && n && !l.error && !l.batches.some((b) => b.pending))
    makeLot(l, n, true);
}
export function receive(
  l: Lane,
  b: Batch,
  good: number,
  bad: number,
  close: boolean,
  demo: boolean,
  receivedAt = Date.now(),
) {
  if (
    b.closed ||
    !b.tracking ||
    !b.actual ||
    b.pending ||
    good < b.good ||
    bad < b.bad ||
    good + bad > b.actual
  )
    throw Error("STOCK");
  if (demo) l.available += good - b.good;
  if (good > b.good) {
    if (!b.receipts && b.good) b.receipts = [{ at: receivedAt, qty: b.good }];
    (b.receipts ??= []).push({ at: receivedAt, qty: good - b.good });
  }
  Object.assign(b, { good, bad, closed: close || good + bad === b.actual });
  if (b.closed) b.receivedAt = receivedAt;
  if (demo) {
    l.checked = Date.now();
    restock(l);
  }
}
export function stock(l: Lane, data: any) {
  if (l.kind === "FBT") {
    const item = data.inventory.find(
      (x: any) => x.goods?.id === l.goods && x.fbt_warehouse_id === l.center,
    );
    return {
      available: count.parse(item?.on_hand_detail?.available_quantity),
      reserved: count.parse(item?.on_hand_detail?.reserved_quantity),
    };
  }
  const item = data.items
    .find((x: any) => String(x.inventory_id) === l.goods)
    ?.locations.find((x: any) => String(x.location_id) === l.center);
  return {
    available: count.parse(item?.fulfillable_quantity),
    reserved: count.parse(item?.committed_quantity),
  };
}
export function inboundCounts(l: Lane, b: Batch, data: any) {
  if (l.kind === "FBT") {
    const o = data.inbound_orders.find(
      (x: any) =>
        x.order_id === b.inbound && x.warehouse?.fbt_warehouse_id === l.center,
    );
    const lots = o?.inbound_goods_lot_receive_item_details?.filter(
      (x: any) => x.goods_id === l.goods,
    );
    if (!lots?.length) throw Error("STOCK");
    const sum = (k: string) =>
      lots.reduce((n: number, x: any) => n + count.parse(x[k]), 0);
    if (sum("planned_count") !== b.actual) throw Error("STOCK");
    return {
      good: sum("normal_received_count"),
      bad: sum("defective_received_count"),
    };
  }
  if (
    String(data.id) !== b.inbound ||
    String(data.fulfillment_center?.id) !== l.center
  )
    throw Error("STOCK");
  const items = data.boxes
    .flatMap((box: any) => box.inventory)
    .filter((x: any) => String(x.inventory_id) === l.goods);
  if (!items.length || data.status !== "Completed") throw Error("STOCK");
  const sum = (k: string) =>
    items.reduce((n: number, x: any) => n + count.parse(x[k]), 0);
  if (sum("expected_quantity") !== b.actual) throw Error("STOCK");
  const good = sum("stowed_quantity");
  return { good, bad: count.parse(sum("received_quantity") - good) };
}
export async function shipbob(
  secret: string,
  l: Lane,
  path: string,
  body?: object,
) {
  const res = await fetch("https://api.shipbob.com/2026-07/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + secret,
      shipbob_channel_id: l.channel!,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw Error("PROVIDER");
  return (await res.json()) as any;
}
export function wro(l: Lane, b: Batch, tracking: string, eta: string) {
  return {
    fulfillment_center: { id: positive.parse(Number(l.center)) },
    package_type: "Package",
    box_packaging_type: "EverythingInOneBox",
    boxes: [
      {
        tracking_number: tracking,
        box_items: [
          { inventory_id: positive.parse(Number(l.goods)), quantity: b.actual },
        ],
      },
    ],
    expected_arrival_date: eta + "T16:00:00Z",
    purchase_order_number: b.po,
  };
}
export function localOrder(l: Lane, raw: any, target: string) {
  const to = receiver(raw);
  return {
    reference_id: "TK-" + target + "-" + raw.id,
    order_number: raw.id,
    type: "DTC",
    shipping_method: "Standard",
    recipient: {
      name: to.name,
      phone_number: to.phone,
      address: {
        address1: to.address,
        city: to.city,
        state: to.state,
        country: "US",
        zip_code: to.postal,
      },
    },
    products: [
      {
        id: positive.parse(Number(l.product)),
        quantity: raw.line_items.length,
      },
    ],
  };
}
export function remoteId(r: any) {
  return String(positive.parse(r.id));
}
export function empty(): Depot {
  return { rev: 0, lanes: [], out: [] };
}
export function receiptDate(l: Lane, b: Batch, data: any) {
  if (l.kind !== "FBT") return;
  const o = data.inbound_orders.find((x: any) => x.order_id === b.inbound);
  const log = o?.status_logs
    ?.filter((v: any) => v.new_status === "RECEIVED")
    .sort((a: any, b: any) => b.operate_time - a.operate_time)[0];
  if (log && Number.isSafeInteger(log.operate_time) && log.operate_time > 0)
    return log.operate_time * 1000;
}
