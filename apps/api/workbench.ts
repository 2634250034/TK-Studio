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
) {
  const box = master && vault(master);
  const pending = new Map<string, Pending>();
  const running = new Set<string>();
  const today = () => new Date().toISOString().slice(0, 10);
  const namespace = live ? "live" : "demo";
  function access<T>(
    s: Scope,
    permission: "owner" | "operate" | "read",
    fn: (d: State, role: Role) => T,
    event?: string,
  ) {
    return db.scoped(s.actor, s.org, s.shop, async (q, _, role) => {
      if (role !== "owner" && (permission === "owner" || role !== "operator"))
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
        rows: b.rows.map((x) => ({ ...x, block: block(x, stock) })),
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
    const state = live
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
    } finally {
      busy = false;
    }
  }
  return {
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
