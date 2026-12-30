import {
  adSpendInput,
  allocateAdSpend,
  ruleInputSchema,
  simulateRule,
} from "../../packages/domain/growth.ts";
import { warehouseAction } from "../../packages/domain/warehouse.ts";
import { dispatchAction } from "../../packages/domain/dispatch.ts";
import { operation } from "../../packages/domain/operations.ts";
import { freight, photo } from "../../packages/domain/fulfillment.ts";
import { command } from "../../packages/domain/listing.ts";
import "reflect-metadata";
import { workbench } from "./workbench.ts";
import { action } from "../../packages/domain/workbench.ts";
import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Req,
  Res,
  HttpException,
  Module,
} from "@nestjs/common";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { NestFactory } from "@nestjs/core";
import { z } from "zod";
import { parse } from "csv-parse/sync";
import { randomUUID } from "node:crypto";
import * as oidc from "openid-client";
import { demo, type Actor } from "../../packages/db/index.ts";
import { line } from "../../packages/domain/index.ts";
import { createServer } from "vite";
import { env } from "node:process";
import { createStudioRuntime, loadStudioEnv } from "./bootstrap.ts";
import { verifyWebhookSignature } from "./webhooks.ts";
import { runWorkerCycle } from "../worker/main.ts";
import { formatPrometheusMetrics, logEvent } from "./observability.ts";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
loadStudioEnv();
const mode = z.enum(["demo", "oidc"]).parse(env.AUTH_MODE ?? "demo");
const serveStatic = env.TK_SERVE_STATIC === "true";
if (env.NODE_ENV === "production" && (!serveStatic || mode !== "oidc"))
  throw Error("Production requires TK_SERVE_STATIC=true and AUTH_MODE=oidc");
const base = env.TK_PUBLIC_ORIGIN || "http://127.0.0.1:43127";
const allowedHost = new URL(base).host;
const callback = base + "/api/callback";
const startedAt = Date.now();
let requestsTotal = 0;
let errorsTotal = 0;
const provider =
  mode === "oidc"
    ? await oidc.discovery(
        new URL(z.url().parse(env.OIDC_ISSUER)),
        z.string().min(1).parse(env.OIDC_CLIENT_ID),
        z.string().min(1).parse(env.OIDC_CLIENT_SECRET),
      )
    : null;
if (provider && !env.DATABASE_URL) throw Error("Set DATABASE_URL for OIDC");
const { db, studio } = await createStudioRuntime({
  live: !!provider,
  seed: !provider,
});
async function scope(req: any, p: any) {
  return { actor: await actor(req), session: key(req), org: p.org, shop: p.shop };
}
async function handle<T>(promise: Promise<T>) {
  try {
    return await promise;
  } catch (e) {
    const code = e instanceof Error ? e.message : "";
    if (code === "FORBIDDEN") throw new HttpException("FORBIDDEN", 403);
    if (
      [
        "BUSY",
        "WINDOW","PLACEMENT",
        "CARRIER",
        "STOCK",
        "ROUTE",
        "CUSTOMS",
        "ADDRESS",
        "RATE",
        "UNCERTAIN",
        "KEY",
        "LIMIT",
        "STALE",
        "CONFIG",
        "MISSING",
        "SHOP_MISMATCH",
        "BAD_OFFER",
        "REVIEW",
        "DUPLICATE",
        "LOCKED",
        "BIND",
        "TIME",
        "FULL",
      ].includes(code)
    )
      throw new HttpException(code, 422);
    throw new HttpException("PROVIDER", 502);
  }
}
setInterval(() => {
  db.sessions.prune().catch(() => {});
}, 60000).unref();
function key(req: any) {
  return req.headers.cookie?.match(/(?:^|; *)tk_sid=([a-f0-9-]+)/)?.[1] ?? "";
}
function issue(res: any) {
  const id = randomUUID();
  res.header(
    "Set-Cookie",
    "tk_sid=" + id + "; HttpOnly; SameSite=Lax; Path=/api",
  );
  return id;
}
async function actor(req: any): Promise<Actor> {
  if (!provider) return demo;
  const s = await db.sessions.get(key(req));
  if (!s?.actor || s.expiry < Date.now()) throw new HttpException("LOGIN", 401);
  return s.actor;
}
function checked<T>(task: Promise<T>) {
  return task.catch((e) => {
    if (e.message === "FORBIDDEN" || e.message === "CONFLICT")
      throw new HttpException(e.message, e.message === "CONFLICT" ? 409 : 403);
    throw e;
  });
}
@Controller("api")
class Api {
  @Get("health") async health() {
    const migrations = await db.appliedMigrations();
    return {
      ok: true,
      mode,
      embeddedWorker: env.TK_EMBEDDED_WORKER !== "false",
      migrations: migrations.map((m) => m.name),
    };
  }
  @Get("metrics") async metrics(@Res() res: any) {
    const [migrations, jobsByState] = await Promise.all([
      db.appliedMigrations(),
      db.jobs.countsByState(),
    ]);
    const body = formatPrometheusMetrics({
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      requestsTotal,
      errorsTotal,
      migrationsApplied: migrations.length,
      jobsByState,
    });
    res.header("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    return res.send(body);
  }
  @Post("webhooks/tiktok") async tiktokWebhook(@Req() req: any, @Body() body: unknown) {
    const secret = env.TK_WEBHOOK_SECRET;
    const sig = req.headers["x-tts-signature"] ?? req.headers["x-tk-signature"];
    const raw =
      typeof req.rawBody === "string" ? req.rawBody : JSON.stringify(body ?? {});
    if (!verifyWebhookSignature(raw, typeof sig === "string" ? sig : undefined, secret)) {
      throw new HttpException("INVALID_SIGNATURE", 401);
    }
    const parsed = z
      .object({
        event_id: z.string().min(1).max(128).optional(),
        tts_notification_id: z.string().min(1).max(128).optional(),
        type: z.union([z.string(), z.number()]).optional(),
        shop_id: z.string().max(128).optional(),
        org: z.string().max(64).optional(),
        shop: z.string().max(64).optional(),
      })
      .passthrough()
      .safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    const eventKey =
      parsed.data.event_id ??
      parsed.data.tts_notification_id ??
      randomUUID();
    const rec = await db.inbox.receive({
      provider: "tiktok",
      eventKey,
      org: parsed.data.org,
      shop: parsed.data.shop ?? parsed.data.shop_id,
      payload: parsed.data as Record<string, unknown>,
    });
    if (!rec.duplicate) {
      await db.jobs.enqueue({
        org: parsed.data.org ?? "unknown",
        shop: parsed.data.shop ?? parsed.data.shop_id ?? "unknown",
        kind: "webhook.tiktok",
        dedupeKey: eventKey,
        payload: { inboxId: rec.id, eventKey, type: parsed.data.type ?? null },
      });
    }
    return { ok: true, duplicate: rec.duplicate };
  }
  @Get("login") async login(@Res() res: any) {
    if (!provider) return res.redirect("/");
    const verifier = oidc.randomPKCECodeVerifier(),
      state = oidc.randomState();
    await db.sessions.create({
      id: issue(res),
      verifier,
      state,
      expiry: Date.now() + 300000,
    });
    return res.redirect(
      oidc.buildAuthorizationUrl(provider, {
        response_type: "code",
        redirect_uri: callback,
        scope: "openid",
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: "S256",
        state,
      }).href,
    );
  }
  @Get("callback") async callback(@Req() req: any, @Res() res: any) {
    const s = await db.sessions.consumeAuth(key(req));
    if (!provider || !s?.verifier || !s.state || s.expiry < Date.now())
      throw new HttpException("INVALID", 400);
    const tokens = await oidc.authorizationCodeGrant(
      provider,
      new URL(req.url, base),
      {
        expectedState: s.state,
        pkceCodeVerifier: s.verifier,
        idTokenExpected: true,
      },
    );
    const claims = tokens.claims()!;
    await db.sessions.create({
      id: issue(res),
      actor: { issuer: claims.iss, subject: claims.sub },
      expiry: Math.min(Date.now() + 3600000, claims.exp * 1000),
    });
    return res.redirect("/");
  }
  @Post("logout") async logout(@Req() req: any) {
    await db.sessions.revoke(key(req));
    return { ok: true };
  }
  @Get("shops") async shops(@Req() req: any) {
    return { mode, shops: await db.list(await actor(req)) };
  }
  @Get("overview") async overview(@Req() req: any) {
    const days = Math.min(90, Math.max(7, Number(req.query?.days) || 28));
    return checked(db.overview(await actor(req), db.list, days));
  }
  @Get(":org/:shop/ads") async listAds(@Req() req: any, @Param() p: any) {
    const user = await actor(req);
    const [orders, ads] = await Promise.all([
      checked(db.read(user, p.org, p.shop)),
      checked(db.ads.list(user, p.org, p.shop)),
    ]);
    return {
      rows: ads,
      allocation: allocateAdSpend(orders, ads),
    };
  }
  @Post(":org/:shop/ads/import") async importAds(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const user = await actor(req);
    const parsed = z
      .union([
        z.object({ rows: z.array(adSpendInput).min(1).max(500) }),
        z.object({ csv: z.string().min(1).max(300_000) }),
      ])
      .safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    let rows;
    if ("rows" in parsed.data) {
      rows = parsed.data.rows;
    } else {
      try {
        const fields = ["report_date", "campaign", "sku", "spend_cents", "gmv_cents"];
        const raw: string[][] = parse(parsed.data.csv, {
          bom: true,
          skip_empty_lines: true,
          trim: true,
        });
        if (raw.shift()?.join("|") !== fields.join("|") || !raw.length || raw.length > 500)
          throw Error();
        rows = raw.map((r) =>
          adSpendInput.parse({
            reportDate: r[0],
            campaign: r[1],
            sku: r[2] ?? "",
            spendCents: Number(r[3]),
            gmvCents: r[4] ? Number(r[4]) : 0,
          }),
        );
      } catch {
        throw new HttpException("INVALID_CSV", 400);
      }
    }
    return checked(
      db.ads.importRows(
        user,
        p.org,
        p.shop,
        rows,
        "csv" in parsed.data ? "csv" : "manual",
      ),
    );
  }
  @Post(":org/:shop/ads/:id/delete") async deleteAd(
    @Req() req: any,
    @Param() p: any,
  ) {
    const ok = await checked(db.ads.remove(await actor(req), p.org, p.shop, p.id));
    return { ok };
  }
  @Get(":org/:shop/rules") async listRules(@Req() req: any, @Param() p: any) {
    return checked(db.rules.list(await actor(req), p.org, p.shop));
  }
  @Post(":org/:shop/rules") async saveRule(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = ruleInputSchema.safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    return checked(db.rules.save(await actor(req), p.org, p.shop, parsed.data));
  }
  @Post(":org/:shop/rules/:id/toggle") async toggleRule(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    const ok = await checked(
      db.rules.toggle(await actor(req), p.org, p.shop, p.id, parsed.data.enabled),
    );
    return { ok };
  }
  @Post(":org/:shop/rules/:id/delete") async deleteRule(
    @Req() req: any,
    @Param() p: any,
  ) {
    const ok = await checked(
      db.rules.remove(await actor(req), p.org, p.shop, p.id),
    );
    return { ok };
  }
  @Post(":org/:shop/rules/:id/simulate") async simulateRuleEndpoint(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const user = await actor(req);
    const execute = Boolean((body as any)?.execute);
    const [rules, orders] = await Promise.all([
      checked(db.rules.list(user, p.org, p.shop)),
      checked(db.read(user, p.org, p.shop)),
    ]);
    const rule = rules.find((r) => r.id === p.id);
    if (!rule) throw new HttpException("MISSING", 404);
    const sim = simulateRule(rule, orders, 28);
    let alert = null;
    if (execute && sim.matched) {
      await checked(db.rules.markRun(user, p.org, p.shop, rule.id));
      alert = await checked(
        db.alerts.raise(user, p.org, p.shop, {
          severity: rule.trigger === "refund_spike" ? "critical" : "warn",
          category: "rule:" + rule.trigger,
          title: `规则命中 · ${rule.name}`,
          reason: sim.summary,
          targetRef: rule.id,
        }),
      );
    }
    return { rule, simulation: sim, alert };
  }
  @Get(":org/:shop/alerts") async alerts(@Req() req: any, @Param() p: any) {
    return checked(
      db.alerts.list(await actor(req), p.org, p.shop, req.query?.all === "true"),
    );
  }
  @Post(":org/:shop/alerts") async raiseAlert(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = z
      .object({
        severity: z.enum(["info", "warn", "critical"]),
        category: z.string().min(1).max(64),
        title: z.string().min(1).max(160),
        reason: z.string().min(1).max(500),
        targetRef: z.string().max(128).optional(),
      })
      .safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    return checked(db.alerts.raise(await actor(req), p.org, p.shop, parsed.data));
  }
  @Post(":org/:shop/alerts/:id/resolve") async resolveAlert(
    @Req() req: any,
    @Param() p: any,
  ) {
    const ok = await checked(
      db.alerts.resolve(await actor(req), p.org, p.shop, p.id),
    );
    return { ok };
  }
  @Get(":org/:shop/jobs") async listJobs(@Req() req: any, @Param() p: any) {
    const user = await actor(req);
    await checked(db.scoped(user, p.org, p.shop, async () => true));
    return db.jobs.list(p.org, p.shop, 50);
  }
  @Get(":org/:shop/agent/threads") async agentThreads(
    @Req() req: any,
    @Param() p: any,
  ) {
    return checked(db.agent.threads.list(await actor(req), p.org, p.shop));
  }
  @Post(":org/:shop/agent/threads") async createAgentThread(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = z
      .object({ title: z.string().trim().min(1).max(80) })
      .safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    return checked(
      db.agent.threads.create(await actor(req), p.org, p.shop, parsed.data.title),
    );
  }
  @Get(":org/:shop/agent/threads/:id/messages") async agentMessages(
    @Req() req: any,
    @Param() p: any,
  ) {
    return checked(
      db.agent.threads.messages(await actor(req), p.org, p.shop, p.id),
    );
  }
  @Post(":org/:shop/agent/runs") async startAgentRun(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = z
      .object({
        threadId: z.string().min(1).max(64).optional(),
        prompt: z.string().trim().min(1).max(1000),
      })
      .safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    return checked(
      db.agent.runs.start(await actor(req), p.org, p.shop, parsed.data),
    );
  }
  @Get(":org/:shop/agent/runs/:id") async getAgentRun(
    @Req() req: any,
    @Param() p: any,
  ) {
    return handle(db.agent.runs.get(await actor(req), p.org, p.shop, p.id));
  }
  @Get(":org/:shop/agent/runs/:id/events") async streamAgentRunEvents(
    @Req() req: any,
    @Param() p: any,
    @Res() res: any,
  ) {
    const user = await actor(req);
    const lastId = Number(
      req.headers["last-event-id"] ?? req.query?.afterSeq ?? 0,
    );
    const afterSeq = Number.isFinite(lastId) && lastId > 0 ? lastId : 0;
    const data = await handle(
      db.agent.runs.eventsAfter(user, p.org, p.shop, p.id, afterSeq),
    );
    const lines = data.events
      .map(
        (ev) =>
          `id: ${ev.seq}\nevent: ${ev.kind}\ndata: ${JSON.stringify(ev)}\n\n`,
      )
      .join("");
    res.header("Content-Type", "text/event-stream; charset=utf-8");
    res.header("Cache-Control", "no-store");
    return res.send(lines);
  }
  @Post(":org/:shop/agent/tool-calls/:callId/decision") async decideToolCall(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = z
      .object({
        decision: z.enum(["approve", "reject"]),
        argsDigest: z.string().min(10).max(128),
      })
      .safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    return handle(
      db.agent.runs.decideTool(
        await actor(req),
        p.org,
        p.shop,
        p.callId,
        parsed.data,
      ),
    );
  }
  @Post(":org/:shop/agent/runs/:id/cancel") async cancelAgentRun(
    @Req() req: any,
    @Param() p: any,
  ) {
    const ok = await checked(
      db.agent.runs.cancel(await actor(req), p.org, p.shop, p.id),
    );
    return { ok };
  }
  @Get(":org/:shop/workflows") async listWorkflows(
    @Req() req: any,
    @Param() p: any,
  ) {
    return checked(db.agent.workflows.list(await actor(req), p.org, p.shop));
  }
  @Post(":org/:shop/workflows") async saveWorkflow(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = z
      .object({
        workflowId: z.string().min(1).max(64).optional(),
        name: z.string().trim().min(1).max(80),
        graph: z.unknown(),
      })
      .safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    try {
      return await checked(
        db.agent.workflows.saveVersion(
          await actor(req),
          p.org,
          p.shop,
          parsed.data,
        ),
      );
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      if (m.startsWith("CYCLE_DETECTED") || m.startsWith("DUPLICATE_NODE") || m.startsWith("INVALID_EDGE"))
        throw new HttpException(m, 422);
      throw e;
    }
  }
  @Post(":org/:shop/workflows/simulate") async simulateWorkflow(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = z
      .object({
        workflowId: z.string().min(1).max(64).optional(),
        graph: z.unknown().optional(),
      })
      .safeParse(body ?? {});
    if (!parsed.success) throw new HttpException("INVALID", 400);
    try {
      return await handle(
        db.agent.workflows.simulate(
          await actor(req),
          p.org,
          p.shop,
          parsed.data,
        ),
      );
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      if (m.startsWith("CYCLE_DETECTED") || m.startsWith("DUPLICATE_NODE") || m.startsWith("INVALID_EDGE"))
        throw new HttpException(m, 422);
      throw e;
    }
  }
  @Post(":org/:shop/sourcing") async sourcing(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = z
      .object({ keyword: z.string().trim().min(1).max(80) })
      .safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.sourcing(await scope(req, p), x.data.keyword));
  }
  @Get(":org/:shop/warehouse") async warehouse(@Req() req: any, @Param() p: any) {
    return handle(studio.warehouse(await scope(req, p)));
  }
  @Post(":org/:shop/warehouse") async storehouse(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = warehouseAction.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.storehouse(await scope(req, p), x.data));
  }
  @Get(":org/:shop/logistics") async logistics(@Req() req: any, @Param() p: any) {
    return handle(studio.logistics(await scope(req, p)));
  }
  @Post(":org/:shop/logistics") async transport(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = dispatchAction.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.transport(await scope(req, p), x.data));
  }
  @Get(":org/:shop/operations") async operations(@Req() req: any, @Param() p: any) {
    return handle(studio.operations(await scope(req, p)));
  }
  @Post(":org/:shop/operations") async operate(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = operation.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    await handle(studio.operate(await scope(req, p), x.data));
    return { ok: true };
  }
  @Get(":org/:shop/fulfillment") async fulfillmentView(
    @Req() req: any,
    @Param() p: any,
  ) {
    return handle(studio.board(await scope(req, p)));
  }
  @Post(":org/:shop/fulfillment") async freight(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = freight.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.fulfill(await scope(req, p), x.data));
  }
  @Post(":org/:shop/photo") async picture(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = photo.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.picture(await scope(req, p), x.data));
  }
  @Get(":org/:shop/catalog") async catalog(@Req() req: any, @Param() p: any) {
    return handle(studio.catalog(await scope(req, p)));
  }
  @Post(":org/:shop/catalog") async listing(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = command.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.listing(await scope(req, p), x.data));
  }
  @Get(":org/:shop/summary") async summary(@Req() req: any, @Param() p: any) {
    return handle(studio.summary(await scope(req, p)));
  }
  @Get(":org/:shop/candidates") async candidates(@Req() req: any, @Param() p: any) {
    return handle(studio.rows(await scope(req, p)));
  }
  @Post(":org/:shop/action") async execute(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = action.safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    return handle(studio.perform(await scope(req, p), parsed.data));
  }
  @Get("tiktok/callback") async seller(@Req() req: any, @Res() res: any) {
    res.header("Referrer-Policy", "no-referrer");
    try {
      const s = await studio.callback(
        await actor(req),
        key(req),
        req.query.state,
        req.query.code,
      );
      return res.redirect(
        "/?linked=ok&shop=" + encodeURIComponent(s.org + "/" + s.shop),
      );
    } catch {
      return res.redirect("/?linked=failed");
    }
  }
  @Get(":org/:shop/orders") async orders(@Req() req: any, @Param() p: any) {
    return checked(db.read(await actor(req), p.org, p.shop));
  }
  @Post(":org/:shop/import") async upload(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const user = await actor(req);
    const b = z
      .object({ csv: z.string().max(500000), preview: z.boolean() })
      .safeParse(body);
    if (!b.success) throw new HttpException("INVALID", 400);
    let rows;
    try {
      const fields = [
        "id",
        "day",
        "sku",
        "title",
        "channel",
        "paid",
        "net",
        "refund",
        "cost",
      ];
      const raw: string[][] = parse(b.data.csv, {
        bom: true,
        skip_empty_lines: true,
        trim: true,
      });
      if (
        raw.shift()?.join("|") !== fields.join("|") ||
        !raw.length ||
        raw.length > 2000
      )
        throw Error();
      rows = raw.map((r) =>
        line.parse(
          Object.fromEntries(
            fields.map((k, i) => [
              k,
              i < 5
                ? r[i]
                : i === 8 && !r[i]
                  ? null
                  : /^\d+$/.test(r[i])
                    ? Number(r[i])
                    : NaN,
            ]),
          ),
        ),
      );
    } catch {
      throw new HttpException("INVALID_CSV", 400);
    }
    return checked(db.add(user, p.org, p.shop, rows, b.data.preview));
  }
}
@Module({ controllers: [Api] })
class App {}
const adapter = new FastifyAdapter({ bodyLimit: 4200000 });
adapter.getInstance().addHook("onRequest", async (req, res) => {
  requestsTotal++;
  res.header("Cache-Control", "no-store");
  if (
    req.url === "/api/webhooks/tiktok" ||
    req.url === "/api/health" ||
    req.url === "/api/metrics"
  )
    return;
  if (
    req.headers.host !== allowedHost ||
    (req.method === "POST" && req.headers.origin !== base)
  )
    return res.code(403).send();
});
adapter.getInstance().addHook("onResponse", async (_req, res) => {
  if (res.statusCode >= 400) errorsTotal++;
});
if (serveStatic) {
  const distDir = resolve("apps/web/dist");
  const mime: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".csv": "text/csv; charset=utf-8",
    ".json": "application/json",
  };
  adapter.getInstance().setNotFoundHandler(async (req, res) => {
    if (req.url.startsWith("/api/")) return res.code(404).send({ error: "NOT_FOUND" });
    const reqPath = req.url.split("?")[0].replace(/^\/+/, "");
    const candidate = resolve(join(distDir, reqPath || "index.html"));
    const safePath = candidate.startsWith(distDir) ? candidate : join(distDir, "index.html");
    try {
      const content = await readFile(safePath);
      res.header("Content-Type", mime[extname(safePath)] || "application/octet-stream");
      return res.send(content);
    } catch {
      const indexHtml = await readFile(join(distDir, "index.html"));
      res.header("Content-Type", "text/html; charset=utf-8");
      return res.send(indexHtml);
    }
  });
}
const api = await NestFactory.create(App, adapter, { logger: ["error"] });
const listenHost = env.TK_HOST || "127.0.0.1";
const listenPort = Number(env.TK_PORT) || 43128;
await api.listen(listenPort, listenHost);
const web = serveStatic
  ? null
  : await createServer({
      root: "apps/web",
      server: {
        host: "127.0.0.1",
        port: 43127,
        strictPort: true,
        proxy: {
          "/api": { target: "http://127.0.0.1:43128", changeOrigin: false },
        },
        fs: { allow: [process.cwd()] },
      },
    });
if (web) {
  await web.listen();
  web.printUrls();
} else {
  logEvent("info", "api.started", { host: listenHost, port: listenPort, mode, serveStatic });
}
const embeddedWorker = env.TK_EMBEDDED_WORKER !== "false";
const timer = embeddedWorker
  ? setInterval(
      () =>
        runWorkerCycle(db, {
          workerId: "embedded-api",
          handlers: {
            "webhook.tiktok": async (job) => {
              const inboxId = String(job.payload.inboxId ?? "");
              await studio.tick();
              if (inboxId) await db.inbox.markProcessed(inboxId, "PROCESSED");
            },
          },
          onTick: () => studio.tick(),
        }).catch(() => console.warn("Listing scheduler unavailable")),
      5000,
    )
  : null;
async function shutdown() {
  if (timer) clearInterval(timer);
  if (web) await web.close();
  await api.close();
  await db.close();
  process.exit();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
