import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Depot, Batch } from "../../packages/domain/warehouse.ts";
import type { Load, LoadTask, Child } from "../../packages/domain/loads.ts";
import { allocate } from "../../packages/domain/freight.ts";
const id = z.string().regex(/^[1-9]\d{0,24}$/);
function check(v: unknown, msg = "STOCK"): asserts v {
  if (!v) throw Error(msg);
}
function records(d: Depot) {
  return d.lanes.flatMap((l) => l.batches.map((b) => ({ l, b })));
}
function target(d: Depot, g: Load, source: string, center: string) {
  const s = g.sources.find((x) => x.id === source)!;
  return d.lanes.find(
    (l) =>
      l.kind === g.kind &&
      l.center === center &&
      l.goods === s.goods &&
      l.sku === s.sku &&
      l.remote === s.remote,
  );
}
export function cartons(g: Load, numbers?: string[]) {
  return g.boxes
    .filter((b) => !numbers || numbers.includes(b.no))
    .map((b) => ({
      carton_nums: [b.no],
      carton_type: b.items.length === 1 ? "SINGLE_SKU" : "MULTI_SKU",
      quantity: 1,
      items: b.items.map((i) => ({
        goods_id: g.sources.find((s) => s.id === i.source)!.goods,
        quantity: i.qty,
      })),
      box_measurements: {
        weight: String(b.kg),
        weight_unit: "KILOGRAM",
        length: String(b.length),
        width: String(b.width),
        height: String(b.height),
        length_unit: "CENTIMETER",
      },
    }));
}
function delivery(g: Load) {
  return g.delivery === "SMALL_PARCEL"
    ? { shipping_method: g.delivery }
    : { shipping_method: "FREIGHT", freight_type: g.delivery };
}
function sameItems(expected: any[], items: any[]) {
  return (
    expected.length === items.length &&
    expected.every((e) =>
      items.some((i) => i.goods_id === e.goods_id && i.quantity === e.quantity),
    )
  );
}
export function split(d: Depot, g: Load, shipments: any[]): Child[] {
  const used = new Set<string>(),
    centers = new Set<string>();
  const list = cartons(g);
  check(shipments.length > 0 && shipments.length <= 10);
  const children = shipments.map((s) => {
    const center = id.parse(s.warehouse_id);
    check(
      !centers.has(center) &&
        s.shipment_options.some(
          (x: any) => x.shipping_method === delivery(g).shipping_method,
        ),
    );
    centers.add(center);
    const boxes: string[] = [];
    for (const c of s.cartons) {
      check(c.quantity === c.carton_nums.length);
      for (const no of c.carton_nums) {
        const original = list.find((v) => v.carton_nums[0] === no);
        check(original && !used.has(no) && sameItems(original.items, c.items));
        for (const i of g.boxes.find((x) => x.no === no)!.items)
          check(target(d, g, i.source, center));
        boxes.push(no);
        used.add(no);
      }
    }
    check(boxes.length);
    return { center, boxes };
  });
  check(used.size === g.boxes.length);
  return children;
}
function materialize(d: Depot, g: Load) {
  for (const s of g.sources) {
    const parent = records(d).find((x) => x.b.id === s.id)!.b;
    check(!parent.archived);
    parent.archived = true;
    for (const c of g.children) {
      const boxes = g.boxes.filter(
        (b) => c.boxes.includes(b.no) && b.items.some((i) => i.source === s.id),
      );
      if (!boxes.length) continue;
      const lane = target(d, g, s.id, c.center)!;
      const qty = boxes.reduce(
        (n, b) => n + b.items.find((i) => i.source === s.id)!.qty,
        0,
      );
      const child: Batch = {
        id: randomUUID(),
        created: Date.now(),
        planned: false,
        group: g.id,
        parent: s.id,
        qty,
        actual: qty,
        po: s.po,
        carton: boxes.map((b) => b.no).join(" / "),
        domestic: parent.domestic,
        good: 0,
        bad: 0,
      };
      lane.batches.unshift(child);
    }
  }
}
type Call = (
  path: string,
  body: object | undefined,
  mock: any,
  write: boolean,
  query?: Record<string, string>,
) => Promise<any>;
export async function execute(
  d: Depot,
  t: LoadTask,
  call: Call,
  now = Date.now(),
) {
  const all = records(d);
  const groups = (d.loads ??= []);
  if (t.action === "pack") {
    check(t.eta >= new Date(now).toISOString().slice(0, 10), "TIME");
    const totals = new Map<string, number>();
    const boxes = t.boxes.map((b, n) => {
      check(
        new Set(b.items.map((i) => i.source)).size === b.items.length,
        "DUPLICATE",
      );
      for (const i of b.items)
        totals.set(i.source, (totals.get(i.source) ?? 0) + i.qty);
      return { ...b, no: "C" + String(n + 1).padStart(4, "0") };
    });
    check(totals.size <= 50);
    const sources = [...totals].map(([key, qty]) => {
      const ref = all.find((x) => x.b.id === key);
      check(ref);
      const { l, b } = ref;
      check(
        b.actual === qty &&
          b.po &&
          !b.tracking &&
          !b.freight &&
          !b.cancelled &&
          !b.closed &&
          !b.group &&
          !b.pending,
      );
      return {
        id: b.id,
        sku: l.sku,
        goods: l.goods,
        remote: l.remote,
        center: l.center,
        warehouse: l.warehouse,
        po: b.po,
      };
    });
    const kind = all.find((x) => x.b.id === sources[0].id)!.l.kind;
    check(
      new Set(sources.map((s) => s.goods)).size === sources.length &&
        sources.every(
          (s) =>
            all.find((x) => x.b.id === s.id)!.l.kind === kind &&
            s.center === sources[0].center,
        ),
    );
    if (kind === "ShipBob")
      check(
        new Set(sources.map((s) => all.find((x) => x.b.id === s.id)!.l.channel))
          .size === 1,
      );
    const g: Load = {
      id: randomUUID(),
      kind,
      eta: t.eta,
      mode: t.mode,
      delivery: t.delivery,
      boxes,
      sources,
      children: [],
    };
    groups.unshift(g);
    for (const s of sources) all.find((x) => x.b.id === s.id)!.b.group = g.id;
    if (kind === "ShipBob") {
      g.children = [
        { center: sources[0].center, boxes: boxes.map((b) => b.no) },
      ];
      materialize(d, g);
    }
    return;
  }
  if (t.action === "legacy" || t.action === "bill") {
    const cost = t.bill;
    check(
      !groups.some((x) => x.bill?.invoice === cost.invoice) &&
        !all.some((x) => x.b.bill?.invoice === cost.invoice),
      "DUPLICATE",
    );
    if (t.action === "legacy") {
      const row = all.find((x) => x.b.id === t.id)?.b;
      check(
        row?.closed &&
          row.good &&
          !row.group &&
          !row.bill &&
          cost.purchases.length === 1 &&
          cost.purchases[0].source === row.id,
      );
      check(Date.parse(t.received) <= now, "TIME");
      if (row.freight?.cost)
        check(cost.freight === allocate(row.freight.cost, row.good).total);
      row.bill = cost;
      if (
        !row.receivedAt ||
        new Date(row.receivedAt).toISOString().slice(0, 10) !== t.received
      ) {
        check(!row.receipts?.length, "TIME");
        row.receivedAt = Date.parse(t.received);
      }
      return;
    }
    const group = groups.find((g) => g.id === t.id);
    check(
      group &&
        !group.pending &&
        !group.bill &&
        group.children.length &&
        group.children.every((c) => c.tracking),
    );
    const lots = all.filter((x) => x.b.group === group.id && x.b.parent);
    check(lots.length && lots.every((x) => x.b.closed));
    check(
      cost.purchases.length === group.sources.length &&
        group.sources.every((s) =>
          cost.purchases.some((p) => p.source === s.id),
        ),
    );
    group.bill = cost;
    return;
  }
  const g = groups.find((x) => x.id === t.id);
  check(g && !g.pending && !g.bill, "LOCKED");
  if (t.action === "eta") {
    check(
      g.kind === "FBT" &&
        !g.ids &&
        t.eta >= new Date(now).toISOString().slice(0, 10),
      "TIME",
    );
    g.eta = t.eta;
    g.children = [];
    delete g.option;
    delete g.expires;
    delete g.window;
    return;
  }
  if (t.action === "discard") {
    check(!g.plan && !g.children.some((c) => c.tracking), "LOCKED");
    for (const l of d.lanes) {
      l.batches = l.batches.filter((b) => !(b.group === g.id && b.parent));
      for (const b of l.batches)
        if (b.group === g.id) {
          delete b.group;
          delete b.archived;
        }
    }
    groups.splice(groups.indexOf(g), 1);
    return;
  }
  if (t.action === "depart") {
    const c = g.children.find((x) => x.center === t.center);
    check(
      c &&
        !c.tracking &&
        (g.kind === "ShipBob"
          ? t.wro && Number.isSafeInteger(+t.wro)
          : c.shipped && c.inbound && !t.wro),
      "LOCKED",
    );
    c.inbound ??= t.wro;
    check(
      !all.some(
        ({ b, l }) =>
          b.tracking === t.tracking ||
          (l.kind === g.kind && b.inbound === c.inbound),
      ),
      "DUPLICATE",
    );
    c.tracking = t.tracking;
    for (const { b, l } of all)
      if (b.group === g.id && b.parent && l.center === c.center)
        Object.assign(b, {
          tracking: c.tracking,
          carrier: t.carrier,
          eta: g.eta,
          mode: g.mode,
          inbound: c.inbound,
        });
    return;
  }
  check(g.kind === "FBT", "LOCKED");
  const base = "/fbt/202602/";
  const method = {
    plan_id: g.plan,
    inbound_method: "D2FC",
    estimate_arrival_time: g.window,
  };
  if (t.action === "plan") {
    check(!g.plan, "LOCKED");
    const result = await call(
      base + "create_update_inbound_plan",
      { idempotent_key: g.id.replaceAll("-", ""), cartons: cartons(g) },
      { inbound_plan: { plan_id: String(now) } },
      true,
    );
    g.plan = id.parse(result.inbound_plan.plan_id);
    return;
  }
  check(g.plan);
  if (t.action === "split") {
    check(!g.ids, "LOCKED");
    const eta = Date.parse(g.eta + "T12:00:00Z") / 1000;
    if (!g.window || Number(g.window.end_timestamp) <= now / 1000) {
      const options = await call(
        base + "list_available_inbound_method",
        { plan_id: g.plan },
        {
          available_inbound_method_list: [
            {
              inbound_method: "D2FC",
              available_time_window_list: [
                {
                  start_timestamp: String(eta - 3600),
                  end_timestamp: String(eta + 86400),
                },
              ],
            },
          ],
        },
        false,
      );
      const win = options.available_inbound_method_list
        .find((o: any) => o.inbound_method === "D2FC")
        ?.available_time_window_list.find(
          (w: any) =>
            +w.start_timestamp <= eta &&
            +w.end_timestamp > eta &&
            +w.end_timestamp > now / 1000,
        );
      check(win, "WINDOW");
      g.window = z
        .object({ start_timestamp: id, end_timestamp: id })
        .parse(win);
    }
    const centers = d.lanes
      .filter((l) => g.sources.every((s) => target(d, g, s.id, l.center)))
      .map((l) => l.center);
    const distinct = [...new Set(centers)];
    const mock = distinct
      .map((center, i) => ({
        warehouse_id: center,
        shipment_options: [delivery(g)],
        cartons: cartons(g).filter((_, n) => n % distinct.length === i),
      }))
      .filter((x) => x.cartons.length);
    const res = await call(
      base + "inbound_method_detail",
      { ...method, estimate_arrival_time: g.window },
      {
        placement_task_status: "Succeed",
        expiration_timestamp: String(Math.floor(now / 1000) + 3600),
        info: [{ placement_option_id: "801", allocation_shipments: mock }],
      },
      false,
    );
    delete g.option;
    g.children = [];
    if (res.placement_task_status === "Executing") return;
    check(res.placement_task_status === "Succeed", "PLACEMENT");
    for (const opt of res.info) {
      try {
        const children = split(d, g, opt.allocation_shipments);
        if (!g.option || children.length < g.children.length) {
          g.option = id.parse(opt.placement_option_id);
          g.children = children;
        }
      } catch {
        continue;
      }
    }
    check(g.option, "PLACEMENT");
    g.expires = Number(id.parse(res.expiration_timestamp)) * 1000;
    return;
  }
  if (t.action === "confirm") {
    check(g.option && g.expires && g.expires > now && !g.ids, "LOCKED");
    split(
      d,
      g,
      g.children.map((c) => ({
        warehouse_id: c.center,
        cartons: cartons(g, c.boxes),
        shipment_options: [delivery(g)],
      })),
    );
    const result = await call(
      "/fbt/202603/confirm_inbound_method",
      { ...method, placement_option_id: g.option },
      { inbound_order_ids: g.children.map((_, i) => String(now * 10 + i)) },
      true,
    );
    g.ids = z
      .array(id)
      .length(g.children.length)
      .parse(result.inbound_order_ids);
    check(new Set(g.ids).size === g.ids.length);
    return;
  }
  check(g.ids);
  if (t.action === "match") {
    check(
      g.children.every((c) => !c.inbound),
      "LOCKED",
    );
    const data = await call(
      base + "inbound_orders",
      undefined,
      {
        inbound_orders: g.children
          .map((c, i) => ({
            order_id: g.ids![i],
            order_plan_id: g.plan,
            warehouse: { fbt_warehouse_id: c.center },
            carton_details: cartons(g, c.boxes).map((x) => ({
              carton_no: x.carton_nums[0],
              items: x.items,
            })),
          }))
          .reverse(),
      },
      false,
      { order_ids: g.ids.join(","), include_carton_details: "true" },
    );
    for (const c of g.children) {
      const order = data.inbound_orders.find(
        (x: any) =>
          x.warehouse?.fbt_warehouse_id === c.center &&
          x.order_plan_id === g.plan &&
          g.ids!.includes(x.order_id),
      );
      check(
        order &&
          !all.some(
            (x) => x.l.kind === "FBT" && x.b.inbound === order.order_id,
          ),
        "PLACEMENT",
      );
      if (order.carton_details?.length)
        check(
          order.carton_details.length === c.boxes.length &&
            cartons(g, c.boxes).every((x) =>
              order.carton_details.some(
                (a: any) =>
                  a.carton_no === x.carton_nums[0] &&
                  sameItems(x.items, a.items),
              ),
            ),
          "PLACEMENT",
        );
      c.inbound = order.order_id;
    }
    check(new Set(g.children.map((c) => c.inbound)).size === g.children.length);
    materialize(d, g);
    return;
  }
  if (t.action === "parcels") {
    const c = g.children.find((x) => x.center === t.center);
    check(
      c?.inbound && c.shipped && !c.parcels && g.delivery === "SMALL_PARCEL",
      "LOCKED",
    );
    check(
      c.boxes.length === t.parcels.length &&
        c.boxes.every((no) => t.parcels.some((p) => p.carton_number === no)),
    );
    const key = (v: string) => v.replace(/[ -]/g, "").toUpperCase();
    const codes = new Set(t.parcels.map((p) => key(p.tracking_number)));
    check(
      codes.size === t.parcels.length &&
        !groups.some((other) =>
          other.children.some((y) =>
            y.parcels?.some((p) => codes.has(key(p.tracking_number))),
          ),
        ),
      "DUPLICATE",
    );
    await call(
      base + "inbound_orders/tracking_update",
      { order_id: c.inbound, parcel_tracking_info: t.parcels },
      {},
      true,
    );
    c.parcels = t.parcels;
    return;
  }
  if (t.action === "ship" || t.action === "labels") {
    const c = g.children.find((x) => x.center === t.center);
    check(c?.inbound);
    if (t.action === "ship") {
      check(!c.shipped, "LOCKED");
      const res = await call(
        "/fbt/202603/ship_inbound_order",
        {
          inbound_order_id: c.inbound,
          cartons: cartons(g, c.boxes),
          shipment_option: delivery(g),
        },
        { inbound_order_id: c.inbound },
        true,
      );
      check(res.inbound_order_id === c.inbound);
      c.shipped = true;
      return;
    }
    check(c.shipped);
    const res = await call(
      base + "inbound_orders/label_print",
      {
        order_id: c.inbound,
        print_items: ["CARTON_PALLET_LABEL", "PACKING_PICKING_LIST"],
        carton_label_format: "DEFAULT_1UP",
      },
      { task_status: "PROCESSING" },
      false,
    );
    if (res.task_status === "PROCESSING") return { printing: true };
    check(res.task_status === "SUCCESS");
    const url = new URL(res.download_url);
    check(url.protocol === "https:" && !url.username && !url.password);
    return { download: url.href };
  }
  throw Error("INVALID");
}
