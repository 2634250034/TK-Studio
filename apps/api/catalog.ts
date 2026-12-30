import { randomUUID } from "node:crypto";
import { parse } from "csv-parse/sync";
import {
  issue,
  optionKey,
  units,
  offerSchema,
  samples,
  type Draft,
  type Catalog,
  type Command,
  type Offer,
} from "../../packages/domain/listing.ts";
import type { Candidate } from "../../packages/domain/workbench.ts";
import type { Actor } from "../../packages/db/index.ts";

export function init(
  d: { catalog?: Catalog; rows: Candidate[] },
  live: boolean,
) {
  return (d.catalog ??= {
    drafts: [],
    offers: live ? [] : samples(d.rows),
    paused: false,
  });
}
export function template(o: Offer) {
  const english = o.facts.replace(/[·]/g, " - ");
  return {
    title: english.slice(0, 150),
    description: "Product details: " + english,
  };
}
export function log(d: Draft, event: string, actor: string) {
  d.rev++;
  d.history.unshift({ time: Date.now(), event, actor });
  d.history = d.history.slice(0, 40);
}
export function addDraft(
  c: Catalog,
  r: Candidate,
  o: Offer,
  copy: { title: string; description: string },
  ai: boolean,
  actor: string,
) {
  if (c.drafts.some((d) => d.candidate === r.id || d.offer.id === o.id))
    throw Error("DUPLICATE");
  const id = randomUUID();
  const draft: Draft = {
    id,
    rev: 0,
    history: [],
    candidate: r.id,
    offer: { ...o },
    origin: ai ? "ai" : "template",
    status: "draft",
    ...copy,
    price: r.price,
    shipping: r.shipping,
    other: r.other,
    quantity: Math.max(o.moq, Math.min(o.stock, 10)),
    sku: "TK-" + id.slice(0, 8),
    category: "",
    brand: "",
    image: "",
    warehouse: "",
    dimensions: null,
  };
  log(draft, ai ? "AI 生成草稿" : "模板生成草稿", actor);
  c.drafts.unshift(draft);
  return { message: "已生成草稿，请核对英文文案", id };
}
export function verify(c: Catalog, d: Draft, now: number, live: boolean) {
  if (
    !c.offers.some(
      (o) => o.id === d.offer.id && (o.demo || o.updated === d.offer.updated),
    )
  )
    return "供应报价已变化，请重新匹配";
  return issue(d, now, live);
}
export function apply(
  c: Catalog,
  a: Exclude<Command, { op: "generate" }>,
  actor: Actor,
  live: boolean,
  target: string,
  grant: string,
  now = Date.now(),
) {
  if (a.op === "pause") {
    c.paused = a.paused;
    return { message: c.paused ? "已暂停新提交" : "已恢复排期" };
  }
  if (a.op === "csv" || a.op === "offers") {
    let rows;
    try {
      rows =
        a.op === "offers"
          ? a.offers
          : parse(a.csv, {
              columns: true,
              bom: true,
              skip_empty_lines: true,
              trim: true,
              cast: (v: string, ctx: any) =>
                !ctx.header &&
                ["cny", "fx", "moq", "stock", "weight", "lead"].includes(
                  ctx.column,
                ) &&
                v !== ""
                  ? Number(v)
                  : v,
            });
      rows = offerSchema.array().min(1).max(300).parse(rows);
    } catch {
      throw Error("BAD_OFFER");
    }
    const seen = new Set<string>();
    for (const o of rows) {
      const id = JSON.stringify([o.offerId, o.variant]);
      if (seen.has(id)) throw Error("BAD_OFFER");
      seen.add(id);
      const old = c.offers.findIndex((x) => x.id === id);
      const next = {
        ...o,
        id,
        updated: Math.max(now, (c.offers[old]?.updated ?? 0) + 1),
      };
      if (old < 0) c.offers.unshift(next);
      else c.offers[old] = next;
    }
    if (c.offers.length > 1500) throw Error("FULL");
    return { message: "已保存 " + rows.length + " 条 1688 报价" };
  }
  const chosen = a.refs.map((ref) => {
    const draft = c.drafts.find((x) => x.id === ref.id);
    if (!draft || draft.rev !== ref.rev) throw Error("STALE");
    return draft;
  });
  if (new Set(chosen).size !== chosen.length) throw Error("STALE");
  if (a.op === "schedule") {
    if (!target || target !== a.target || !grant) throw Error("BIND");
    if (a.at < now - 30000 || a.at > now + 7 * 86400000) throw Error("TIME");
  }
  for (const d of chosen) {
    const editable =
      ["draft", "approved", "blocked", "rejected"].includes(d.status) &&
      !d.remote;
    switch (a.op) {
      case "edit":
        if (
          !editable ||
          !Object.keys(a.patch).length ||
          (chosen.length > 1 &&
            Object.keys(a.patch).some(
              (k) =>
                ![
                  "price",
                  "quantity",
                  "shipping",
                  "other",
                  "warehouse",
                  "category",
                  "brand",
                ].includes(k),
            ))
        )
          throw Error("LOCKED");
        Object.assign(d, a.patch);
        const codes = c.drafts.flatMap((x) =>
          units(x).map((u) => u.sku.toLowerCase()),
        );
        if (
          new Set(codes).size !== codes.length ||
          new Set(units(d).map(optionKey)).size !== units(d).length
        )
          throw Error("DUPLICATE");
        d.status = "draft";
        delete d.approvedBy;
        delete d.issuer;
        delete d.reason;
        log(d, "已编辑，需重新审核", actor.subject);
        break;
      case "renew": {
        if (!editable) throw Error("LOCKED");
        const latest = c.offers.find((x) => x.id === d.offer.id);
        if (!latest) throw Error("MISSING");
        d.offer = { ...latest };
        d.status = "draft";
        delete d.approvedBy;
        delete d.issuer;
        delete d.reason;
        log(d, "同步最新报价，需重新核对文案和库存", actor.subject);
        break;
      }
      case "approve":
        if (!editable) throw Error("LOCKED");
        if (verify(c, d, now, live)) throw Error("REVIEW");
        d.approvedBy = actor.subject;
        d.issuer = actor.issuer;
        d.status = "approved";
        delete d.reason;
        log(d, "店主已核对商品和货源", actor.subject);
        break;
      case "schedule":
        if (
          d.status !== "approved" ||
          d.approvedBy !== actor.subject ||
          d.issuer !== actor.issuer ||
          c.paused
        )
          throw Error("LOCKED");
        if (verify(c, d, a.at, live)) throw Error("REVIEW");
        d.at = a.at;
        d.next = a.at;
        d.job = randomUUID();
        d.target = target;
        d.grant = grant;
        d.status = "queued";
        log(d, "已排期 " + new Date(a.at).toISOString(), actor.subject);
        break;
      case "cancel":
        if (d.status !== "queued") throw Error("LOCKED");
        d.status = "approved";
        delete d.next;
        delete d.at;
        delete d.job;
        log(d, "已取消排期", actor.subject);
        break;
      case "remove":
        if (!editable) throw Error("LOCKED");
        c.drafts = c.drafts.filter((x) => x.id !== d.id);
        break;
      case "check":
        if (!d.remote || d.status !== "review") throw Error("LOCKED");
        d.next = now;
        log(d, "申请回查", actor.subject);
        break;
    }
  }
  return { message: "已处理 " + chosen.length + " 款商品" };
}
