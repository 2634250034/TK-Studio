import { z } from "zod";
import type { Task, Freight } from "../../packages/domain/freight.ts";
import { estimate } from "../../packages/domain/freight.ts";
import type { Lane, Batch } from "../../packages/domain/warehouse.ts";

const id = z.string().regex(/^[1-9]\d{0,24}$/);
const ref = z.string().trim().min(1).max(120);
export async function gateway(
  url: string,
  secret: string,
  body: object,
  key: string,
) {
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password)
    throw Error("CONFIG");
  const r = await fetch(target, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + secret,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error("PROVIDER");
  return await r.json();
}
type Call = (
  path: string,
  body: object,
  mock: any,
  write: boolean,
) => Promise<any>;
export async function execute(
  l: Lane,
  b: Batch,
  t: Task,
  call: Call,
  now = Date.now(),
): Promise<{ value: Freight; download?: string }> {
  const action = t.action;
  const f = structuredClone(b.freight);
  if (!b.actual || b.pending || b.cancelled) throw Error("LOCKED");
  if (t.action === "estimate") {
    if (
      b.tracking ||
      f?.plan ||
      f?.booking ||
      t.form.eta < new Date(now).toISOString().slice(0, 10)
    )
      throw Error("LOCKED");
    return { value: { form: t.form } };
  }
  if (!f) throw Error("LOCKED");
  const m = f.form;
  const inbound = f.inbound || b.inbound;
  if (t.action === "reschedule") {
    if (
      !f.plan ||
      f.inbound ||
      f.booking ||
      b.tracking ||
      t.eta < new Date(now).toISOString().slice(0, 10)
    )
      throw Error("LOCKED");
    m.eta = t.eta;
    delete f.window;
    delete f.expiry;
    delete f.fee;
    delete f.option;
    delete f.quote;
    return { value: f };
  }
  if (t.action === "bill") {
    if (!b.tracking || f.cost) throw Error("LOCKED");
    f.cost = t.cost;
    return { value: f };
  }
  if (b.closed && !["labels", "status", "receipt"].includes(action))
    throw Error("LOCKED");
  if (t.action === "receipt") {
    if (
      f[t.type] ||
      (t.type === "booking" && (b.tracking || (f.plan && !f.inbound))) ||
      (t.type !== "booking" && !f.booking) ||
      (t.type === "release" && !f.export) ||
      (t.type === "appointment" &&
        (!inbound || m.delivery === "SMALL_PARCEL" || !t.time))
    )
      throw Error("LOCKED");
    f[t.type] = t.ref;
    if (t.type === "appointment") f.time = t.time;
    return { value: f };
  }
  const item = { goods_id: l.goods, quantity: b.actual };
  const cartons = [
    {
      carton_type: "SINGLE_SKU",
      items: [item],
      quantity: 1,
      box_measurements: {
        weight: String(m.kg),
        weight_unit: "KILOGRAM",
        length: String(m.length),
        width: String(m.width),
        height: String(m.height),
        length_unit: "CENTIMETER",
      },
    },
  ];
  const base = "/fbt/202602/";
  const eta = Date.parse(m.eta + "T12:00:00Z") / 1000;
  const method = {
    plan_id: f.plan,
    inbound_method: "D2FC",
    estimate_arrival_time: f.window,
  };
  const delivery =
    m.delivery === "SMALL_PARCEL"
      ? { shipping_method: m.delivery }
      : { shipping_method: "FREIGHT", freight_type: m.delivery };
  if (["plan", "placement", "confirm", "shipFBT", "labels"].includes(action)) {
    if (l.kind !== "FBT" || (b.tracking && action !== "labels"))
      throw Error("LOCKED");
    if (action === "plan") {
      if (f.plan || f.booking) throw Error("LOCKED");
      const res = await call(
        base + "create_update_inbound_plan",
        { idempotent_key: b.id.replaceAll("-", ""), cartons },
        { inbound_plan: { plan_id: "72101" } },
        true,
      );
      f.plan = id.parse(res.inbound_plan.plan_id);
    } else if (action === "placement") {
      if (!f.plan || f.inbound) throw Error("LOCKED");
      if (!f.window || Number(f.window.end_timestamp) <= now / 1000) {
        const list = await call(
          base + "list_available_inbound_method",
          { plan_id: f.plan },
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
        const window = list.available_inbound_method_list
          .find((x: any) => x.inbound_method === "D2FC")
          ?.available_time_window_list.find(
            (x: any) =>
              +x.start_timestamp <= eta &&
              +x.end_timestamp > eta &&
              +x.end_timestamp > now / 1000,
          );
        if (!window) throw Error("WINDOW");
        f.window = z
          .object({ start_timestamp: id, end_timestamp: id })
          .parse(window);
      }
      const result = await call(
        base + "inbound_method_detail",
        { ...method, estimate_arrival_time: f.window },
        {
          placement_task_status: "Succeed",
          expiration_timestamp: String(Math.floor(now / 1000) + 3600),
          info: [
            {
              placement_option_id: "73101",
              placement_fee_estimate: { amount: "6.20", currency: "USD" },
              allocation_shipments: [
                {
                  warehouse_id: l.center,
                  cartons,
                  shipment_options: [delivery],
                },
              ],
            },
          ],
        },
        false,
      );
      delete f.option;
      delete f.fee;
      if (result.placement_task_status === "Executing") return { value: f };
      if (result.placement_task_status !== "Succeed") throw Error("ROUTE");
      const choice = result.info.find((v: any) => {
        const [a] = v.allocation_shipments;
        const c = a?.cartons?.[0];
        return (
          v.allocation_shipments.length === 1 &&
          a.warehouse_id === l.center &&
          a.cartons?.length === 1 &&
          c.quantity === 1 &&
          c.items?.length === 1 &&
          c.items[0].goods_id === l.goods &&
          c.items[0].quantity === b.actual &&
          a.shipment_options.some(
            (o: any) => o.shipping_method === delivery.shipping_method,
          )
        );
      });
      if (!choice) throw Error("PLACEMENT");
      f.option = id.parse(choice.placement_option_id);
      f.expiry = Number(id.parse(result.expiration_timestamp)) * 1000;
      const fee = choice.placement_fee_estimate;
      f.fee = fee
        ? ref.parse(fee.amount) + " " + ref.parse(fee.currency)
        : "平台未返回费用，请核价";
    } else if (action === "confirm") {
      if (f.inbound || !f.option || !f.window || !f.expiry || f.expiry <= now)
        throw Error("LOCKED");
      const result = await call(
        "/fbt/202603/confirm_inbound_method",
        { ...method, placement_option_id: f.option },
        { inbound_order_ids: [String(now)] },
        true,
      );
      f.inbound = z.array(id).length(1).parse(result.inbound_order_ids)[0];
    } else if (action === "shipFBT") {
      if (!f.inbound || f.shipped) throw Error("LOCKED");
      const result = await call(
        "/fbt/202603/ship_inbound_order",
        { inbound_order_id: f.inbound, cartons, shipment_option: delivery },
        { inbound_order_id: f.inbound },
        true,
      );
      if (result.inbound_order_id !== f.inbound) throw Error("PROVIDER");
      f.shipped = true;
    } else {
      if (!inbound || (!f.shipped && !b.tracking)) throw Error("LOCKED");
      const print = () =>
        call(
          base + "inbound_orders/label_print",
          {
            order_id: inbound,
            print_items: ["CARTON_PALLET_LABEL", "PACKING_PICKING_LIST"],
            carton_label_format: "DEFAULT_1UP",
          },
          { task_status: "PROCESSING" },
          false,
        );
      const r = await print();
      f.printing = r.task_status === "PROCESSING";
      if (!f.printing) {
        if (r.task_status !== "SUCCESS") throw Error("PROVIDER");
        const url = new URL(r.download_url);
        if (url.protocol !== "https:" || url.username || url.password)
          throw Error("PROVIDER");
        return { value: f, download: url.href };
      }
    }
    return { value: f };
  }
  const data = {
    action,
    batch: b.id,
    sku: l.sku,
    carton: b.carton,
    quantity: b.actual,
    warehouse: l.center,
    kind: l.kind,
    inbound,
    booking: f.booking,
    tracking: b.tracking,
    declaration: f.declaration,
    request: f.request,
    form: m,
  };
  const suffix = b.id.slice(0, 8);
  if (action === "quote") {
    if (f.booking || b.tracking) throw Error("LOCKED");
    const r = await call(
      "quote",
      data,
      { id: "SIM-Q-" + suffix, cny: estimate(m).total, expires: now + 3600000 },
      false,
    );
    f.quote = z
      .object({ id: ref, cny: z.int().positive(), expires: z.int().gt(now) })
      .parse(r);
  } else if (action === "book") {
    if (
      (f.plan && !f.inbound) ||
      f.booking ||
      !f.quote ||
      f.quote.expires <= now ||
      b.tracking
    )
      throw Error("LOCKED");
    f.gatewayBooking = true;
    f.booking = ref.parse(
      (
        await call(
          "book",
          { ...data, quote: f.quote },
          { booking: "SIM-B-" + suffix },
          true,
        )
      ).booking,
    );
  } else if (action === "declare") {
    if (!f.booking || f.declaration || f.export) throw Error("LOCKED");
    f.declaration = ref.parse(
      (await call("declare", data, { declaration: "SIM-D-" + suffix }, true))
        .declaration,
    );
  } else if (t.action === "slot") {
    if (
      !f.booking ||
      !inbound ||
      f.request ||
      f.appointment ||
      m.delivery === "SMALL_PARCEL" ||
      Date.parse(t.time) <= now
    )
      throw Error("LOCKED");
    f.request = ref.parse(
      (
        await call(
          "slot",
          { ...data, time: t.time },
          { request: "SIM-R-" + suffix },
          true,
        )
      ).request,
    );
    f.time = t.time;
  } else if (action === "status") {
    if (!f.booking) throw Error("LOCKED");
    const r = await call(
      "status",
      data,
      {
        booking: f.booking,
        export: f.declaration ? "SIM-E-" + suffix : undefined,
        release: f.declaration && b.tracking ? "SIM-C-" + suffix : undefined,
        appointment: f.request ? "SIM-A-" + suffix : undefined,
        time: f.time,
      },
      false,
    );
    f.lastCheck = now;
    if (r.booking !== f.booking) throw Error("PROVIDER");
    for (const k of ["export", "release", "appointment"] as const)
      if (r[k]) {
        if (f[k] && r[k] !== f[k]) throw Error("PROVIDER");
        f[k] = ref.parse(r[k]);
      }
    if (f.release && !f.export) throw Error("PROVIDER");
    if (r.appointment) {
      if (!inbound || m.delivery === "SMALL_PARCEL") throw Error("PROVIDER");
      f.time = z.iso.datetime({ offset: true }).parse(r.time);
    }
  } else throw Error("INVALID");
  return { value: f };
}
