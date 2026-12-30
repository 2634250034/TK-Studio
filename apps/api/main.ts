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
import { database, demo, type Actor } from "../../packages/db/index.ts";
import { line } from "../../packages/domain/index.ts";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { loadEnvFile, env } from "node:process";
import { existsSync } from "node:fs";
if (existsSync(".env")) loadEnvFile(".env");
const mode = z.enum(["demo", "oidc"]).parse(env.AUTH_MODE ?? "demo");
if (env.NODE_ENV === "production") throw Error("Development entry only");
const base = "http://127.0.0.1:43127";
const callback = base + "/api/callback";
const provider =
  mode === "oidc"
    ? await oidc.discovery(
        new URL(z.url().parse(env.OIDC_ISSUER)),
        z.string().min(1).parse(env.OIDC_CLIENT_ID),
        z.string().min(1).parse(env.OIDC_CLIENT_SECRET),
      )
    : null;
if (provider && !env.DATABASE_URL) throw Error("Set DATABASE_URL for OIDC");
await mkdir(".local", { recursive: true });
const db = await database({
  url: env.DATABASE_URL,
  dir: ".local/data",
  seed: !provider,
});
const studio = workbench(
  db,
  !!provider,
  provider && env.TK_MASTER_KEY
    ? Buffer.from(env.TK_MASTER_KEY, "base64")
    : undefined,
  env.TK_ENABLE_LIVE_PUBLISH === "true",
  env.TK_ENABLE_LIVE_SHIP === "true",
  {
    fbtWrite: env.TK_ENABLE_FBT_INBOUND === "true",
    gateway: env.TK_4PX_GATEWAY,
    autoSettlement:env.TK_AUTO_SETTLEMENT==="true",
    usWrite: env.TK_ENABLE_US_WAREHOUSE === "true",
    direct: env.TK_ENABLE_DIRECT === "true",
    routes: z
      .record(z.string(), z.string())
      .parse(JSON.parse(env.TK_DIRECT_ROUTES || "{}")),
    dhl: env.TK_DHL_ACCOUNTS,
    buy: env.TK_ENABLE_PURCHASE === "true",
    label: env.TK_ENABLE_LABEL === "true",
    warehouse: env.TK_1688_WAREHOUSE,
  },
);
function scope(req: any, p: any) {
  return { actor: actor(req), session: key(req), org: p.org, shop: p.shop };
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
const sessions = new Map<
  string,
  { actor?: Actor; expiry: number; verifier?: string; state?: string }
>();
setInterval(() => {
  for (const [key, value] of sessions)
    if (value.expiry <= Date.now()) sessions.delete(key);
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
function actor(req: any) {
  if (!provider) return demo;
  const s = sessions.get(key(req));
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
  @Get("login") async login(@Res() res: any) {
    if (!provider) return res.redirect("/");
    const verifier = oidc.randomPKCECodeVerifier(),
      state = oidc.randomState();
    sessions.set(issue(res), { verifier, state, expiry: Date.now() + 300000 });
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
    const s = sessions.get(key(req));
    sessions.delete(key(req));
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
    sessions.set(issue(res), {
      actor: { issuer: claims.iss, subject: claims.sub },
      expiry: Math.min(Date.now() + 3600000, claims.exp * 1000),
    });
    return res.redirect("/");
  }
  @Post("logout") logout(@Req() req: any) {
    sessions.delete(key(req));
    return { ok: true };
  }
  @Get("shops") async shops(@Req() req: any) {
    return { mode, shops: await db.list(actor(req)) };
  }
  @Post(":org/:shop/sourcing") sourcing(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = z
      .object({ keyword: z.string().trim().min(1).max(80) })
      .safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.sourcing(scope(req, p), x.data.keyword));
  }
  @Get(":org/:shop/warehouse") warehouse(@Req() req: any, @Param() p: any) {
    return handle(studio.warehouse(scope(req, p)));
  }
  @Post(":org/:shop/warehouse") storehouse(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = warehouseAction.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.storehouse(scope(req, p), x.data));
  }
  @Get(":org/:shop/logistics") logistics(@Req() req: any, @Param() p: any) {
    return handle(studio.logistics(scope(req, p)));
  }
  @Post(":org/:shop/logistics") transport(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = dispatchAction.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.transport(scope(req, p), x.data));
  }
  @Get(":org/:shop/operations") operations(@Req() req: any, @Param() p: any) {
    return handle(studio.operations(scope(req, p)));
  }
  @Post(":org/:shop/operations") async operate(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = operation.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    await handle(studio.operate(scope(req, p), x.data));
    return { ok: true };
  }
  @Get(":org/:shop/fulfillment") fulfillmentView(
    @Req() req: any,
    @Param() p: any,
  ) {
    return handle(studio.board(scope(req, p)));
  }
  @Post(":org/:shop/fulfillment") freight(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = freight.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.fulfill(scope(req, p), x.data));
  }
  @Post(":org/:shop/photo") picture(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = photo.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.picture(scope(req, p), x.data));
  }
  @Get(":org/:shop/catalog") catalog(@Req() req: any, @Param() p: any) {
    return handle(studio.catalog(scope(req, p)));
  }
  @Post(":org/:shop/catalog") listing(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const x = command.safeParse(body);
    if (!x.success) throw new HttpException("INVALID", 400);
    return handle(studio.listing(scope(req, p), x.data));
  }
  @Get(":org/:shop/summary") summary(@Req() req: any, @Param() p: any) {
    return handle(studio.summary(scope(req, p)));
  }
  @Get(":org/:shop/candidates") candidates(@Req() req: any, @Param() p: any) {
    return handle(studio.rows(scope(req, p)));
  }
  @Post(":org/:shop/action") execute(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const parsed = action.safeParse(body);
    if (!parsed.success) throw new HttpException("INVALID", 400);
    return handle(studio.perform(scope(req, p), parsed.data));
  }
  @Get("tiktok/callback") async seller(@Req() req: any, @Res() res: any) {
    res.header("Referrer-Policy", "no-referrer");
    try {
      const s = await studio.callback(
        actor(req),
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
  @Get(":org/:shop/orders") orders(@Req() req: any, @Param() p: any) {
    return checked(db.read(actor(req), p.org, p.shop));
  }
  @Post(":org/:shop/import") upload(
    @Req() req: any,
    @Param() p: any,
    @Body() body: unknown,
  ) {
    const user = actor(req);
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
  res.header("Cache-Control", "no-store");
  if (
    req.headers.host !== "127.0.0.1:43127" ||
    (req.method === "POST" && req.headers.origin !== base)
  )
    return res.code(403).send();
});
const api = await NestFactory.create(App, adapter, { logger: ["error"] });
await api.listen(43128, "127.0.0.1");
const web = await createServer({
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
await web.listen();
web.printUrls();
const timer = setInterval(
  () =>
    studio.tick().catch(() => console.warn("Listing scheduler unavailable")),
  5000,
);
async function shutdown() {
  clearInterval(timer);
  await web.close();
  await api.close();
  await db.close();
  process.exit();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
