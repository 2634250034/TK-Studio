import { createHash } from "node:crypto";
import { z } from "zod";
import type {
  Box,
  Declaration,
  Journey,
  Rate,
} from "../../packages/domain/dispatch.ts";
const field = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^*•]+$/);
const contact = z.object({
  name: field,
  company: field,
  phone: field,
  city: field,
  postal: field,
  address: field,
  state: field.optional(),
});
const config = z.object({
  user: field,
  password: z.string().min(1),
  account: z.string().regex(/^\d{9}$/),
  sender: contact,
});
export function credentials(input: string | undefined, target: string) {
  const parsed = config.safeParse(JSON.parse(input || "{}")[target]);
  if (!parsed.success) throw Error("CONFIG");
  return parsed.data;
}
type Config = z.infer<typeof config>;
type Contact = z.infer<typeof contact>;
export function receiver(raw: any) {
  const a = raw?.recipient_address;
  if (a?.region_code !== "US") throw Error("ADDRESS");
  const districts = a.district_info ?? [];
  const place = (level: string) =>
    districts.find((x: any) => x.address_level_name?.toLowerCase() === level)
      ?.address_name;
  const result = contact.safeParse({
    name: a.name,
    company: a.name,
    phone: a.phone_number,
    postal: a.postal_code,
    address: [a.address_detail, a.address_line2].filter(Boolean).join(" "),
    city: place("city") ?? a.city,
    state: place("state") ?? a.state,
  });
  if (!result.success || !result.data.city || !result.data.state)
    throw Error("ADDRESS");
  return result.data;
}
export function fingerprint(cfg: Config, to: Contact) {
  return createHash("sha256")
    .update(JSON.stringify([cfg.sender, cfg.account, to]))
    .digest("hex");
}
async function call(cfg: Config, path: string, body?: object) {
  const response = await fetch("https://express.api.dhl.com/mydhlapi/" + path, {
    headers: {
      Authorization:
        "Basic " +
        Buffer.from(cfg.user + ":" + cfg.password).toString("base64"),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
    redirect: "error",
  });
  if (!response.ok) throw Error("PROVIDER");
  return (await response.json()) as any;
}
export function validate(c: Declaration, b: Box) {
  const time = Date.parse(c.pickup + ":00+08:00");
  if (
    !Number.isFinite(time) ||
    new Date(time + 28800000).toISOString().slice(0, 16) !== c.pickup ||
    time < Date.now() + 3600000 ||
    time > Date.now() + 7 * 86400000 ||
    c.close <= c.pickup.slice(11) ||
    c.netGrams > b.grams ||
    b.grams > 70000
  )
    throw Error("CUSTOMS");
}
export async function rates(cfg: Config, to: Contact, b: Box, c: Declaration) {
  const p = new URLSearchParams({
    accountNumber: cfg.account,
    originCountryCode: "CN",
    originPostalCode: cfg.sender.postal,
    originCityName: cfg.sender.city,
    destinationCountryCode: "US",
    destinationPostalCode: to.postal,
    destinationCityName: to.city,
    weight: String(b.grams / 1000),
    length: String(b.length),
    width: String(b.width),
    height: String(b.height),
    plannedShippingDate: c.pickup.slice(0, 10),
    isCustomsDeclarable: "true",
    unitOfMeasurement: "metric",
    nextBusinessDay: "false",
  });
  const data = await call(cfg, "rates?" + p);
  const list: Rate[] = [];
  for (const product of data.products ?? []) {
    const price =
      product.totalPrice?.find((p: any) => p.currencyType === "BIL") ??
      product.totalPrice?.[0];
    if (
      !price ||
      !Number.isFinite(price.price) ||
      price.price <= 0 ||
      !["USD", "CNY"].includes(price.priceCurrency)
    )
      continue;
    list.push({
      code: String(product.productCode),
      name: String(product.productName),
      currency: price.priceCurrency,
      cents: Math.round(price.price * 100),
      eta: String(
        product.deliveryCapabilities?.estimatedDeliveryDateAndTime ?? "",
      ).slice(0, 10),
    });
  }
  if (!list.length) throw Error("RATE");
  return list;
}
function customer(x: Contact, countryCode: string) {
  return {
    postalAddress: {
      postalCode: x.postal,
      cityName: x.city,
      addressLine1: x.address,
      countryCode,
      provinceCode: x.state,
    },
    contactInformation: {
      fullName: x.name,
      companyName: x.company,
      phone: x.phone,
    },
  };
}
export function shipment(cfg: Config, to: Contact, id: string, j: Journey) {
  const c = j.customs,
    b = j.box,
    kg = b.grams / 1000;
  const accounts = [{ typeCode: "shipper", number: cfg.account }];
  if (c.terms === "DDP")
    accounts.push({ typeCode: "duties-taxes", number: cfg.account });
  return {
    plannedShippingDateAndTime: c.pickup + ":00 GMT+08:00",
    pickup: { isRequested: true, closeTime: c.close, location: "reception" },
    productCode: j.selected!.code,
    accounts,
    outputImageProperties: {
      encodingFormat: "pdf",
      imageOptions: [
        { typeCode: "label", templateName: "ECOM26_84_001", isRequested: true },
        {
          typeCode: "invoice",
          invoiceType: "commercial",
          templateName: "COMMERCIAL_INVOICE_P_10",
          isRequested: true,
        },
      ],
    },
    customerDetails: {
      shipperDetails: customer(cfg.sender, "CN"),
      receiverDetails: customer(to, "US"),
    },
    content: {
      packages: [
        {
          weight: kg,
          dimensions: { length: b.length, width: b.width, height: b.height },
          customerReferences: [{ value: id, typeCode: "CU" }],
        },
      ],
      description: c.description,
      unitOfMeasurement: "metric",
      isCustomsDeclarable: true,
      declaredValue: (c.unitCents * b.qty) / 100,
      declaredValueCurrency: "USD",
      incoterm: c.terms,
      exportDeclaration: {
        invoice: { number: id, date: c.pickup.slice(0, 10) },
        exportReasonType: "permanent",
        lineItems: [
          {
            number: 1,
            description: c.description,
            price: c.unitCents / 100,
            quantity: { value: b.qty, unitOfMeasurement: "PCS" },
            commodityCodes: [{ typeCode: "inbound", value: c.hs }],
            manufacturerCountry: c.origin,
            weight: { netValue: c.netGrams / 1000, grossValue: kg },
          },
        ],
      },
    },
  };
}
export async function bookDhl(cfg: Config, body: object) {
  const data = await call(cfg, "shipments", body);
  const tracking = z
    .string()
    .regex(/^\d{10,20}$/)
    .parse(data.shipmentTrackingNumber);
  const docs: Record<string, string> = {};
  for (const d of data.documents ?? []) {
    if (
      ["label", "invoice"].includes(d.typeCode) &&
      typeof d.content === "string" &&
      d.content.startsWith("JVBER") &&
      d.content.length < 5000000
    )
      docs[d.typeCode] = d.content;
  }
  const pickup =
    data.dispatchConfirmationNumber ?? data.pickupConfirmationNumber;
  return { tracking, pickup: pickup ? String(pickup) : undefined, docs };
}
export async function trace(cfg: Config, tracking: string) {
  const data = await call(cfg, "shipments/" + tracking + "/tracking");
  const item = data.shipments?.find(
    (s: any) => s.shipmentTrackingNumber === tracking,
  );
  if (!item) throw Error("PROVIDER");
  return z
    .array(
      z.object({
        date: z.string(),
        time: z.string(),
        typeCode: z.string(),
        description: z.string(),
      }),
    )
    .parse(item.events ?? [])
    .map((e) => ({
      code: e.typeCode,
      description: e.description,
      at: e.date + " " + e.time,
    }))
    .sort((a, b) => b.at.localeCompare(a.at));
}
export function applyTrace(j: Journey, events: Journey["events"], now: number) {
  if (j.phase === "delivered") return;
  j.checked = now;
  const e = events[0];
  if (e) j.events = events.slice(0, 60);
  const code = e?.code;
  if (code === "OK") {
    j.phase = "delivered";
    delete j.issue;
    delete j.next;
    return;
  }
  const held =
    ["OH", "BA", "CA", "NH", "RT", "RD", "UD", "CD", "CM"].includes(code) ||
    /exception|on hold|clearance delay|refused|failed|undeliverable/i.test(
      e?.description ?? "",
    );
  const late =
    (!code || code === "PL") &&
    Date.parse(
      j.customs.pickup.slice(0, 10) + "T" + j.customs.close + ":00+08:00",
    ) < now;
  const scanned = events.some((e) =>
    ["PU", "DF", "AF", "AR", "WC", "IT", "OD"].includes(e.code),
  );
  j.issue = held
    ? e.description
    : late
      ? "超出揽收时间，未见揽收扫描"
      : !j.pickup && (!code || code === "PL")
        ? "待核实揽收确认号"
        : undefined;
  j.phase = j.issue ? "exception" : scanned ? "transit" : "booked";
  j.next = now + 1800000;
}
