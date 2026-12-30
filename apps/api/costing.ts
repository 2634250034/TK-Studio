import { summarize } from "../../packages/domain/operations.ts";
import { isDeepStrictEqual } from "node:util";
import type { Orders } from "../../packages/domain/fulfillment.ts";
import type { Depot } from "../../packages/domain/warehouse.ts";
import type { Layer, Trace, Billing } from "../../packages/domain/loads.ts";

// Split integer minor units over a contiguous FIFO range. Earlier units receive the remainder.
export function portion(
  total: number,
  count: number,
  start: number,
  n: number,
) {
  if (count <= 0 || start + n > count || start < 0 || n < 0)
    throw Error("STOCK");
  return (
    Math.floor(total / count) * n +
    Math.max(0, Math.min(n, (total % count) - start))
  );
}
function distribute(
  rows: Layer[],
  amount: number,
  field: "purchase" | "freight",
) {
  const count = rows.reduce((n, x) => n + x.qty, 0);
  let start = 0;
  for (const x of rows) {
    x[field] = portion(amount, count, start, x.qty);
    start += x.qty;
  }
}
export function buildLayers(dep: Depot) {
  const layers: Layer[] = [];
  for (const l of dep.lanes)
    for (const b of l.batches) {
      if (b.archived || !b.good || !b.inbound || !b.po) continue;
      const entries = b.receipts?.length
        ? b.receipts
        : b.receivedAt
          ? [{ at: b.receivedAt, qty: b.good }]
          : [];
      for (const [index, entry] of entries.entries())
        layers.push({
          id: index ? b.id + "-" + (index + 1) : b.id,
          group: b.group ?? b.id,
          source: b.parent ?? b.id,
          po: b.po,
          carton: b.carton!,
          inbound: b.inbound,
          at: entry.at,
          qty: entry.qty,
          left: entry.qty,
          sku: l.sku,
          product: l.remote,
          center: l.center,
          warehouse: l.warehouse,
          kind: l.kind,
        });
    }
  layers.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const price = (group: string, bill: Billing) => {
    const set = layers.filter((x) => x.group === group);
    const usd = (cny: number) => Math.round((cny * 10000) / bill.fx);
    for (const row of set) {
      row.invoice = bill.invoice;
      row.fx = bill.fx;
    }
    for (const p of bill.purchases)
      distribute(
        set.filter((x) => x.source === p.source),
        usd(p.cny),
        "purchase",
      );
    distribute(set, usd(bill.freight), "freight");
  };
  for (const g of dep.loads ?? []) if (g.bill) price(g.id, g.bill);
  for (const l of dep.lanes)
    for (const b of l.batches) if (b.bill) price(b.id, b.bill);
  return layers;
}
export function recost(o: Orders) {
  const d = o.depot;
  if (!d) return;
  const layers = (d.layers = buildLayers(d));
  const out = new Map(d.out.filter((x) => x.tracking).map((x) => [x.order, x]));
  const stamp = (r: Orders["rows"][number]) =>
    r.shippedAt ??
    (out.has(r.id) ? Math.floor(out.get(r.id)!.at / 1000) : r.updated);
  const rows = [...o.rows].sort(
    (a, b) => stamp(a) - stamp(b) || a.id.localeCompare(b.id),
  );
  for (const row of rows) {
    const outbound = out.get(row.id);
    const lane = outbound && d.lanes.find((x) => x.id === outbound.lane);
    const prev = o.ledgers?.[row.id];
    const eligible =
      (row.fbt || lane) &&
      ["IN_TRANSIT", "DELIVERED", "COMPLETED"].includes(row.status);
    if (!eligible && !prev?.fifo) continue;
    const ledger = ((o.ledgers ??= {})[row.id] ??= {});
    const trace: Trace = { parts: [] };
    const old = ledger.fifo;
    if (eligible) {
      const time = stamp(row) * 1000 + 999;
      let purchase = 0,
        freight = 0;
      if (!row.shippedAt && !outbound)
        trace.issue = "缺少发货时间，暂按订单更新时间预排";
      if (!row.lines.length || row.partialCancel)
        trace.issue = "订单商品或取消明细待核对";
      for (const line of row.lines) {
        if (line.cancelled) continue;
        const layer = layers.find(
          (x) =>
            x.left > 0 &&
            x.at <= time &&
            x.product === line.product &&
            x.sku === line.sku &&
            (lane
              ? x.kind === lane.kind &&
                x.center === lane.center &&
                x.warehouse === lane.warehouse
              : x.kind === "FBT" && x.warehouse === row.warehouse),
        );
        if (!layer) {
          trace.issue = "缺少发货日前合格批次或仓库映射";
          continue;
        }
        const start = layer.qty - layer.left;
        layer.left--;
        const uses = (layer.uses ??= []);
        if (uses.at(-1)?.order === row.id) uses.at(-1)!.qty++;
        else uses.push({ order: row.id, qty: 1 });
        const last = trace.parts.at(-1);
        const part =
          last?.lot === layer.id
            ? last
            : {
                lot: layer.id,
                sku: layer.sku,
                qty: 0,
                po: layer.po,
                carton: layer.carton,
                inbound: layer.inbound,
                center: layer.center,
                ...(layer.invoice ? { invoice: layer.invoice } : {}),
                purchase: 0,
                freight: 0,
              };
        if (last !== part) trace.parts.push(part);
        part.qty++;
        if (layer.purchase === undefined || layer.freight === undefined) {
          delete part.purchase;
          delete part.freight;
          trace.issue ??= "批次成本待入账";
        } else {
          const p = portion(layer.purchase, layer.qty, start, 1),
            f = portion(layer.freight, layer.qty, start, 1);
          purchase += p;
          freight += f;
          part.purchase! += p;
          part.freight! += f;
        }
      }
      if (!trace.issue) {
        trace.purchase = purchase;
        trace.freight = freight;
      }
      ledger.fifo = trace;
    } else delete ledger.fifo;
    if (ledger.fifo) ledger.realized = summarize(row, ledger).profit;
    else delete ledger.realized;
    if (!isDeepStrictEqual(ledger.fifo, old)) row.rev++;
  }
}
