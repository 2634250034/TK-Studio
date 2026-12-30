import * as loads from "./loads.ts";
import { recost } from "./costing.ts";
import * as freight from "./freight.ts";
import * as wh from "./warehouse.ts";
import { units } from "../../packages/domain/listing.ts";
import { balance } from "../../packages/domain/warehouse.ts";
import type {
  Lane,
  Depot,
  WarehouseAction,
  WarehouseView,
} from "../../packages/domain/warehouse.ts";
import * as dhl from "./dhl.ts";
import type {
  DispatchAction,
  DispatchBoard,
  Journey,
} from "../../packages/domain/dispatch.ts";
import type { Sale } from "../../packages/domain/fulfillment.ts";
import { settlement, purchaseRequest, labelRequest } from "./operations.ts";
import {
  source,
  quote,
  summarize,
  type Operation,
  type Ledger,
  type OperationsView,
} from "../../packages/domain/operations.ts";
import { z } from "zod";
import { signed } from "./providers.ts";
import {
  readOrder,
  merge,
  samePackage,
  demoOrders,
  track,
  editPhoto,
} from "./fulfillment.ts";
import {
  inventory,
  block,
  photo,
  type Orders,
  type Board,
  type Freight,
} from "../../packages/domain/fulfillment.ts";
import { init, addDraft, apply, log, template, verify } from "./catalog.ts";
import { copywriter, productApi, search1688 } from "./providers.ts";
import type {
  Catalog,
  CatalogView,
  Command,
} from "../../packages/domain/listing.ts";
import { randomUUID } from "node:crypto";
import type { Actor, database } from "../../packages/db/index.ts";
import {
  demoRows,
  rank,
  type Action,
  type Candidate,
  type Binding,
  type Credential,
  type Role,
  type Service,
  type Summary,
} from "../../packages/domain/workbench.ts";
import { analyze, authorize, market, sellerUrl, vault } from "./providers.ts";
type RecordKey = Credential & { blob?: string };
type State = {
  books?: Orders[];
  catalog?: Catalog;
  keys: Partial<Record<Service, RecordKey>>;
  binding?: Binding;
  tokens?: string;
  rows: Candidate[];
};
type Scope = { actor: Actor; org: string; shop: string; session: string };
type Pending = {
  scope: Scope;
  shopId: string;
  version: string;
  expires: number;
};
export function workbench(
  db: Awaited<ReturnType<typeof database>>,
  live: boolean,
  master?: Buffer,
  allowPublish = false,
  allowShip = false,
  options: {
    autoSettlement?: boolean;
    usWrite?: boolean;
    fbtWrite?: boolean;
    gateway?: string;
    direct?: boolean;
    routes?: Record<string, string>;
    dhl?: string;
    buy?: boolean;
    label?: boolean;
    warehouse?: string;
  } = {},
) {
  const box = master && vault(master);
  const pending = new Map<string, Pending>();
  const running = new Set<string>();
  const today = () => new Date().toISOString().slice(0, 10);
  const namespace = live ? "live" : "demo";
  function access<T>(
    s: Scope,
    permission: "accounts" | "owner" | "operate" | "read",
    fn: (d: State, role: Role) => T,
    event?: string,
  ) {
    return db.scoped(s.actor, s.org, s.shop, async (q, _, role) => {
      if (
        role !== "owner" &&
        (permission === "accounts"
          ? role !== "finance"
          : permission === "owner" || role !== "operator")
      )
        throw Error("FORBIDDEN");
      const args = [s.org, s.shop, namespace];
      const [row] = await q(
        "SELECT payload FROM studio_state WHERE org=$1 AND shop=$2 AND namespace=$3 FOR UPDATE",
        args,
      );
      const d: State = row?.payload ?? {
        keys: {},
        rows: live ? [] : demoRows(s.shop),
      };
      for (const k of Object.values(d.keys))
        if (k.date !== today()) {
          k.used = 0;
          k.date = today();
        }
      const value = fn(d, role);
      if (event) {
        if (/^(warehouse|fulfillment|orders|shipment|operations)\./.test(event))
          for (const b of d.books ?? []) recost(b);
        await q(
          "INSERT INTO studio_state VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT(org,shop,namespace) DO UPDATE SET payload=excluded.payload",
          [...args, JSON.stringify(d)],
        );
        await q(
          "INSERT INTO audit(org,shop,actor,action) VALUES ($1,$2,$3,$4)",
          [s.org, s.shop, s.actor.subject, event],
        );
      }
      return value;
    });
  }
  async function summary(s: Scope): Promise<Summary> {
    const state = await access(s, "read", (d, role) => {
      const keys: Summary["keys"] = {};
      for (const [id, record] of Object.entries(d.keys)) {
        const { blob, ...meta } = record;
        keys[id as Service] = meta;
      }
      return { role, live, ready: !live || !!box, keys, binding: d.binding };
    });
    if (state.role !== "owner") {
      const keys: Summary["keys"] = {};
      for (const id of ["bailian", "fastmoss"] as const) {
        const k = state.keys[id];
        if (k) keys[id] = { ...k, tail: "", version: "" };
      }
      return { ...state, keys, binding: undefined, members: [], audit: [] };
    }
    const members = await db.team(s.actor, s.org, s.shop);
    const audit = await db.scoped(s.actor, s.org, s.shop, (q) =>
      q("SELECT actor,action,at FROM audit ORDER BY at DESC LIMIT 15"),
    );
    return { ...state, members, audit };
  }
  const context = (s: Scope, name: string) =>
    JSON.stringify([namespace, s.org, s.shop, name]);
  const row = (d: State, id: string) => {
    const c = d.rows.find((x) => x.id === id);
    if (!c) throw Error("MISSING");
    return c;
  };
  function active(d: State, service: Service) {
    const k = d.keys[service];
    if (!k?.enabled) throw Error("KEY");
    return k;
  }
  async function external<T>(
    s: Scope,
    service: Service,
    fn: (config: any, version: string) => Promise<T>,
  ) {
    const scope = context(s, service);
    if (running.has(scope)) throw Error("BUSY");
    running.add(scope);
    try {
      const k = await access(
        s,
        service === "tiktok" ? "owner" : "operate",
        (d) => {
          const key = active(d, service);
          if (key.used >= key.limit) throw Error("LIMIT");
          key.used++;
          return key;
        },
        service + ".attempt",
      );
      if (!live) return await fn({}, k.version);
      if (!box || !k.blob) throw Error("KEY");
      const cfg = box.open(k.blob, scope);
      return await fn(cfg, k.version);
    } finally {
      running.delete(scope);
    }
  }
  async function bind(s: Scope, id: string, code?: string, version?: string) {
    const old = await access(s, "owner", (d) => ({
      tokens: d.tokens,
      id: d.binding?.id,
      version: active(d, "tiktok").version,
    }));
    if (version && old.version !== version) throw Error("STALE");
    if (live && !code && (!old.tokens || old.id !== id)) throw Error("STALE");
    return external(s, "tiktok", async (app, v) => {
      if (v !== old.version) throw Error("STALE");
      const result = live
        ? await authorize(
            app,
            id,
            code ?? box!.open(old.tokens!, context(s, "tokens")).refresh_token,
            !code,
          )
        : {
            binding: {
              id,
              name: "模拟美区店铺",
              expires: Date.now() + 86400000,
              checked: new Date().toISOString(),
              demo: true,
            },
            tokens: null,
          };
      return access(
        s,
        "owner",
        (d) => {
          if (active(d, "tiktok").version !== v || old.tokens !== d.tokens)
            throw Error("STALE");
          d.binding = result.binding;
          d.tokens = live
            ? box!.seal(result.tokens, context(s, "tokens"))
            : undefined;
          return { message: "店铺身份已核对" };
        },
        "tiktok.bound",
      );
    });
  }
  async function callback(
    actor: Actor,
    session: string,
    state: string,
    code: string,
  ) {
    const p = pending.get(state);
    if (
      !live ||
      !p ||
      !code ||
      !session ||
      session !== p.scope.session ||
      p.expires < Date.now() ||
      p.scope.actor.issuer !== actor.issuer ||
      p.scope.actor.subject !== actor.subject
    )
      throw Error("STALE");
    pending.delete(state);
    await bind(p.scope, p.shopId, code, p.version);
    return p.scope;
  }
  async function perform(
    s: Scope,
    a: Action,
  ): Promise<{ message?: string; url?: string }> {
    switch (a.op) {
      case "manual":
        return access(
          s,
          "operate",
          (d) => {
            if (d.rows.length >= 1000) throw Error("FULL");
            const id = randomUUID();
            d.rows.unshift({
              id,
              title: a.title,
              category: a.category,
              price: a.price,
              units: a.units,
              source: "manual",
              saved: true,
              weight: null,
              previous: null,
              cost: null,
              shipping: null,
              other: null,
              captured: today(),
            });
            return { message: "已加入收藏，请补充报价", id };
          },
          "selection.manual",
        );
      case "member":
        await db.team(s.actor, s.org, s.shop, a);
        return { message: "成员权限已更新" };
      case "saveKey":
        return access(
          s,
          "owner",
          (d) => {
            if ((d.keys[a.service]?.version ?? "") !== a.version)
              throw Error("STALE");
            if (
              live &&
              (!box || !a.secret.trim() || a.secret.trim().length < 8)
            )
              throw Error("CONFIG");
            if (
              live &&
              a.service === "sourcing" &&
              (!a.token?.trim() || !/^\d{3,30}$/.test(a.appKey ?? ""))
            )
              throw Error("CONFIG");
            if (live && a.service === "tiktok") {
              if (!a.appKey || !a.authorizeUrl) throw Error("CONFIG");
              sellerUrl(a.authorizeUrl, "check");
            }
            const k = d.keys[a.service];
            d.keys[a.service] = {
              version: randomUUID(),
              tail: live ? a.secret.trim().slice(-4) : "演示",
              date: today(),
              limit: a.limit,
              used: k?.used ?? 0,
              enabled: true,
              updated: new Date().toISOString(),
              blob: live
                ? box!.seal(
                    {
                      secret: a.secret.trim(),
                      appKey: a.appKey,
                      token: a.token?.trim(),
                      authorizeUrl: a.authorizeUrl,
                    },
                    context(s, a.service),
                  )
                : undefined,
            };
            if (a.service === "tiktok") {
              delete d.tokens;
              delete d.binding;
            }
            return {
              message: live ? "已加密保存，未测试远端权限" : "已生成模拟凭据",
            };
          },
          a.service + ".rotate",
        );
      case "key":
        return access(
          s,
          "owner",
          (d) => {
            const k = d.keys[a.service];
            if (!k || a.version !== k.version) throw Error("STALE");
            if (a.change === "delete") delete d.keys[a.service];
            else k.enabled = a.change === "enable";
            if (a.service === "tiktok" && a.change !== "enable") {
              delete d.binding;
              delete d.tokens;
              k.version = randomUUID();
            }
            return { message: "凭据状态已更新" };
          },
          a.service + "." + a.change,
        );
      case "connect": {
        if (!live) return bind(s, a.shopId);
        const key = await access(
          s,
          "owner",
          (d) => active(d, "tiktok"),
          "tiktok.start",
        );
        if (!box || !key.blob || !s.session) throw Error("CONFIG");
        const state = randomUUID();
        const url = sellerUrl(
          box.open(key.blob, context(s, "tiktok")).authorizeUrl,
          state,
        );
        for (const [nonce, p] of pending)
          if (
            p.expires < Date.now() ||
            context(p.scope, "auth") === context(s, "auth")
          )
            pending.delete(nonce);
        pending.set(state, {
          scope: s,
          shopId: a.shopId,
          version: key.version,
          expires: Date.now() + 600000,
        });
        return { url };
      }
      case "refresh": {
        const id = await access(s, "owner", (d) => d.binding?.id);
        if (!id) throw Error("MISSING");
        return bind(s, id);
      }
      case "disconnect":
        return access(
          s,
          "owner",
          (d) => {
            delete d.binding;
            delete d.tokens;
            const k = d.keys.tiktok;
            if (k) k.version = randomUUID();
            return { message: "本地令牌已清除，请在卖家后台另行取消应用授权" };
          },
          "tiktok.disconnect",
        );
      case "quote":
      case "save":
        return access(
          s,
          "operate",
          (d) => {
            const item = row(d, a.id);
            if (a.op === "save") item.saved = a.saved;
            else {
              const { op, id, ...fields } = a;
              Object.assign(item, fields);
              delete item.analysis;
            }
            return {
              message:
                a.op === "save" ? "候选清单已更新" : "已按新报价重新计算",
            };
          },
          "selection." + a.op,
        );
      case "search":
        if (!live) throw Error("CONFIG");
        return external(s, "fastmoss", async (cfg, v) => {
          const fresh = await market(cfg.secret, a.keyword);
          return access(
            s,
            "operate",
            (d) => {
              if (active(d, "fastmoss").version !== v) throw Error("STALE");
              const map = new Map(d.rows.map((x) => [x.id, x]));
              for (const c of fresh) {
                const old = map.get(c.id);
                if (old)
                  Object.assign(c, {
                    saved: old.saved,
                    cost: old.cost,
                    shipping: old.shipping,
                    other: old.other,
                    weight: old.weight,
                    previous: old.captured === c.captured ? old.previous : null,
                  });
                map.set(c.id, c);
              }
              if (map.size > 1000) throw Error("FULL");
              d.rows = Array.from(map.values());
              return { message: "已同步 " + fresh.length + " 款美国市场商品" };
            },
            "fastmoss.search",
          );
        });
      case "analyze": {
        const item = await access(s, "operate", (d) => row(d, a.id));
        const metrics = rank(item);
        const save = (text: string, version?: string) =>
          access(
            s,
            "operate",
            (d) => {
              if (version && active(d, "bailian").version !== version)
                throw Error("STALE");
              const current = row(d, a.id);
              if (
                JSON.stringify({ ...current, saved: false, analysis: null }) !==
                JSON.stringify({ ...item, saved: false, analysis: null })
              )
                throw Error("STALE");
              current.analysis = text;
              return { message: "分析已保存" };
            },
            "selection.analyze",
          );
        if (!live)
          return save(
            "规则演示 · " +
              metrics.status +
              "。" +
              (metrics.fees?.pass
                ? "压力情景仍盈利，建议核实样品重量、交期和类目许可。"
                : "先补齐报价或降低成本，暂缓采购。"),
          );
        return external(s, "bailian", async (cfg, v) =>
          save(await analyze(cfg.secret, item), v),
        );
      }
    }
  }
  const targetOf = (d: State) => (live ? (d.binding?.id ?? "") : "demo");
  const grantOf = (d: State) =>
    live ? (d.keys.tiktok?.version ?? "") : "demo";
  const catalog = (s: Scope) =>
    access(s, "read", (d, role): CatalogView => ({
      ...init(d, live),
      owner: role === "owner",
      live,
      ai: !!d.keys.bailian?.enabled,
      target: targetOf(d),
      allowLive: !live || allowPublish,
    }));
  async function listing(s: Scope, a: Command) {
    if (a.op === "generate") {
      const source = await access(s, "operate", (d) => {
        const c = init(d, live),
          o = c.offers.find((x) => x.id === a.offer),
          r = row(d, a.candidate);
        if (!o) throw Error("MISSING");
        if (!o.demo && Date.now() - o.updated > 604800000)
          throw Error("REVIEW");
        if (c.drafts.some((x) => x.candidate === r.id || x.offer.id === o.id))
          throw Error("DUPLICATE");
        return { o, r };
      });
      const save = (
        copy: { title: string; description: string },
        version?: string,
      ) =>
        access(
          s,
          "operate",
          (d) => {
            const c = init(d, live);
            if (version && active(d, "bailian").version !== version)
              throw Error("STALE");
            if (
              !c.offers.some(
                (x) =>
                  x.id === a.offer &&
                  (x.demo || x.updated === source.o.updated),
              )
            )
              throw Error("STALE");
            return addDraft(
              c,
              row(d, a.candidate),
              source.o,
              copy,
              !!version,
              s.actor.subject,
            );
          },
          "catalog.generate",
        );
      if (a.ai && live)
        return external(s, "bailian", async (cfg, v) =>
          save(await copywriter(cfg.secret, source.o.facts), v),
        );
      return save(template(source.o));
    }
    const permission = ["offers", "edit", "csv", "renew"].includes(a.op)
      ? "operate"
      : "owner";
    return access(
      s,
      permission,
      (d) => {
        if (
          a.op === "schedule" &&
          live &&
          (!allowPublish ||
            !d.keys.tiktok?.enabled ||
            !d.binding ||
            d.binding.expires <= a.at ||
            !d.tokens)
        )
          throw Error("BIND");
        return apply(init(d, live), a, s.actor, live, targetOf(d), grantOf(d));
      },
      "catalog." + a.op,
    );
  }
  async function dispatch(s: Scope, id: string, now: number) {
    const plan = await access(
      s,
      "owner",
      (d) => {
        const c = init(d, live),
          x = c.drafts.find((t) => t.id === id);
        if (
          !x ||
          !x.next ||
          x.next > now ||
          x.approvedBy !== s.actor.subject ||
          x.issuer !== s.actor.issuer
        )
          return;
        if (x.status === "sending") {
          x.status = "unknown";
          delete x.next;
          x.reason = "提交结果未知，请到卖家后台核对，禁止重复发送";
          log(x, x.reason, "worker");
          return;
        }
        const check = x.status === "review";
        if (!check && (x.status !== "queued" || c.paused)) return;
        const key = d.keys.tiktok;
        let reason = check ? "" : verify(c, x, now, live);
        if (!check && now - x.at! > 900000)
          reason = "错过排期超过 15 分钟，请重审";
        if (
          live &&
          (!allowPublish ||
            !box ||
            !key?.enabled ||
            !key.blob ||
            !d.tokens ||
            !d.binding ||
            d.binding.expires <= now ||
            x.target !== targetOf(d) ||
            x.grant !== grantOf(d))
        )
          reason = "店铺授权、密钥或发布开关变化";
        if (live && key && key.used >= key.limit) reason = "今日接口额度已用完";
        if (reason) {
          x.reason = reason;
          delete x.next;
          if (!check) x.status = "blocked";
          log(x, reason, "worker");
          return;
        }
        if (live) key!.used++;
        if (!check) x.status = "sending";
        x.next = now + 90000;
        log(x, check ? "回查平台商品" : "开始提交", "worker");
        return { draft: x, check, tokens: d.tokens, blob: key?.blob };
      },
      "catalog.claim",
    );
    if (!plan) return;
    let result: { id?: string; status?: string; error?: string } = {};
    try {
      result = live
        ? await productApi(
            box!.open(plan.blob!, context(s, "tiktok")),
            box!.open(plan.tokens!, context(s, "tokens")),
            plan.draft,
            plan.check,
          )
        : plan.check
          ? { status: "ACTIVATE" }
          : { id: "DEMO-" + plan.draft.id.slice(0, 8) };
    } catch {
      /* A lost response must never cause another listing attempt. */
    }
    return access(
      s,
      "owner",
      (d) => {
        const x = init(d, live).drafts.find((t) => t.id === id);
        if (!x || x.job !== plan.draft.job || x.rev !== plan.draft.rev) return;
        delete x.next;
        delete x.reason;
        if (plan.check) {
          if (result.status === "ACTIVATE") x.status = "listed";
          else if (
            [
              "FAILED",
              "FREEZE",
              "DELETED",
              "PLATFORM_DEACTIVATED",
              "SELLER_DEACTIVATED",
            ].includes(result.status ?? "")
          ) {
            x.status = "rejected";
            x.reason = "请在平台核对状态 " + result.status;
          } else {
            x.reason =
              result.error ??
              (result.status
                ? "平台状态 " + result.status
                : "回查失败，稍后自动重查");
            x.next = now + 1800000;
          }
        } else if (result.id) {
          x.remote = result.id;
          x.status = "review";
          x.next = now + (live ? 60000 : 3000);
        } else if (result.error) {
          x.status = "rejected";
          x.reason = result.error;
        } else {
          x.status = "unknown";
          x.reason = "响应不明，请到卖家后台核对，禁止自动重发";
        }
        log(
          x,
          x.reason ?? (x.status === "listed" ? "已确认在售" : "平台已受理"),
          "worker",
        );
      },
      "catalog.result",
    );
  }
  let busy = false;
  function book(d: State): Orders {
    const target = targetOf(d);
    const books = (d.books ??= []);
    let b = books.find((x) => x.target === target);
    if (!b) {
      b = { target, rows: [] };
      books.push(b);
    }
    return b;
  }
  const enabled = !live || allowShip;
  function board(s: Scope) {
    return access(s, "read", (d, role): Board => {
      const b = book(d),
        stock = inventory(init(d, live).drafts, b);
      return {
        rows: b.rows.map((x) => ({
          ...x,
          suggested: b.ledgers?.[x.id]?.tracking,
          block: block(x, stock),
        })),
        owner: role === "owner",
        live,
        enabled,
        target: b.target,
        poll: !!b.poll,
        cursor: b.cursor,
        more: !!b.page,
        error: b.error,
        inventory: [...stock.values()],
      };
    });
  }
  async function tik(
    s: Scope,
    target: string,
    grant: string,
    path: string,
    query: Record<string, string>,
    body?: object,
    before?: (d: State) => void,
  ) {
    return external(s, "tiktok", async (app, v) => {
      const token = await access(
        s,
        "owner",
        (d) => {
          if (
            !target ||
            targetOf(d) !== target ||
            v !== grant ||
            grantOf(d) !== grant ||
            !d.tokens ||
            !d.binding ||
            d.binding.expires <= Date.now()
          )
            throw Error("BIND");
          before?.(d);
          return box!.open(d.tokens, context(s, "tokens"));
        },
        before ? "shipment.claim" : undefined,
      );
      const r = await signed(
        app,
        token,
        path,
        query,
        body instanceof FormData
          ? body
          : body
            ? JSON.stringify(body)
            : undefined,
      );
      if (!Number.isInteger(r.code)) throw Error("PROVIDER");
      if (r.code !== 0) throw Error("REJECTED " + r.code);
      return r.data;
    });
  }
  async function picture(s: Scope, a: z.infer<typeof photo>) {
    if (!live) throw Error("CONFIG");
    const grant = await access(s, "operate", (d) => {
      if (!a.target || targetOf(d) !== a.target) throw Error("BIND");
      return grantOf(d);
    });
    const bytes = Buffer.from(a.image.split(",")[1], "base64");
    if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255)
      throw Error("CONFIG");
    if (a.op === "optimize")
      return external(s, "bailian", (cfg) => editPhoto(cfg.secret, a.image));
    const form = new FormData();
    form.set(
      "data",
      new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }),
      "main.jpg",
    );
    form.set("use_case", "MAIN_IMAGE");
    const data = await tik(
      s,
      a.target,
      grant,
      "/product/202309/images/upload",
      {},
      form,
    );
    return {
      uri: z
        .string()
        .regex(/^tos-[\w-]+\/[\w./~-]+$/)
        .parse(data.uri),
    };
  }
  async function fulfill(s: Scope, a: Freight, requiredGrant?: string) {
    const snapshot = await access(s, "owner", (d) => ({
      b: book(d),
      grant: grantOf(d),
      drafts: init(d, live).drafts,
    }));
    const { b, grant, drafts } = snapshot,
      target = b.target;
    if (!target || (requiredGrant && grant !== requiredGrant))
      throw Error("BIND");
    function current(d: State) {
      if (targetOf(d) !== target || grantOf(d) !== grant) throw Error("STALE");
      return book(d);
    }
    if (a.op === "poll")
      return access(
        s,
        "owner",
        (d) => {
          const o = current(d);
          o.poll = a.enabled ? { ...s.actor, grant } : undefined;
          o.next = a.enabled ? Date.now() : undefined;
          if (!a.enabled && o.depot) {
            for (const l of o.depot.lanes) delete l.approval;
            o.depot.rev++;
          }
          if (!a.enabled)
            for (const x of o.rows) {
              const l = o.ledgers?.[x.id];
              if (l?.job) {
                delete l.job;
                x.rev++;
              }
            }
          if (!a.enabled)
            for (const x of o.rows)
              if (x.parcel?.auto) {
                x.parcel.auto = false;
                x.rev++;
              }
          return {
            message: a.enabled
              ? "已开启定时同步"
              : "已停止同步并取消待自动回传",
          };
        },
        "orders.poll",
      );
    if (a.op === "sync") {
      const end = b.page?.end ?? Math.floor(Date.now() / 1000),
        start = b.page?.start ?? (b.cursor ? b.cursor - 120 : end - 7 * 86400);
      const data = live
        ? await tik(
            s,
            target,
            grant,
            "/order/202309/orders/search",
            {
              page_size: "50",
              ...(b.page ? { page_token: b.page.token } : {}),
            },
            { update_time_ge: start, update_time_lt: end },
          )
        : null;
      const rows = live
        ? z.array(z.unknown()).parse(data.orders).map(readOrder)
        : demoOrders(drafts, Date.now());
      const token = z.string().nullish().parse(data?.next_page_token);
      return access(
        s,
        "owner",
        (d) => {
          const o = current(d);
          if (o.cursor !== b.cursor || o.page?.token !== b.page?.token)
            throw Error("STALE");
          merge(o, rows);
          o.page = token ? { start, end, token } : undefined;
          if (!token) o.cursor = end;
          delete o.error;
          if (o.poll) o.next = Date.now() + (token ? 5000 : 300000);
          return {
            message:
              "已同步 " + rows.length + " 条" + (token ? "，还有下一页" : ""),
          };
        },
        "orders.sync",
      );
    }
    const find = (o: Orders) => {
      const x = o.rows.find((x) => x.id === a.id);
      if (!x) throw Error("MISSING");
      if ("rev" in a && x.rev !== a.rev) throw Error("STALE");
      return x;
    };
    const x = find(b);
    if (a.op === "stop")
      return access(
        s,
        "owner",
        (d) => {
          const row = find(current(d));
          if (!row.parcel?.auto || row.parcel.result) throw Error("LOCKED");
          row.parcel.auto = false;
          row.rev++;
          return { message: "已停止自动回传" };
        },
        "shipment.stop",
      );
    const check = (d: State) => {
      const o = current(d),
        row = find(o);
      if (
        o.rows.some(
          (other) => other.id !== row.id && other.pack === row.pack,
        ) ||
        block(row, inventory(init(d, live).drafts, o)) ||
        (row.parcel?.result && row.parcel.result !== "failed")
      )
        throw Error("LOCKED");
      return row;
    };
    async function providers() {
      if (!live) return [{ id: "1", name: "模拟承运商" }];
      const data = await tik(
        s,
        target,
        grant,
        "/logistics/202309/delivery_options/" +
          x.option +
          "/shipping_providers",
        {},
      );
      return z
        .array(z.object({ id: z.string().regex(/^\d+$/), name: z.string() }))
        .parse(data.shipping_providers);
    }
    function matches(
      list: { id: string; name: string }[],
      provider: string,
      carrier: string,
    ) {
      const key = (name: string) =>
        name.toLowerCase().replace(/[^a-z0-9]/g, "");
      return list.some(
        (v) =>
          v.id === provider &&
          (!live ||
            (key(v.name) === key(carrier) && key(carrier) !== "shippo")),
      );
    }
    if (a.op === "providers" || a.op === "register") {
      if (block(x, inventory(drafts, b))) throw Error("LOCKED");
      const list = await providers();
      if (a.op === "providers") return { providers: list };
      if (!matches(list, a.provider, a.carrier)) throw Error("CARRIER");
      return access(
        s,
        "owner",
        (d) => {
          const o = current(d),
            row = check(d);
          const ledger = o.ledgers?.[row.id];
          const local = o.depot?.out.find((x) => x.order === row.id);
          if (local && local.tracking !== a.tracking) throw Error("LOCKED");
          if (
            [
              "queued",
              "sending",
              "unknown",
              "booked",
              "transit",
              "exception",
              "delivered",
            ].includes(o.journeys?.[row.id]?.phase ?? "")
          )
            throw Error("LOCKED");
          if (
            ledger?.job ||
            (ledger?.label && !ledger.tracking) ||
            (ledger?.tracking && ledger.tracking !== a.tracking)
          )
            throw Error("LOCKED");

          if (
            a.auto &&
            (!enabled ||
              !o.poll ||
              o.poll.grant !== grant ||
              o.poll.subject !== s.actor.subject ||
              (live && !d.keys.shippo?.enabled))
          )
            throw Error("LOCKED");
          if (
            o.rows.some(
              (t) =>
                t.id !== row.id &&
                (t.parcel?.tracking === a.tracking ||
                  t.tracking === a.tracking),
            )
          )
            throw Error("DUPLICATE");
          row.parcel = {
            tracking: a.tracking,
            provider: a.provider,
            carrier: a.carrier,
            auto: a.auto,
            state: "UNKNOWN",
            actor: s.actor.subject,
            issuer: s.actor.issuer,
            grant,
          };
          row.rev++;
          return { message: "运单已登记" };
        },
        "shipment.register",
      );
    }
    const p = x.parcel;
    if (!p) throw Error("MISSING");
    if (
      a.op === "ship" &&
      (!enabled ||
        b.page ||
        p.grant !== grant ||
        block(x, inventory(drafts, b)) ||
        p.result)
    )
      throw Error("LOCKED");
    const journey = b.journeys?.[x.id];
    const native = journey?.tracking === p.tracking;
    if (native && live && a.op === "ship") {
      if (
        !allowed(target) ||
        journey.provider !== p.provider ||
        journey.pack !== x.pack
      )
        throw Error("ROUTE");
      const route = await routeData(s, target, grant, x);
      if (
        route.fingerprint !== journey.fingerprint ||
        route.provider !== p.provider
      )
        throw Error("ROUTE");
    }
    const state = native
      ? journey.phase === "transit" &&
        (!live || Date.now() - (journey.checked ?? 0) < 3600000)
        ? "TRANSIT"
        : journey.phase === "delivered"
          ? "DELIVERED"
          : "UNKNOWN"
      : live
        ? await external(s, "shippo", (cfg) => {
            if (a.op === "ship" && cfg.secret.startsWith("shippo_test_"))
              throw Error("KEY");
            return track(cfg.secret, p);
          })
        : "TRANSIT";
    if (a.op === "track" || state !== "TRANSIT")
      return access(
        s,
        "owner",
        (d) => {
          const row = find(current(d));
          Object.assign(row.parcel!, { state, checked: Date.now() });
          row.rev++;
          return {
            message: "轨迹 " + state + (state !== "TRANSIT" ? " · 未回传" : ""),
          };
        },
        "shipment.track",
      );
    if (live) {
      if (!matches(await providers(), p.provider, p.carrier))
        throw Error("CARRIER");
      const detail = await tik(s, target, grant, "/order/202309/orders", {
        ids: x.id,
      });
      const fresh = readOrder(detail.orders[0]);
      if (!samePackage(x, fresh) || block(fresh, inventory(drafts, b)))
        throw Error("STALE");
    }
    let claimed = false;
    function claim(d: State) {
      const row = check(d),
        pk = row.parcel!;
      if (
        pk.result ||
        (requiredGrant &&
          (!pk.auto ||
            !current(d).poll ||
            pk.actor !== s.actor.subject ||
            pk.issuer !== s.actor.issuer))
      )
        throw Error("LOCKED");
      Object.assign(pk, {
        result: "pending",
        auto: false,
        state,
        checked: Date.now(),
        submitted: Date.now(),
      });
      row.rev++;
      claimed = true;
    }
    let result: "sent" | "failed" | "unknown" = "sent",
      error = "";
    try {
      if (live)
        await tik(
          s,
          target,
          grant,
          "/fulfillment/202309/packages/" + x.pack + "/ship",
          {},
          {
            self_shipment: {
              shipping_provider_id: p.provider,
              tracking_number: p.tracking,
            },
          },
          claim,
        );
      else await access(s, "owner", claim, "shipment.claim");
    } catch (e) {
      if (!claimed) throw e;
      const msg = (e as Error).message;
      result = msg.startsWith("REJECTED ") ? "failed" : "unknown";
      error = result === "failed" ? msg : "结果未知，请到卖家后台核对";
    }
    return access(
      s,
      "owner",
      (d) => {
        const row = current(d).rows.find((r) => r.id === x.id)!;
        if (row.parcel?.result === "pending") {
          Object.assign(row.parcel, { result, error });
          if (!live) {
            row.status = "IN_TRANSIT";
            row.tracking = p.tracking;
          }
          row.rev++;
        }
        return { message: error || "已回传运单，请同步核对平台状态" };
      },
      "shipment." + result,
    );
  }
  const canBuy = !live || !!(options.buy && options.warehouse);
  const canLabel = !live || !!options.label;
  function operations(s: Scope) {
    return access(s, "accounts", (d, role): OperationsView => {
      const b = book(d),
        drafts = init(d, live).drafts,
        stock = inventory(drafts, b);
      return {
        owner: role === "owner",
        live,
        buy: canBuy,
        label: canLabel,
        target: b.target,
        poll: !!b.poll,
        rows: b.rows.map((row) => {
          const ledger = b.ledgers?.[row.id] ?? {};
          const item = source(row, drafts, b.target);
          const reason =
            block(row, stock) ||
            (row.parcel
              ? "已有运单"
              : !item
                ? "仅支持已关联的单 SKU 订单"
                : "");
          return {
            id: row.id,
            rev: row.rev,
            status: row.status,
            total: row.total,
            ledger,
            source: item,
            block: reason,
            summary: summarize(row, ledger),
          };
        }),
      };
    });
  }
  async function operate(s: Scope, a: Operation, scheduled = false) {
    const permission =
      a.op === "costs" || a.op === "extras" ? "accounts" : "owner";
    function locate(d: State) {
      const b = book(d),
        row = b.rows.find((r) => r.id === a.id);
      if (!row || row.rev !== a.rev || !b.target || b.target !== a.target)
        throw Error("STALE");
      const l = ((b.ledgers ??= {})[row.id] ??= {});
      return { b, row, l, grant: grantOf(d) };
    }
    const { row, l, grant } = await access(s, permission, locate);
    const save = (fn: (ledger: Ledger, d: State) => void) =>
      access(
        s,
        permission,
        (d) => {
          const current = locate(d);
          if (current.grant !== grant) throw Error("STALE");
          fn(current.l, d);
          current.row.rev++;
        },
        "operations." + a.op,
      );
    if (a.op === "extras")
      return save((x) => {
        if (!x.fifo) throw Error("LOCKED");
        x.extras = a.extras;
      });
    if (a.op === "costs")
      return save((x) => {
        if (x.fifo) throw Error("LOCKED");
        x.costs = a.costs;
      });
    if (a.op === "cancelJob")
      return save((x) => {
        delete x.job;
      });
    if (a.op === "settle") {
      const net = Math.round(Number(row.total.replace("USD ", "")) * 90);
      const result = live
        ? settlement(
            a.id,
            await tik(
              s,
              a.target,
              grant,
              "/finance/202501/orders/" + a.id + "/statement_transactions",
              {},
            ),
          )
        : { net, detail: net, ids: ["SIM-" + a.id], at: Date.now() };
      if (!live && row.parcel?.result !== "sent" && !l.fifo)
        throw Error("LOCKED");
      return save((x) => {
        x.settlement = result;
        x.checkedSettlement = Date.now();
        delete x.settlementError;
      });
    }
    function ready(d: State) {
      const { b, row } = locate(d),
        drafts = init(d, live).drafts;
      const item = source(row, drafts, b.target);
      if (
        !item ||
        b.depot?.out.some((x) => x.order === row.id) ||
        (b.journeys?.[row.id] && b.journeys[row.id].phase !== "quoted") ||
        b.page ||
        row.parcel ||
        block(row, inventory(drafts, b)) ||
        b.rows.some((other) => other.id !== row.id && other.pack === row.pack)
      )
        throw Error("LOCKED");
      return item;
    }
    function queue(d: State, kind: "buy" | "label") {
      const poll = book(d).poll;
      if (
        !poll ||
        poll.subject !== s.actor.subject ||
        poll.issuer !== s.actor.issuer ||
        poll.grant !== grant ||
        (kind === "buy" ? !canBuy : !canLabel)
      )
        throw Error("LOCKED");
      return { kind, ...s.actor };
    }
    if (a.op === "plan")
      return save((x, d) => {
        const item = ready(d);
        if (
          x.buy ||
          x.job ||
          quote(a.tariff).cost > 100000000 ||
          a.tariff.grams < item.grams
        )
          throw Error("LOCKED");
        x.plan = {
          ...item,
          spec: a.spec,
          rate: a.rate,
          tariff: a.tariff,
          grant,
        };
        if (a.autoBuy) x.job = queue(d, "buy");
      });
    const plan = l.plan!;
    if (!plan || plan.grant !== grant) throw Error("STALE");
    if (a.op === "receive")
      return save((x, d) => {
        ready(d);
        if (
          !x.buy ||
          ["unknown", "pending"].includes(x.buy) ||
          x.label ||
          x.job
        )
          throw Error("LOCKED");
        x.received = true;
        if (live && a.autoLabel && !a.rate) throw Error("RATE");
        if (live) x.plan!.rate = a.rate ?? "";
        if (a.autoLabel) x.job = queue(d, "label");
      });
    const kind = a.op;
    if (kind !== "buy" && kind !== "label") throw Error("CONFIG");
    if (
      l[kind] ||
      (kind === "buy" ? !canBuy : !canLabel || !l.received) ||
      (!scheduled && l.job)
    )
      throw Error("LOCKED");
    if (live) {
      const fresh = readOrder(
        (await tik(s, a.target, grant, "/order/202309/orders", { ids: a.id }))
          .orders[0],
      );
      if (
        !samePackage(row, fresh) ||
        fresh.status !== "AWAITING_SHIPMENT" ||
        fresh.hold ||
        fresh.tracking ||
        fresh.shipping !== "SELLER"
      )
        throw Error("STALE");
    }
    const service = kind === "buy" ? "sourcing" : "shippo";
    async function submit(
      send: () => Promise<Partial<Ledger>>,
      version?: string,
    ) {
      await save((x, d) => {
        const item = ready(d);
        if (version && active(d, service).version !== version)
          throw Error("STALE");
        if (
          scheduled &&
          (x.job?.kind !== kind ||
            x.job.subject !== s.actor.subject ||
            x.job.issuer !== s.actor.issuer ||
            !book(d).poll)
        )
          throw Error("STALE");
        if (
          item.pack !== plan.pack ||
          item.sku !== plan.sku ||
          item.product !== plan.product ||
          item.qty !== plan.qty ||
          item.purchaseQty !== plan.purchaseQty ||
          item.offerId !== plan.offerId
        )
          throw Error("STALE");
        delete x.failure;
        x[kind] = "pending";
        delete x.job;
      });
      let result: Partial<Ledger>;
      try {
        result = await send();
      } catch {
        result = { [kind]: "unknown" };
      }
      await access(
        s,
        "owner",
        (d) => {
          const b = d.books?.find((b) => b.target === a.target),
            current = b?.rows.find((r) => r.id === a.id),
            x = b?.ledgers?.[a.id];
          if (!current || !x || x[kind] !== "pending") throw Error("STALE");
          Object.assign(x, result);
          current.rev++;
        },
        "operations." + kind + ".result",
      );
      if (result[kind] === "unknown") throw Error("UNCERTAIN");
    }
    if (!live)
      return submit(async () =>
        kind === "buy"
          ? { buy: "PO-" + a.id }
          : {
              label: "LBL-" + a.id,
              tracking: ("TEST-" + a.id).toUpperCase(),
              charge: quote(plan.tariff).cost,
            },
      );
    return external(s, service, async (cfg, v) => {
      const send =
        kind === "buy"
          ? purchaseRequest(cfg, plan, options.warehouse!)
          : await labelRequest(
              cfg.secret,
              plan,
              row.id,
              quote(plan.tariff).cost,
            );
      return submit(send, v);
    });
  }
  async function processJobs(s: Scope) {
    const view = await operations(s);
    for (const r of view.rows.filter((x) => x.ledger.job).slice(0, 10)) {
      const job = r.ledger.job!;
      try {
        await operate(
          s,
          { op: job.kind, id: r.id, rev: r.rev, target: view.target },
          true,
        );
      } catch {
        await access(
          s,
          "owner",
          (d) => {
            const b = book(d),
              x = b.ledgers?.[r.id],
              row = b.rows.find((o) => o.id === r.id);
            if (b.target === view.target && row?.rev === r.rev && x?.job) {
              delete x.job;
              x.failure = "自动下单被拦截，请核对订单、授权与报价";
              row.rev++;
            }
          },
          "operations.blocked",
        );
      }
    }
  }
  async function pollOrders(now: number) {
    for (const job of await db.pendingOrders(namespace, now)) {
      const { org, shop, subject, issuer, grant, target } = job;
      const s = { org, shop, actor: { subject, issuer }, session: "" };
      try {
        const due = await access(
          s,
          "owner",
          (d) => {
            const o = book(d);
            if (
              o.target !== target ||
              !o.poll ||
              o.poll.subject !== subject ||
              o.poll.grant !== grant ||
              !o.next ||
              o.next > now
            )
              return false;
            o.next = now + 300000;
            return true;
          },
          "orders.worker",
        );
        if (!due) continue;
        await fulfill(s, { op: "sync" }, grant);
        const view = await board(s);
        if (!view.more && view.target === target) {
          await processJobs(s);
          await syncDepot(s);
          if (live && options.autoSettlement) {
            const fresh = await operations(s);
            if (fresh.target !== target || !fresh.poll) return;
            for (const row of fresh.rows
              .filter(
                (x) =>
                  x.ledger.fifo &&
                  ["DELIVERED", "COMPLETED"].includes(x.status) &&
                  now - (x.ledger.checkedSettlement ?? 0) > 86400000,
              )
              .sort(
                (a, b) =>
                  (a.ledger.checkedSettlement ?? 0) -
                  (b.ledger.checkedSettlement ?? 0),
              )
              .slice(0, 3)) {
              try {
                await operate(
                  s,
                  { op: "settle", id: row.id, rev: row.rev, target },
                  true,
                );
              } catch {
                await access(
                  s,
                  "owner",
                  (d) => {
                    const batch = book(d),
                      ledger = batch.ledgers?.[row.id],
                      r = batch.rows.find((x) => x.id === row.id);
                    if (
                      batch.target === target &&
                      ledger &&
                      r?.rev === row.rev
                    ) {
                      ledger.checkedSettlement = now;
                      ledger.settlementError = true;
                      r.rev++;
                    }
                  },
                  "operations.settlement_retry",
                );
              }
            }
          }
        }
        if (!view.more && enabled && view.target === target)
          for (const row of view.rows
            .filter(
              (r) =>
                r.parcel?.auto &&
                !r.block &&
                !r.parcel.result &&
                r.parcel.grant === grant,
            )
            .sort((a, b) => (a.parcel?.checked ?? 0) - (b.parcel?.checked ?? 0))
            .slice(0, 10)) {
            try {
              await fulfill(s, { op: "ship", id: row.id, rev: row.rev }, grant);
            } catch {
              await access(
                s,
                "owner",
                (d) => {
                  const o = book(d);
                  if (o.target !== target) return;
                  const x = o.rows.find((x) => x.id === row.id);
                  if (x?.rev === row.rev && x.parcel?.auto) {
                    x.parcel.checked = Date.now();
                    x.rev++;
                    o.error = "部分运单核验失败，将在下次同步重查";
                  }
                },
                "shipment.verify_error",
              );
            }
          }
      } catch {
        await access(
          s,
          "owner",
          (d) => {
            const b = book(d);
            if (b.target === target)
              b.error = "后台任务未完成，请核对授权、额度与运单轨迹";
          },
          "orders.error",
        ).catch(() => {});
      }
    }
  }
  function allowed(target: string) {
    return (
      !live ||
      !!(
        options.direct &&
        options.dhl &&
        box &&
        target &&
        options.routes?.[target]
      )
    );
  }
  function shippingItem(
    d: State,
    b: Orders,
    row: Sale,
    stock: ReturnType<typeof inventory>,
  ) {
    const l = b.ledgers?.[row.id],
      item = source(row, init(d, live).drafts, b.target);
    const reason =
      block(row, stock) ||
      (!item
        ? "仅支持已匹配的单 SKU"
        : b.page
          ? "请完成订单同步"
          : row.parcel ||
              l?.label ||
              l?.job ||
              b.depot?.out.some((x) => x.order === row.id)
            ? "已有运单或任务"
            : l?.plan && !l.received
              ? "待采购到仓"
              : b.rows.some((o) => o.id !== row.id && o.pack === row.pack)
                ? "合包需人工处理"
                : "");
    const t = l?.plan?.tariff;
    const size = item
      ? {
          qty: item.qty,
          grams: t?.grams ?? item.grams,
          length: t?.length ?? item.dim?.[0] ?? 20,
          width: t?.width ?? item.dim?.[1] ?? 15,
          height: t?.height ?? item.dim?.[2] ?? 10,
        }
      : undefined;
    return { reason, box: size, sku: item?.sku ?? row.lines[0]?.sku ?? "—" };
  }
  function logistics(s: Scope) {
    return access(s, "owner", (d): DispatchBoard => {
      const b = book(d),
        stock = inventory(init(d, live).drafts, b);
      return {
        live,
        enabled: allowed(b.target),
        target: b.target,
        rows: b.rows.map((row) => {
          const item = shippingItem(d, b, row, stock),
            j = b.journeys?.[row.id];
          const { documents, fingerprint, grant, issuer, subject, ...visible } =
            j ?? ({} as Journey);
          return {
            id: row.id,
            rev: row.rev,
            ...item,
            journey: j ? visible : undefined,
            auto: !!row.parcel?.auto,
            canRelay:
              enabled &&
              !!b.poll &&
              allowed(b.target) &&
              !row.parcel?.result &&
              !block(row, stock),
            sent: row.parcel?.result === "sent",
            docs: j?.files ?? [],
          };
        }),
      };
    });
  }
  async function routeData(s: Scope, target: string, grant: string, row: Sale) {
    const raw = (
      await tik(s, target, grant, "/order/202309/orders", { ids: row.id })
    ).orders[0];
    const fresh = readOrder(raw);
    if (
      !samePackage(row, fresh) ||
      fresh.hold ||
      fresh.status !== "AWAITING_SHIPMENT" ||
      fresh.shipping !== "SELLER" ||
      fresh.tracking ||
      !raw.warehouse_id ||
      raw.warehouse_id !== options.routes?.[target]
    )
      throw Error("ROUTE");
    const list = await tik(
      s,
      target,
      grant,
      "/logistics/202309/delivery_options/" +
        row.option +
        "/shipping_providers",
      {},
    );
    const carrier = list.shipping_providers?.find(
      (v: any) => /^DHL[ -]?Express$/i.test(v.name) && /^\d+$/.test(v.id),
    );
    if (!carrier) throw Error("ROUTE");
    const cfg = dhl.credentials(options.dhl, target),
      to = dhl.receiver(raw);
    return {
      cfg,
      to,
      provider: String(carrier.id),
      fingerprint: dhl.fingerprint(cfg, to),
    };
  }
  async function transport(s: Scope, a: DispatchAction) {
    const locate = (d: State) => {
      const b = book(d),
        r = b.rows.find((x) => x.id === a.id);
      if (b.target !== a.target || !r || r.rev !== a.rev) throw Error("STALE");
      return { b, r, j: b.journeys?.[a.id], grant: grantOf(d) };
    };
    const { r, j, grant } = await access(s, "owner", locate);
    const save = (fn: (d: State, b: Orders, r: Sale, j?: Journey) => void) =>
      access(
        s,
        "owner",
        (d) => {
          const here = locate(d);
          if (here.grant !== grant) throw Error("STALE");
          fn(d, here.b, here.r, here.j);
          here.r.rev++;
          return { ok: true };
        },
        "logistics." + a.op,
      );
    if (a.op === "quote") {
      if (!allowed(a.target)) throw Error("ROUTE");
      const size = await access(s, "owner", (d) => {
        const { b, r, j } = locate(d),
          item = shippingItem(d, b, r, inventory(init(d, live).drafts, b));
        if (item.reason || !item.box || (j && j.phase !== "quoted"))
          throw Error("LOCKED");
        return { ...a.dimensions, qty: item.box.qty };
      });
      dhl.validate(a.customs, size);
      const route = live ? await routeData(s, a.target, grant, r) : undefined;
      const rates = route
        ? await dhl.rates(route.cfg, route.to, size, a.customs)
        : [
            {
              code: "P",
              name: "DHL Express · 模拟",
              currency: "USD",
              cents:
                900 +
                Math.ceil(
                  Math.max(
                    size.grams,
                    (size.length * size.width * size.height) / 5,
                  ) / 500,
                ) *
                  350,
              eta: "",
            },
          ];
      return save((d, b) => {
        (b.journeys ??= {})[a.id] = {
          box: size,
          customs: a.customs,
          grant,
          pack: r.pack,
          phase: "quoted",
          provider: route?.provider ?? "1",
          fingerprint: route?.fingerprint ?? "demo",
          rates,
          expires: Date.now() + 900000,
          events: [],
          notes: [],
          lines: r.lines,
        };
      });
    }
    if (!j) throw Error("MISSING");
    if (a.op === "print") {
      if (!j.files?.includes(a.doc)) throw Error("MISSING");
      if (!live) return { demo: true };
      const files = box!.open(
        j.documents!,
        context(s, "dhl/" + a.target + "/" + a.id),
      );
      return { pdf: files[a.doc] };
    }
    if (a.op === "book")
      return save((d, b, r, j) => {
        if (
          !j ||
          !allowed(b.target) ||
          j.phase !== "quoted" ||
          j.expires <= Date.now() ||
          j.grant !== grant ||
          shippingItem(d, b, r, inventory(init(d, live).drafts, b)).reason
        )
          throw Error("LOCKED");
        const selected = j.rates.find((v) => v.code === a.code);
        if (!selected) throw Error("RATE");
        Object.assign(j, {
          selected,
          phase: "queued",
          subject: s.actor.subject,
          issuer: s.actor.issuer,
          next: Date.now() + 5000,
          issue: undefined,
        });
      });
    if (a.op === "cancel")
      return save((d, b, r, j) => {
        if (j?.phase !== "queued") throw Error("LOCKED");
        j.phase = "quoted";
        delete j.next;
      });
    if (a.op === "relay")
      return save((d, b, r, j) => {
        const p = r.parcel;
        if (!p || p.result || !j?.tracking || p.tracking !== j.tracking)
          throw Error("LOCKED");
        if (
          a.auto &&
          (!enabled ||
            !allowed(b.target) ||
            b.poll?.subject !== s.actor.subject ||
            b.poll.issuer !== s.actor.issuer ||
            p.actor !== s.actor.subject ||
            p.issuer !== s.actor.issuer ||
            p.grant !== grant ||
            block(r, inventory(init(d, live).drafts, b)))
        )
          throw Error("LOCKED");
        p.auto = a.auto;
      });
    if (a.op === "note")
      return save((d, b, r, j) => {
        j!.notes = [{ time: Date.now(), note: a.note }, ...j!.notes].slice(
          0,
          20,
        );
      });
    if (
      !j.tracking ||
      j.phase === "delivered" ||
      (live && a.op === "simulateDelay")
    )
      throw Error("LOCKED");
    const now = Date.now();
    const code =
      a.op === "simulateDelay" ? "OH" : j.phase === "transit" ? "OK" : "PU";
    const events = live
      ? await dhl.trace(dhl.credentials(options.dhl, a.target), j.tracking)
      : [
          {
            code,
            description: {
              OH: "清关延迟 · 请补充资料",
              PU: "已揽收，运输中",
              OK: "买家已签收",
            }[code],
            at: new Date(now).toISOString(),
          },
          ...j.events,
        ];
    return save((d, b, r, j) => {
      dhl.applyTrace(j!, events, now);
      if (!live) delete j!.next;
      if (r.parcel?.tracking === j!.tracking && r.parcel) {
        r.parcel.state =
          j!.phase === "delivered"
            ? "DELIVERED"
            : j!.phase === "transit"
              ? "TRANSIT"
              : "UNKNOWN";
        if (j!.phase === "delivered") {
          r.parcel.auto = false;
          if (!live) r.status = "DELIVERED";
        }
      }
    });
  }
  async function runJourney(s: Scope, target: string, id: string, now: number) {
    function locate(d: State) {
      const b = book(d),
        r = b.rows.find((o) => o.id === id),
        j = b.journeys?.[id];
      if (
        !j ||
        !r ||
        target !== b.target ||
        j.subject !== s.actor.subject ||
        j.issuer !== s.actor.issuer ||
        !j.next ||
        j.next > now
      )
        throw Error("STALE");
      return { b, r, j };
    }
    const { r, j } = await access(s, "owner", locate);
    if (j.phase === "sending")
      return access(
        s,
        "owner",
        (d) => {
          const { j, r } = locate(d);
          if (j.phase === "sending") {
            j.phase = "unknown";
            delete j.next;
            j.issue = "结果未知，请核对 DHL 记录";
            r.rev++;
          }
        },
        "logistics.unknown",
      );
    if (j.phase !== "queued") {
      try {
        await transport(s, { op: "track", target, id, rev: r.rev });
      } catch {
        await access(
          s,
          "owner",
          (d) => {
            const { j, r } = locate(d);
            j.issue = "轨迹查询失败，稍后重查";
            j.next = now + 1800000;
            r.rev++;
          },
          "logistics.retry",
        );
      }
      return;
    }
    let body: object | undefined,
      cfg: ReturnType<typeof dhl.credentials> | undefined;
    try {
      if (!allowed(target) || j.expires <= now || !j.selected)
        throw Error("RATE");
      dhl.validate(j.customs, j.box);
      if (live) {
        const route = await routeData(s, target, j.grant, r);
        cfg = route.cfg;
        if (
          j.provider !== route.provider ||
          route.fingerprint !== j.fingerprint
        )
          throw Error("ROUTE");
        const rates = await dhl.rates(cfg, route.to, j.box, j.customs);
        if (
          !rates.some(
            (x) =>
              x.code === j.selected!.code &&
              x.currency === j.selected!.currency &&
              x.cents === j.selected!.cents,
          )
        )
          throw Error("RATE");
        body = dhl.shipment(cfg, route.to, id, j);
      }
      await access(
        s,
        "owner",
        (d) => {
          const { j, b, r: row } = locate(d);
          if (
            row.rev !== r.rev ||
            j.phase !== "queued" ||
            j.grant !== grantOf(d) ||
            j.pack !== row.pack ||
            !samePackage({ ...row, lines: j.lines }, row) ||
            shippingItem(d, b, row, inventory(init(d, live).drafts, b)).reason
          )
            throw Error("STALE");
          j.phase = "sending";
          j.next = now + 120000;
          row.rev++;
        },
        "logistics.claim",
      );
    } catch {
      return access(
        s,
        "owner",
        (d) => {
          const { j, r } = locate(d);
          if (j.phase === "queued") {
            j.phase = "quoted";
            j.issue = "报价、订单或授权变化，请重新报价";
            j.expires = 0;
            delete j.next;
            r.rev++;
          }
        },
        "logistics.blocked",
      );
    }
    let result: Awaited<ReturnType<typeof dhl.bookDhl>> | undefined;
    try {
      result = live
        ? await dhl.bookDhl(cfg!, body!)
        : {
            tracking: "SIM-" + id.toUpperCase(),
            pickup: "PU-" + id,
            docs: { label: "demo", invoice: "demo" },
          };
    } catch {}
    return access(
      s,
      "owner",
      (d) => {
        const b = d.books?.find((b) => b.target === target),
          row = b?.rows.find((x) => x.id === id),
          j = b?.journeys?.[id];
        if (!b || !row || !j || j.phase !== "sending") throw Error("STALE");
        delete j.next;
        row.rev++;
        if (!result) {
          j.phase = "unknown";
          j.issue = "提交结果未知，请核对 DHL 后台，禁止重发";
          return;
        }
        j.tracking = result.tracking;
        j.pickup = result.pickup;
        j.phase = "booked";
        j.files = Object.keys(result.docs);
        if (!j.pickup) j.issue = "已申请揽收，待核实确认号";
        if (live) {
          j.documents = box!.seal(
            result.docs,
            context(s, "dhl/" + target + "/" + id),
          );
          j.next = now + 1800000;
        }
        const ledger = ((b.ledgers ??= {})[id] ??= {});
        ledger.label = "DHL-" + result.tracking;
        ledger.tracking = result.tracking;
        row.parcel = {
          tracking: result.tracking,
          provider: j.provider,
          carrier: "dhl_express",
          state: "PRE_TRANSIT",
          grant: j.grant,
          actor: s.actor.subject,
          issuer: s.actor.issuer,
          auto: false,
        };
      },
      "logistics.result",
    );
  }
  const canWriteWarehouse = !live || !!options.usWrite;
  function warehouse(s: Scope) {
    return access(s, "owner", (d): WarehouseView => {
      const b = book(d),
        depot = b.depot ?? wh.empty();
      const skus = init(d, live)
        .drafts.filter((x) => x.status === "listed" && x.target === b.target)
        .flatMap((x) => units(x).map((u) => u.sku));
      return {
        ...depot,
        live,
        target: b.target,
        skus,
        buy: canBuy,
        write: canWriteWarehouse,
        fbtWrite: !live || !!options.fbtWrite,
        gateway: !live || !!options.gateway,
        poll: !!b.poll,
        orders: b.rows.map((r) => ({
          id: r.id,
          rev: r.rev,
          sku: r.lines[0]?.sku ?? "",
          qty: r.lines.length,
          warehouse: r.warehouse,
          fbt: r.fbt ?? false,
          status: r.status,
          tracking: r.tracking,
          blocked: !!localBlock(b, r),
        })),
      };
    });
  }
  function localBlock(b: Orders, r: Sale) {
    return (
      b.page ||
      r.fbt ||
      r.hold ||
      r.shipping !== "SELLER" ||
      r.status !== "AWAITING_SHIPMENT" ||
      !r.pack ||
      !r.option ||
      r.tracking ||
      r.parcel ||
      b.ledgers?.[r.id]?.plan ||
      b.ledgers?.[r.id]?.label ||
      b.journeys?.[r.id] ||
      b.depot?.out.some((x) => x.order === r.id) ||
      b.rows.some((o) => o.id !== r.id && o.pack === r.pack)
    );
  }
  async function storehouse(s: Scope, a: WarehouseAction, automated = false) {
    function locate(d: State) {
      const b = book(d),
        dep = (b.depot ??= wh.empty());
      if (!a.target || b.target !== a.target || dep.rev !== a.rev)
        throw Error("STALE");
      return { b, dep, grant: grantOf(d) };
    }
    const snap = await access(s, "owner", locate);
    const { grant } = snap;
    function change(fn: (dep: Depot, b: Orders, d: State) => void) {
      return access(
        s,
        "owner",
        (d) => {
          const { dep, b } = locate(d);
          if (grantOf(d) !== grant) throw Error("STALE");
          fn(dep, b, d);
          dep.rev++;
          return { ok: true };
        },
        "warehouse." + a.op,
      );
    }
    if (a.op === "load") {
      const task = a.task;
      const gid = "id" in task ? task.id : "";
      const marker = "拆仓 " + task.action + " 待核实";
      let claimed = false;
      try {
        const result = await loads.execute(
          snap.dep,
          task,
          async (path, body, mock, write, query) => {
            if (!live) return mock;
            if (write && !options.fbtWrite) throw Error("LOCKED");
            const send = () =>
              tik(
                s,
                a.target,
                grant,
                path,
                query ?? {},
                body,
                write
                  ? (d) => {
                      const { dep } = locate(d);
                      const g = dep.loads?.find((x) => x.id === gid);
                      if (!g || g.pending) throw Error("LOCKED");
                      g.pending = marker;
                      dep.rev++;
                      claimed = true;
                    }
                  : undefined,
              );
            let response = await send();
            if (path.endsWith("/label_print")) {
              for (
                let n = 0;
                n < 3 && response.task_status === "PROCESSING";
                n++
              ) {
                await new Promise((resolve) => setTimeout(resolve, 4000));
                response = await send();
              }
            }
            return response;
          },
        );
        if (claimed)
          await finish((dep) => {
            const g = dep.loads?.find((x) => x.id === gid);
            if (g?.pending !== marker) throw Error("STALE");
            Object.assign(
              g,
              snap.dep.loads!.find((x) => x.id === gid),
            );
            delete g.pending;
          });
        else await change((dep) => Object.assign(dep, snap.dep));
        return { ok: true, ...result };
      } catch (err) {
        if (!claimed) throw err;
        if (err instanceof Error && /^REJECTED -?\d+$/.test(err.message)) {
          await finish((dep) => {
            const g = dep.loads?.find((x) => x.id === gid);
            if (g?.pending === marker) delete g.pending;
          });
          throw err;
        }
        throw Error("UNCERTAIN");
      }
    }
    if (a.op === "bind")
      return change((dep, b, d) => {
        const draft = init(d, live).drafts.find(
          (x) =>
            x.status === "listed" &&
            x.target === b.target &&
            units(x).some((u) => u.sku === a.sku),
        );
        if (
          !draft?.remote ||
          (a.kind === "ShipBob" &&
            (!a.channel ||
              !a.product ||
              ![a.product, a.center, a.goods].every((x) =>
                Number.isSafeInteger(Number(x)),
              )))
        )
          throw Error("CONFIG");
        if (
          dep.lanes.some(
            (l) =>
              l.kind === a.kind &&
              l.center === a.center &&
              (l.sku === a.sku || l.goods === a.goods),
          )
        )
          throw Error("DUPLICATE");
        const lane: Lane = {
          id: randomUUID(),
          sku: a.sku,
          kind: a.kind,
          center: a.center,
          warehouse: a.warehouse,
          goods: a.goods,
          product: a.product,
          channel: a.channel,
          rule: a.rule,
          moq: draft.offer.moq,
          offer: draft.offer.offerId,
          remote: draft.remote,
          available: 0,
          reserved: 0,
          batches: [],
          checked: live ? undefined : Date.now(),
        };
        dep.lanes.push(lane);
        wh.restock(lane);
      });
    function lane(dep: Depot) {
      const l = dep.lanes.find((l) => l.id === ("lane" in a ? a.lane : ""));
      if (!l) throw Error("MISSING");
      return l;
    }
    const l = lane(snap.dep);
    if (a.op === "unbind")
      return change((dep) => {
        if (
          dep.loads?.some(
            (g) =>
              g.kind === l.kind &&
              g.children.some((c) => c.center === l.center) &&
              g.sources.some((s) => s.goods === l.goods),
          ) ||
          l.approval ||
          l.batches.some((x) => x.po || x.pending || x.actual) ||
          dep.out.some((o) => o.lane === l.id)
        )
          throw Error("LOCKED");
        dep.lanes = dep.lanes.filter((x) => x.id !== l.id);
      });
    async function bob(path: string, body?: object) {
      return external(s, "shipbob", async (cfg, v) => {
        const data = await wh.shipbob(cfg.secret, l, path, body);
        await access(s, "owner", (d) => {
          if (active(d, "shipbob").version !== v || targetOf(d) !== a.target)
            throw Error("STALE");
        });
        return data;
      });
    }
    async function verifyProduct() {
      const product = await bob("product/" + l.product);
      const variant = product.variants?.[0];
      if (
        String(product.id) !== l.product ||
        product.variants?.length !== 1 ||
        variant?.sku !== l.sku ||
        String(variant?.inventory?.inventory_id) !== l.goods
      )
        throw Error("STOCK");
    }
    async function stock() {
      if (!live) return { available: l.available, reserved: l.reserved };
      const data =
        l.kind === "FBT"
          ? await tik(
              s,
              a.target,
              grant,
              "/fbt/202408/inventory/search",
              { page_size: "100" },
              { goods_ids: [l.goods], fbt_warehouse_ids: [l.center] },
            )
          : await bob(
              "inventory-level/locations?InventoryIds=" +
                l.goods +
                "&LocationId=" +
                l.center,
            );
      return wh.stock(l, data);
    }
    if (a.op === "authorize" || a.op === "disable")
      return change((dep, b, d) => {
        const x = lane(dep);
        if (a.op === "disable") {
          delete x.approval;
          return;
        }
        if (
          !canBuy ||
          !x.rule.auto ||
          !b.poll ||
          b.poll.subject !== s.actor.subject ||
          b.poll.issuer !== s.actor.issuer ||
          a.limit < x.moq
        )
          throw Error("LOCKED");
        x.approval = {
          spec: a.spec,
          remaining: a.limit,
          subject: s.actor.subject,
          issuer: s.actor.issuer,
          version: live ? active(d, "sourcing").version : "demo",
          grant,
          expires: Date.now() + 7 * 86400000,
        };
      });
    if (a.op === "rule" || a.op === "plan")
      return change((dep) => {
        const x = lane(dep);
        if (a.op === "rule") {
          delete x.approval;
          x.rule = a.rule;
          wh.restock(x);
        } else wh.makeLot(x, a.qty);
      });
    if (a.op === "sync") {
      if (live && l.kind === "ShipBob") await verifyProduct();
      const receipts: {
        id: string;
        good: number;
        bad: number;
        received?: number;
      }[] = [];
      if (live)
        for (const batch of l.batches.filter(
          (x) => x.inbound && !x.closed && !x.pending && !x.cancelled,
        )) {
          const data =
            l.kind === "FBT"
              ? await tik(s, a.target, grant, "/fbt/202602/inbound_orders", {
                  order_ids: batch.inbound!,
                  include_carton_details: "true",
                })
              : await bob("receiving/" + batch.inbound);
          if (l.kind === "ShipBob" && data.status !== "Completed") continue;
          receipts.push({
            id: batch.id,
            received: wh.receiptDate(l, batch, data),
            ...wh.inboundCounts(l, batch, data),
          });
        }
      const values = await stock();
      return change((dep) => {
        const x = lane(dep);
        if (
          dep.out.some(
            (o) =>
              o.lane === l.id &&
              (!o.remote || (live && !o.tracking && Date.now() - o.at < 60000)),
          )
        )
          throw Error("UNCERTAIN");
        for (const item of receipts) {
          wh.receive(
            x,
            x.batches.find((v) => v.id === item.id)!,
            item.good,
            item.bad,
            l.kind === "ShipBob" || !!item.received,
            false,
            item.received,
          );
        }
        Object.assign(x, values, { checked: Date.now(), error: undefined });
        wh.restock(x);
      });
    }
    // Reserve before network writes. A lost response keeps the reservation for reconciliation.
    async function finish(fn: (dep: Depot, b: Orders) => void) {
      return access(
        s,
        "owner",
        (d) => {
          const b = d.books?.find((b) => b.target === a.target);
          if (!b?.depot) throw Error("MISSING");
          fn(b.depot, b);
          b.depot.rev++;
          return { ok: true };
        },
        "warehouse." + a.op + ".result",
      );
    }
    if (a.op === "ship" || a.op === "refresh") {
      const order = snap.b.rows.find((r) => r.id === a.order);
      if (!order || order.rev !== a.orderRev || (live && l.kind !== "ShipBob"))
        throw Error("STALE");
      const shipment = (dep: Depot) =>
        dep.out.find((o) => o.lane === l.id && o.order === order.id);
      if (a.op === "refresh") {
        const o = shipment(snap.dep);
        if (!o?.remote) throw Error("LOCKED");
        const result = live
          ? await bob("order/" + o.remote)
          : {
              reference_id: "TK-" + a.target + "-" + order.id,
              status: "Completed",
              shipments: [
                {
                  tracking: {
                    carrier: "usps",
                    tracking_number: "US-" + order.id.toUpperCase(),
                  },
                },
              ],
            };
        if (
          result.reference_id !== "TK-" + a.target + "-" + order.id ||
          result.shipments?.length > 1
        )
          throw Error("STOCK");
        const trace = result.shipments?.[0]?.tracking;
        return change((dep, b) => {
          const x = shipment(dep)!;
          if (!live && !x.tracking) lane(dep).reserved -= x.qty;
          x.status = z.string().parse(result.status);
          if (trace?.tracking_number) {
            x.tracking = z
              .string()
              .min(1)
              .parse(trace.tracking_number)
              .toUpperCase();
            x.carrier = z.string().min(1).parse(trace.carrier);
            const row = b.rows.find((r) => r.id === order.id)!;
            if (!live && l.kind === "FBT") {
              row.fbt = true;
              row.hold = true;
              row.tracking = x.tracking;
              row.status = "DELIVERED";
              row.shippedAt = Math.floor(Date.now() / 1000);
            } else {
              const ledger = ((b.ledgers ??= {})[order.id] ??= {});
              ledger.tracking = x.tracking;
            }
            row.rev++;
          }
        });
      }
      const qty = order.lines.length;
      if (
        !canWriteWarehouse ||
        !qty ||
        localBlock(snap.b, order) ||
        order.lines.some((x) => x.product !== l.remote || x.sku !== l.sku) ||
        l.available < qty ||
        l.error ||
        !l.checked ||
        Date.now() - l.checked > 900000
      )
        throw Error("STOCK");
      let body: object | undefined;
      if (live) {
        const raw = (
          await tik(s, a.target, grant, "/order/202309/orders", {
            ids: order.id,
          })
        ).orders[0];
        const fresh = readOrder(raw);
        if (
          !samePackage(order, fresh) ||
          localBlock(snap.b, fresh) ||
          raw.warehouse_id !== l.warehouse
        )
          throw Error("ROUTE");
        await verifyProduct();
        if ((await stock()).available < qty) throw Error("STOCK");
        body = wh.localOrder(l, raw, a.target);
      }
      await change((dep, b) => {
        const row = b.rows.find((r) => r.id === order.id)!;
        if (row.rev !== order.rev || localBlock(b, row)) throw Error("STALE");
        const x = lane(dep);
        x.available -= qty;
        x.reserved += qty;
        dep.out.unshift({
          lane: l.id,
          order: order.id,
          qty,
          status: "提交中",
          at: Date.now(),
        });
        row.rev++;
      });
      let remote: string | undefined;
      try {
        remote = live
          ? wh.remoteId(await bob("order", body))
          : "US-" + order.id;
      } catch {}
      await finish((dep) => {
        const x = shipment(dep)!;
        x.remote = remote;
        x.status = remote ? "已提交" : "结果待核实";
        if (remote) wh.restock(lane(dep));
      });
      if (!remote) throw Error("UNCERTAIN");
      return { ok: true };
    }
    if (!("batch" in a)) throw Error("INVALID");
    const batchId = a.batch;
    function lot(dep: Depot) {
      const x = lane(dep).batches.find((b) => b.id === batchId);
      if (!x || x.cancelled || x.closed) throw Error("LOCKED");
      return x;
    }
    const grouped = lane(snap.dep).batches.find((b) => b.id === batchId);
    if (
      grouped?.group &&
      (!grouped.parent || !["receive", "trace", "check"].includes(a.op))
    )
      throw Error("LOCKED");
    if (grouped?.bill && a.op === "freight" && a.task.action === "bill")
      throw Error("LOCKED");
    if (a.op === "freight") {
      const find = (dep: Depot) => {
        const v = lane(dep).batches.find((x) => x.id === batchId);
        if (!v) throw Error("MISSING");
        return v;
      };
      const marker = "头程 " + a.task.action + " 待核实";
      let claimed = false;
      const claim = (d: State) => {
        const { dep } = locate(d);
        if (grantOf(d) !== grant) throw Error("STALE");
        find(dep).pending = marker;
        dep.rev++;
        claimed = true;
      };
      try {
        const result = await freight.execute(
          l,
          find(snap.dep),
          a.task,
          async (path, body, mock, write) => {
            if (!live) return mock;
            if (path.startsWith("/fbt/")) {
              if (write && !options.fbtWrite) throw Error("LOCKED");
              const send = () =>
                tik(
                  s,
                  a.target,
                  grant,
                  path,
                  {},
                  body,
                  write ? claim : undefined,
                );
              let response = await send();
              if (path.endsWith("/label_print")) {
                for (
                  let attempt = 0;
                  attempt < 3 && response.task_status === "PROCESSING";
                  attempt++
                ) {
                  await new Promise((resolve) => setTimeout(resolve, 4000));
                  response = await send();
                }
              }
              return response;
            }
            const url = options.gateway;
            if (!url || !url.startsWith("https://")) throw Error("CONFIG");
            return external(s, "fourpx", async (cfg, v) => {
              await access(
                s,
                "owner",
                (d) => {
                  if (active(d, "fourpx").version !== v) throw Error("STALE");
                  if (write) claim(d);
                },
                write ? "warehouse.freight." + path : undefined,
              );
              return freight.gateway(
                url,
                cfg.secret,
                body,
                batchId + "-" + path + (write ? "" : "-" + a.rev),
              );
            });
          },
        );
        const save = (dep: Depot) => {
          const x = find(dep);
          if (claimed && x.pending !== marker) throw Error("STALE");
          if (a.task.action === "status") delete x.issue;
          x.freight = result.value;
          delete x.pending;
        };
        if (claimed) await finish(save);
        else await change(save);
        return { ok: true, download: result.download };
      } catch (err) {
        if (!claimed) throw err;
        if (err instanceof Error && /^REJECTED -?\d+$/.test(err.message)) {
          await finish((dep) => {
            const x = find(dep);
            if (x.pending === marker) delete x.pending;
          });
          throw err;
        }
        throw Error("UNCERTAIN");
      }
    }
    const batch = lot(snap.dep);
    if (batch.pending) throw Error("UNCERTAIN");
    if (a.op === "cancel")
      return change((dep) => {
        const x = lot(dep);
        if (x.po || x.actual) throw Error("LOCKED");
        x.cancelled = true;
      });
    if (a.op === "buy") {
      if (batch.po || !canBuy) throw Error("LOCKED");
      const spec = a.spec;
      async function buy(send: () => Promise<{ buy: string }>) {
        await change((dep, b, d) => {
          if (automated) {
            const x = lane(dep),
              approval = x.approval;
            if (
              !approval ||
              !b.poll ||
              b.poll.subject !== s.actor.subject ||
              approval.grant !== grant ||
              approval.subject !== s.actor.subject ||
              approval.issuer !== s.actor.issuer ||
              approval.expires <= Date.now() ||
              approval.remaining < batch.qty ||
              approval.spec !== spec ||
              !batch.planned ||
              !x.checked ||
              Date.now() - x.checked > 900000 ||
              x.error ||
              (live && approval.version !== active(d, "sourcing").version)
            )
              throw Error("LOCKED");
            approval.remaining -= batch.qty;
            if (approval.remaining < x.moq) delete x.approval;
          }
          lot(dep).pending = "采购提交中";
        });
        let po: string | undefined;
        try {
          po = (await send()).buy;
        } catch {}
        await finish((dep) => {
          const x = lot(dep);
          x.po = po;
          x.pending = po ? undefined : "采购待核实";
        });
        if (!po) throw Error("UNCERTAIN");
        return { ok: true };
      }
      if (!live)
        return buy(async () => ({ buy: "PO-" + batch.id.slice(0, 8) }));
      return external(s, "sourcing", (cfg) =>
        buy(
          purchaseRequest(
            cfg,
            { offerId: l.offer, spec: a.spec, purchaseQty: batch.qty },
            options.warehouse!,
          ),
        ),
      );
    }
    if (a.op === "collect")
      return change((dep) => {
        const x = lot(dep);
        if (x.actual || (x.po && x.po !== a.po) || a.actual > x.qty)
          throw Error("STOCK");
        if (
          dep.lanes.some((v) =>
            v.batches.some(
              (y) => y.id !== x.id && (y.carton === a.carton || y.po === a.po),
            ),
          )
        )
          throw Error("DUPLICATE");
        Object.assign(x, {
          po: a.po,
          domestic: a.domestic,
          actual: a.actual,
          carton: a.carton,
        });
      });
    if (!batch.actual) throw Error("LOCKED");
    if (a.op === "depart") {
      const freightForm = batch.freight;
      if (
        freightForm &&
        (a.mode !== freightForm.form.mode ||
          a.eta !== freightForm.form.eta ||
          !freightForm.booking ||
          (freightForm.plan &&
            (!freightForm.shipped || a.inbound !== freightForm.inbound)))
      )
        throw Error("LOCKED");
      if (
        batch.tracking ||
        (a.create && a.inbound) ||
        (a.create && (l.kind !== "ShipBob" || !canWriteWarehouse)) ||
        (live && !a.create && !a.inbound)
      )
        throw Error("LOCKED");
      if (
        snap.dep.lanes.some((v) =>
          v.batches.some(
            (y) =>
              y.tracking === a.tracking ||
              (v.kind === l.kind &&
                a.inbound &&
                y.inbound === a.inbound &&
                v.goods === l.goods),
          ),
        )
      )
        throw Error("DUPLICATE");
      if (live && a.create) await verifyProduct();
      const payload = a.create
        ? wh.wro(l, batch, a.tracking, a.eta)
        : undefined;
      await change((dep) =>
        Object.assign(lot(dep), {
          mode: a.mode,
          carrier: a.carrier,
          tracking: a.tracking,
          eta: a.eta,
          pending: "预报提交中",
        }),
      );
      let inbound = a.inbound;
      try {
        if (a.create && live)
          inbound = wh.remoteId(await bob("receiving", payload));
        else if (!live && !inbound) inbound = "SIM-" + batch.id.slice(0, 8);
      } catch {
        inbound = undefined;
      }
      await finish((dep) => {
        const x = lot(dep);
        x.inbound = inbound;
        x.pending = inbound ? undefined : "预报待核实";
      });
      if (!inbound) throw Error("UNCERTAIN");
      return { ok: true };
    }
    if (!batch.inbound || !batch.tracking) throw Error("LOCKED");
    if (a.op === "trace") {
      const state = live
        ? await external(s, "shippo", (cfg) =>
            track(cfg.secret, {
              carrier: z
                .string()
                .regex(/^[a-z0-9_]+$/)
                .parse(batch.carrier),
              tracking: z
                .string()
                .regex(/^[A-Za-z0-9-]+$/)
                .parse(batch.tracking),
            }),
          )
        : batch.trace
          ? "DELIVERED"
          : "TRANSIT";
      return change((dep) => {
        lot(dep).trace = state;
      });
    }
    if (a.op === "receive") {
      if (live) throw Error("LOCKED");
      return change((dep) =>
        wh.receive(lane(dep), lot(dep), a.good, a.bad, a.close, true),
      );
    }
    if (!live || snap.dep.out.some((o) => o.lane === l.id && !o.remote))
      throw Error("LOCKED");
    const data =
      l.kind === "FBT"
        ? await tik(s, a.target, grant, "/fbt/202602/inbound_orders", {
            order_ids: batch.inbound,
            include_carton_details: "true",
          })
        : await bob("receiving/" + batch.inbound);
    const { good, bad } = wh.inboundCounts(l, batch, data);
    const values = await stock();
    return change((dep) => {
      const x = lane(dep);
      const received = wh.receiptDate(l, batch, data);
      wh.receive(
        x,
        lot(dep),
        good,
        bad,
        l.kind === "ShipBob" || !!received,
        false,
        received,
      );
      Object.assign(x, values, { checked: Date.now(), error: undefined });
      wh.restock(x);
    });
  }
  async function syncDepot(s: Scope) {
    const view = await warehouse(s);
    for (const lane of view.lanes
      .slice()
      .sort((a, b) => (a.checked ?? 0) - (b.checked ?? 0))
      .slice(0, 5)) {
      try {
        const current = await warehouse(s);
        if (current.target !== view.target || !current.poll) return;
        if (live && options.gateway) {
          const next = lane.batches
            .filter(
              (x) =>
                x.freight?.gatewayBooking &&
                !x.pending &&
                !x.closed &&
                (!x.freight.release ||
                  (x.freight.request && !x.freight.appointment)),
            )
            .sort(
              (a, b) =>
                (a.freight?.lastCheck ?? 0) - (b.freight?.lastCheck ?? 0),
            )[0];
          if (next) {
            try {
              await storehouse(s, {
                op: "freight",
                target: view.target,
                rev: current.rev,
                lane: lane.id,
                batch: next.id,
                task: { action: "status" },
              });
            } catch {
              await access(
                s,
                "owner",
                (d) => {
                  const currentBook = book(d);
                  if (currentBook.target !== view.target) return;
                  const row = currentBook.depot?.lanes
                    .find((x) => x.id === lane.id)
                    ?.batches.find((x) => x.id === next.id);
                  if (
                    row?.freight &&
                    !row.pending &&
                    currentBook.depot?.rev === current.rev
                  ) {
                    row.issue = "头程回执同步失败，请核对网关和订舱号";
                    row.freight.lastCheck = Date.now();
                    currentBook.depot.rev++;
                  }
                },
                "warehouse.freight.error",
              );
            }
          }
        }
        if (live)
          for (const out of current.out
            .filter((o) => o.lane === lane.id && o.remote && !o.tracking)
            .slice(0, 3)) {
            const fresh = await warehouse(s);
            const order = fresh.orders.find((o) => o.id === out.order);
            if (order)
              await storehouse(s, {
                op: "refresh",
                target: view.target,
                lane: lane.id,
                order: order.id,
                orderRev: order.rev,
                rev: fresh.rev,
              });
          }
        await storehouse(s, {
          op: "sync",
          target: view.target,
          lane: lane.id,
          rev: (await warehouse(s)).rev,
        });
        const refreshed = await warehouse(s);
        const updated = refreshed.lanes.find((v) => v.id === lane.id);
        const batch = updated?.batches.find(
          (x) => x.planned && !x.po && !x.pending && !x.cancelled && !x.closed,
        );
        const approval = updated?.approval;
        if (
          updated &&
          batch &&
          approval &&
          approval.expires > Date.now() &&
          approval.remaining >= batch.qty &&
          !updated.batches.some((x) => x.pending) &&
          balance(updated).projected - batch.qty <= updated.rule.minimum
        ) {
          await storehouse(
            s,
            {
              op: "buy",
              spec: approval.spec,
              target: view.target,
              lane: lane.id,
              batch: batch.id,
              rev: refreshed.rev,
            },
            true,
          );
        }
      } catch {
        await access(
          s,
          "owner",
          (d) => {
            const dep = book(d).depot,
              x = dep?.lanes.find((v) => v.id === lane.id);
            if (x && dep) {
              x.error = "仓库任务失败，请核对映射和授权";
              dep.rev++;
            }
          },
          "warehouse.error",
        );
      }
    }
  }
  async function tick(now = Date.now()) {
    if (busy) return;
    busy = true;
    try {
      const pending = await db.pendingListings(namespace, now);
      for (const job of pending) {
        const { org, shop, subject, issuer, id } = job;
        try {
          await dispatch(
            { actor: { subject, issuer }, org, shop, session: "" },
            id,
            now,
          );
        } catch {
          console.warn("Listing job could not run", id);
        }
      }
      await pollOrders(now);
      for (const job of await db.pendingJourneys(namespace, now)) {
        const { subject, issuer, org, shop, target, id } = job;
        try {
          await runJourney(
            { actor: { subject, issuer }, org, shop, session: "" },
            target,
            id,
            now,
          );
        } catch {
          console.warn("物流任务未执行，检查授权或任务状态");
        }
      }
    } finally {
      busy = false;
    }
  }
  return {
    warehouse,
    storehouse,
    logistics,
    transport,
    operations,
    operate,
    board,
    fulfill,
    picture,
    sourcing: async (s: Scope, keyword: string) => {
      if (!live) throw Error("CONFIG");
      return external(s, "sourcing", async (cfg, v) => {
        const hits = await search1688(cfg, keyword);
        return access(s, "operate", (d) => {
          if (active(d, "sourcing").version !== v) throw Error("STALE");
          return hits;
        });
      });
    },
    catalog,
    listing,
    tick,
    summary,
    perform,
    callback,
    rows: (s: Scope) => access(s, "read", (d) => d.rows),
  };
}
