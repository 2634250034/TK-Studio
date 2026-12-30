import { Fulfillment } from "./fulfillment";
import { Truck } from "lucide-react";
import { useState, useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  getCoreRowModel,
  flexRender,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import { MotionConfig, motion } from "motion/react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Box,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CloudUpload,
  LayoutDashboard,
  Monitor,
  Moon,
  Search,
  Store,
  Sun,
  Calculator,
  LogOut,
} from "lucide-react";
import {
  Area,
  ComposedChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  day,
  totals,
  profit,
  usd,
  forecast,
  type Order,
} from "../../../packages/domain/index";
import { Picker, Sheet } from "./ui";
import "./style.css";
import { Users, KeyRound, Sparkles } from "lucide-react";
import { roles, type Role } from "../../../packages/domain/workbench";
import { CatalogPage } from "./listing";
import { CalendarClock, Files, Factory } from "lucide-react";
import { Center } from "./center";
const afterAuth = new URLSearchParams(location.search);
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
type Shop = { org: string; id: string; name: string; access: Role };
async function api<T>(path: string, payload?: object): Promise<T> {
  const r = await fetch(
    "/api/" + path,
    payload
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      : {},
  );
  if (r.status === 401) {
    qc.clear();
    location.href = "/api/login";
    throw Error("登录中");
  }
  if (
    !r.ok &&
    /\/(summary|candidates|action|catalog|sourcing|photo|fulfillment)$/.test(
      path,
    )
  ) {
    const code = await r.text();
    const errors: Record<string, string> = {
      CARRIER: "承运商名称与 Shippo 代码无法匹配，请核对或在卖家后台处理",
      BAD_OFFER: "报价表格式有误，检查表头、重复规格和数值范围",
      DUPLICATE: "候选、规格、货号或运单重复，请核对",
      LOCKED: "请检查商品或包裹状态、审批与自动化开关",
      REVIEW: "报价、库存、利润或商品资料未通过检查，请打开草稿核对",
      BIND: "请检查发布开关、店铺绑定及令牌有效期",
      TIME: "时间须在未来七天内",
      FORBIDDEN: "当前账号无权执行此操作",
      KEY: "请先配置并启用对应的凭据",
      STALE: "配置已更改，请刷新页面",
      BUSY: "上次请求仍在处理",
      LIMIT: "今日调用次数已用完",
      MISSING: "未找到目标记录",
      CONFIG: "请检查主密钥、应用授权链接及凭据配置",
      FULL: "候选池已达到容量上限",
      INVALID: "请检查输入字段与数值范围",
      SHOP_MISMATCH: "授权未包含目标美区店铺",
    };
    throw Error(
      Object.entries(errors).find(([k]) => code.includes(k))?.[1] ??
        "请求失败，请检查网络、凭据与服务商权限",
    );
  }
  if (!r.ok)
    throw Error(
      r.status === 409
        ? "相同订单号存在不同金额或字段，请核对后再试"
        : r.status === 403
          ? "当前账号没有此店铺的操作权限"
          : "请检查服务或 CSV 表头、日期、金额及渠道",
    );
  return r.json();
}
const pages = [
  "经营概览",
  "商品表现",
  "订单账本",
  "利润试算",
  "AI 选品中心",
  "店铺授权",
  "API Key 管理",
  "成员权限",
  "商品草稿箱",
  "铺货任务",
  "1688 货源",
  "订单履约",
];
const icons = [
  LayoutDashboard,
  Box,
  ClipboardList,
  Calculator,
  Sparkles,
  Store,
  KeyRound,
  Users,
  Files,
  CalendarClock,
  Factory,
  Truck,
];
function App() {
  const [candidate, setCandidate] = useState("");
  const [key, choose] = useState(afterAuth.get("shop") ?? "");
  const [theme, change] = useState(localStorage.theme || "auto");
  const [current, go] = useState(afterAuth.has("linked") ? 5 : 0);
  const { data, error } = useQuery({
    queryKey: ["shops"],
    queryFn: () => api<{ mode: string; shops: Shop[] }>("shops"),
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.theme = theme;
  }, [theme]);
  if (!data)
    return <p className="m-10">{error?.message || "正在读取工作空间…"}</p>;
  const shops = data.shops.map((s) => [s.org + "/" + s.id, s.name]);
  if (!shops.length) return <p className="m-10">当前账号尚未分配店铺。</p>;
  const selected = shops.some((s) => s[0] === key) ? key : shops[0][0];
  const shop = data.shops[shops.findIndex((x) => x[0] === selected)];
  const visible = (i: number) =>
    i < 4 ||
    shop.access === "owner" ||
    ((i === 4 || i >= 8) && shop.access === "operator");
  const page = visible(current) ? current : 0;
  return (
    <div className="shell">
      <aside>
        <div className="brand">
          <b>
            <svg width="21" height="21" viewBox="0 0 24 24">
              <path fill="white" d="M2 4h20l-3 5H5zm7 7h6v10H9z" />
            </svg>
          </b>{" "}
          TK Studio
        </div>
        <Picker
          label="选择店铺"
          value={selected}
          items={shops}
          onChange={(v) => {
            choose(v);
            setCandidate("");
          }}
          icon={<Store size={16} />}
        />
        <nav>
          {[0, 1, 2, 3, 4, 10, 8, 9, 11, 5, 6, 7].map((i) => {
            const p = pages[i];
            if (!visible(i)) return null;
            const Icon = icons[i];
            return (
              <button
                key={p}
                aria-current={page === i ? "page" : undefined}
                onClick={() => go(i)}
              >
                <Icon size={17} />
                {p}
              </button>
            );
          })}
        </nav>
        <div className="mt-auto hidden md:block">
          <small>外观</small>
          <div className="themes">
            {[Sun, Moon, Monitor].map((I, i) => (
              <button
                key={i}
                title={["浅色", "深色", "跟随系统"][i]}
                aria-pressed={theme === ["light", "dark", "auto"][i]}
                onClick={() => change(["light", "dark", "auto"][i])}
              >
                <I size={16} />
              </button>
            ))}
          </div>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="between">
          <div className="flex gap-3">
            <span className="hidden sm:inline">工作台　 /</span>
            {pages[page]}
          </div>
          <div className="flex items-center gap-3">
            <span>{roles[shop.access]}</span>
            <span className="badge">
              {data.mode === "demo" ? "演示工作区" : "文件数据"}
            </span>
            <button
              className="md:hidden"
              aria-label="切换主题"
              onClick={() => change(theme === "dark" ? "light" : "dark")}
            >
              <Moon size={16} />
            </button>
            {data.mode === "oidc" && (
              <button
                aria-label="退出"
                onClick={async () => {
                  await api("logout", {});
                  location.reload();
                }}
              >
                <LogOut size={15} />
              </button>
            )}
          </div>
        </header>
        {page === 11 ? (
          <Fulfillment key={selected} path={selected} api={api} go={go} />
        ) : page >= 8 ? (
          <CatalogPage
            key={selected + page}
            title={pages[page]}
            shop={shop.name}
            page={page}
            path={selected}
            api={api}
            initial={candidate}
            go={go}
          />
        ) : page >= 4 ? (
          <Center
            source={(id) => {
              setCandidate(id);
              go(10);
            }}
            key={selected + ":" + page}
            shop={shop.name}
            path={selected}
            page={page}
            api={api}
            go={go}
            title={pages[page]}
          />
        ) : (
          <Workspace
            key={selected}
            shop={shop}
            path={selected}
            page={page}
            go={go}
          />
        )}
      </div>
    </div>
  );
}
function Workspace({
  shop,
  path,
  page,
  go,
}: {
  shop: Shop;
  path: string;
  page: number;
  go: (i: number) => void;
}) {
  const {
    data: all,
    error,
    refetch,
  } = useQuery({
    queryKey: ["orders", path],
    queryFn: () => api<Order[]>(path + "/orders"),
  });
  const [range, setRange] = useState("28"),
    [selected, pick] = useState<Order>(),
    [upload, open] = useState(false),
    [sku, filter] = useState("");
  const [endDate, setEnd] = useState("");
  if (!all) return <main>{error?.message || "读取账本…"}</main>;
  const end = endDate || all[0]?.day || new Date().toISOString().slice(0, 10),
    n = Number(range),
    start = day(end, 1 - n);
  const rows = all.filter((r) => r.day >= start && r.day <= end),
    prior = all.filter((r) => r.day < start && r.day >= day(start, -n));
  const metrics = totals(rows);

  return (
    <main>
      <div className="between gap-3 flex-wrap">
        <h1>{pages[page]}</h1>
        {page < 3 && (
          <div className="flex gap-2 flex-wrap">
            <label className="btn">
              <CalendarDays size={15} />
              <input
                aria-label="结束日期"
                type="date"
                min="2000-01-01"
                max="2099-12-31"
                value={end}
                onChange={(e) => {
                  if (e.target.validity.valid) setEnd(e.target.value);
                }}
              />
            </label>
            <Picker
              label="日期范围"
              value={range}
              onChange={setRange}
              items={["7", "14", "28", "56"].map((d) => [d, "近 " + d + " 天"])}
            />
            {["owner", "finance"].includes(shop.access) && (
              <button className="btn primary" onClick={() => open(true)}>
                <CloudUpload size={16} />
                导入
              </button>
            )}
          </div>
        )}
      </div>
      {page < 3 && (
        <p className="sub">
          {shop.name}　·　{start} 至 {end}　·　PT / USD
        </p>
      )}
      <motion.div
        key={page}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.16 }}
      >
        {page === 0 && (
          <>
            <Stats
              current={metrics}
              old={totals(
                all.some((x) => x.day <= day(start, -n)) ? prior : [],
              )}
              more={() => {
                filter("#missing");
                go(2);
              }}
            />
            <Trends rows={rows} prior={prior} start={start} n={n} />
          </>
        )}
        {page < 2 && (
          <Products
            rows={rows}
            short={page === 0}
            go={go}
            detail={(v) => {
              filter(v);
              go(2);
            }}
          />
        )}
        {page === 2 && (
          <Orders
            key={range + end + sku}
            rows={rows}
            initial={sku}
            clear={() => filter("")}
            pick={pick}
          />
        )}
        {page === 3 && <CalculatorPage />}
      </motion.div>
      {selected && (
        <Sheet title="订单贡献明细" close={() => pick(undefined)}>
          <h3>{selected.title}</h3>
          <p className="sub">
            {selected.id} · {selected.day} · {selected.channel}
          </p>
          {[
            "支付金额",
            "平台净额（本次退款前）",
            "本次退款",
            "平台账外成本",
            "结算贡献利润",
          ].map((t, i) => {
            const v = [
              selected.paid,
              selected.net,
              -selected.refund,
              selected.cost === null ? null : -selected.cost,
              profit(selected),
            ][i];
            return (
              <div className="entry" key={t}>
                {t}
                <strong>{v === null ? "缺成本" : usd(v)}</strong>
              </div>
            );
          })}
          <p className="sub">
            贡献利润按平台净额扣除本次退款和账外成本计算。已计入平台净额的费用不再扣除。
          </p>
        </Sheet>
      )}
      {upload && (
        <Import
          path={path}
          close={() => open(false)}
          done={async () => {
            await refetch();
            setEnd("");
            filter("");
            go(2);
          }}
        />
      )}
    </main>
  );
}
function Stats({
  current: c,
  old: o,
  more,
}: {
  current: ReturnType<typeof totals>;
  old: ReturnType<typeof totals>;
  more: () => void;
}) {
  const values = (v: typeof c) => [
    v.gmv,
    v.count,
    v.contribution,
    v.count ? (v.refunds * 100) / v.count : 0,
  ];
  return (
    <div className="kpi">
      {["支付总额", "支付订单", "已知贡献利润", "退款订单率"].map(
        (title, i) => {
          const val = values(c)[i],
            base = values(o)[i],
            diff = i === 3 ? val - base : ((val - base) / Math.abs(base)) * 100;
          const up = diff > 0;
          return (
            <section key={title}>
              <small>{title}</small>
              <strong>
                {i === 1
                  ? val
                  : i === 3
                    ? c.count
                      ? val.toFixed(2) + "%"
                      : "—"
                    : usd(val)}
              </strong>
              {i === 2 && c.missing ? (
                <button className="amber" onClick={more}>
                  {c.missing} 单缺成本，已排除 ↗
                </button>
              ) : (
                <small>
                  {!o.count || !c.count || (!base && i !== 3) ? (
                    "无可比数据"
                  ) : (
                    <>
                      <em
                        className={
                          diff === 0 ? "" : up !== (i === 3) ? "good" : "amber"
                        }
                      >
                        {diff !== 0 &&
                          (up ? (
                            <ArrowUp size={13} />
                          ) : (
                            <ArrowDown size={13} />
                          ))}
                        {Math.abs(diff).toFixed(1)}
                        {i === 3 ? " 个百分点" : "%"}
                      </em>{" "}
                      较上期
                    </>
                  )}
                </small>
              )}
            </section>
          );
        },
      )}
    </div>
  );
}
function Trends({
  rows,
  prior,
  start,
  n,
}: {
  rows: Order[];
  prior: Order[];
  start: string;
  n: number;
}) {
  const bucket = (r: Order[]) => {
    const m = new Map<string, number>();
    for (const x of r) m.set(x.day, (m.get(x.day) || 0) + x.paid);
    return m;
  };
  const now = bucket(rows),
    then = bucket(prior);
  const data = Array.from({ length: n }, (_, i) => ({
    date: day(start, i).slice(5).replace("-", "/"),
    本期: now.get(day(start, i)),
    上期: then.get(day(start, i - n)),
  }));
  return (
    <div className="charts">
      <article>
        <div className="between">
          <h2>成交趋势</h2>
          <small className="legend">
            本期　<span>┄ 上期</span>
          </small>
        </div>
        <div className="mt-5 h-60">
          {rows.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={data}
                margin={{ left: 0, right: 16, bottom: 0, top: 8 }}
              >
                <defs>
                  <linearGradient id="fill" x1="0" x2="0" y1="0" y2="1">
                    <stop stopColor="var(--accent)" stopOpacity=".19" />
                    <stop
                      offset="1"
                      stopColor="var(--accent)"
                      stopOpacity=".01"
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  vertical={false}
                  stroke="var(--line)"
                  strokeDasharray="3 4"
                />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={22}
                  fontSize={11}
                  tickMargin={9}
                  stroke="var(--muted)"
                />
                <YAxis
                  width={46}
                  axisLine={false}
                  tickLine={false}
                  fontSize={11}
                  stroke="var(--muted)"
                  tickFormatter={(v) => String(v / 100)}
                />
                <Tooltip
                  formatter={(v) => usd(Number(v))}
                  contentStyle={{
                    background: "var(--bg)",
                    border: "1px solid var(--line)",
                    borderRadius: 10,
                  }}
                />
                <Area
                  dataKey="本期"
                  type="linear"
                  stroke="var(--accent)"
                  fill="url(#fill)"
                  strokeWidth={2.6}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="上期"
                  dot={false}
                  stroke="var(--prev)"
                  strokeDasharray="5 5"
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <p>该时段没有订单</p>
          )}
        </div>
      </article>
      <article>
        <div className="between">
          <h2>成交来源</h2>
          <small>按支付金额</small>
        </div>
        {["短视频", "商品卡", "直播"].map((name) => {
          const amount = totals(rows.filter((r) => r.channel === name)).gmv;
          const ratio = (amount / (totals(rows).gmv || 1)) * 100;
          return (
            <div className="mt-6" key={name}>
              <div className="between">
                {name}
                <b>{ratio.toFixed(1)}%</b>
              </div>
              <div className="track">
                <div style={{ width: ratio + "%" }} />
              </div>
            </div>
          );
        })}
        <p className="sub mt-6 border-t pt-4">仅统计当前店铺区间内的支付订单</p>
      </article>
    </div>
  );
}
function Products({
  rows,
  short,
  go,
  detail,
}: {
  rows: Order[];
  short: boolean;
  go: (i: number) => void;
  detail: (sku: string) => void;
}) {
  const [query, set] = useState("");
  const products = Object.values(Object.groupBy(rows, (x) => x.sku))
    .map((r) => ({ ...r![0], ...totals(r!) }))
    .filter((p) =>
      (p.title + p.sku).toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) => b.gmv - a.gmv);
  return (
    <article>
      <div className="between flex-wrap gap-2">
        <h2>商品表现</h2>
        {short ? (
          <button className="link" onClick={() => go(1)}>
            查看全部 <ArrowUpRight size={15} />
          </button>
        ) : (
          <input
            placeholder="搜索商品 / SKU"
            value={query}
            onChange={(e) => set(e.target.value)}
          />
        )}
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {[
                "商品 / SKU",
                "支付订单",
                "支付总额",
                "已知贡献",
                "缺成本",
                "",
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {products.slice(0, short ? 3 : undefined).map((p) => (
              <tr key={p.sku} onClick={() => detail(p.sku)}>
                <td>
                  <button className="flex items-center gap-3 text-left">
                    <span className="thumb">
                      <Box size={19} />
                    </span>
                    <div>
                      {p.title}
                      <small className="block">{p.sku}</small>
                    </div>
                  </button>
                </td>
                <td>{p.count}</td>
                <td>{usd(p.gmv)}</td>
                <td>{usd(p.contribution)}</td>
                <td>
                  <span className={p.missing ? "tag" : "badge"}>
                    {p.missing ? p.missing + " 单" : "已齐"}
                  </span>
                </td>
                <td>
                  <ChevronRight size={14} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!products.length && <p className="p-5">暂无商品</p>}
      </div>
    </article>
  );
}
function Orders({
  rows,
  initial,
  clear,
  pick,
}: {
  rows: Order[];
  initial: string;
  clear: () => void;
  pick: (r: Order) => void;
}) {
  const [query, set] = useState(initial === "#missing" ? "" : initial),
    [mode, select] = useState(initial === "#missing" ? "missing" : "all"),
    [page, setPage] = useState(0);
  const data = rows.filter(
    (x) =>
      (x.title + x.sku + x.id).toLowerCase().includes(query.toLowerCase()) &&
      (mode === "all" || (mode === "missing" ? x.cost === null : x.refund > 0)),
  );
  const cols = useMemo<ColumnDef<Order>[]>(
    () => [
      {
        header: "订单 / 日期",
        cell: ({ row }) => (
          <button className="text-left">
            {row.original.id}
            <small className="block">{row.original.day}</small>
          </button>
        ),
      },
      { header: "商品", accessorKey: "title" },
      { header: "支付金额", cell: (x) => usd(x.row.original.paid) },
      { header: "退款", cell: (x) => usd(x.row.original.refund) },
      {
        header: "贡献利润",
        cell: (x) => {
          const p = profit(x.row.original);
          return p === null ? <span className="tag">缺成本</span> : usd(p);
        },
      },
    ],
    [],
  );
  const table = useReactTable({
    data: useMemo(
      () => data.slice(page * 10, page * 10 + 10),
      [rows, query, mode, page],
    ),
    manualPagination: true,
    autoResetPageIndex: false,
    columns: cols,
    getCoreRowModel: getCoreRowModel(),
  });
  return (
    <article>
      <div className="between flex-wrap gap-2">
        <label className="flex items-center gap-2">
          <Search size={16} />
          <input
            placeholder="订单号 / 商品 / SKU"
            value={query}
            onChange={(e) => {
              set(e.target.value);
              setPage(0);
              if (!e.target.value) clear();
            }}
          />
        </label>
        <Picker
          label="订单筛选"
          items={[
            ["all", "全部订单"],
            ["missing", "缺成本"],
            ["refund", "有退款"],
          ]}
          value={mode}
          onChange={(v) => {
            select(v);
            setPage(0);
          }}
        />
      </div>
      <div className="scroll">
        <table>
          <thead>
            {table.getHeaderGroups().map((g) => (
              <tr key={g.id}>
                {g.headers.map((h) => (
                  <th key={h.id}>
                    {flexRender(h.column.columnDef.header, h.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((r) => (
              <tr onClick={() => pick(r.original)} key={r.original.id}>
                {r.getVisibleCells().map((c) => (
                  <td key={c.id}>
                    {flexRender(c.column.columnDef.cell, c.getContext())}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="between mt-4">
        <small>共 {data.length} 单 · 点击订单查看明细</small>
        <div className="flex items-center gap-2">
          <button
            className="btn"
            disabled={!page}
            aria-label="上一页"
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft size={14} />
          </button>
          {page + 1}
          <button
            className="btn"
            disabled={(page + 1) * 10 >= data.length}
            aria-label="下一页"
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </article>
  );
}
function CalculatorPage() {
  const [amounts, set] = useState(["30", "13", "6", "4"]);
  const [price, cost, shipping, other] = amounts.map((v) =>
    /^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : NaN,
  );
  const result =
    [price, cost, shipping, other].every((v) => v >= 0 && v <= 1e7) && price > 0
      ? forecast({ price, cost, shipping, other })
      : null;
  return (
    <div className="grid lg:grid-cols-2 gap-5 mt-6">
      <article>
        <h2>单件成本 · USD</h2>
        {["预计售价", "采购与包装", "物流与清关", "佣金、广告及其他"].map(
          (x, i) => (
            <label className="entry" key={x}>
              {x}
              <input
                className="w-28 text-right"
                inputMode="decimal"
                value={amounts[i]}
                onChange={(e) =>
                  set(amounts.map((a, j) => (i === j ? e.target.value : a)))
                }
              />
            </label>
          ),
        )}
      </article>
      <article>
        <h2>毛利压力测试</h2>
        {result ? (
          <>
            <p className="entry">
              预测贡献<b>{usd(result.normal)}</b>
            </p>
            <p className="entry">
              贡献率<b>{((result.normal / price) * 100).toFixed(1)}%</b>
            </p>
            <p className="entry">
              售价降 10% 且物流涨 20%<b>{usd(result.stressed)}</b>
            </p>
            <p className="mt-6">
              {result.pass ? "通过利润初筛" : "未通过利润初筛"}
            </p>
            <p className="sub">
              贡献率至少 20%，压力情景下仍盈利。费用由你填写，不触发采购或上架。
            </p>
          </>
        ) : (
          <p>请输入有效金额，最多两位小数。</p>
        )}
      </article>
    </div>
  );
}
function Import({
  path,
  close,
  done,
}: {
  path: string;
  close: () => void;
  done: () => Promise<void>;
}) {
  const [csv, set] = useState(""),
    [preview, ready] = useState(false),
    [msg, show] = useState(""),
    [busy, lock] = useState(false),
    [saved, save] = useState(false);
  async function submit() {
    lock(true);
    try {
      const r = await api<{ added: number; skipped: number }>(
        path + "/import",
        { csv, preview: !preview },
      );
      show(
        (preview ? "已导入 " : "预计新增 ") +
          r.added +
          " 单，跳过重复 " +
          r.skipped +
          " 单",
      );
      if (preview) {
        save(true);
        await done();
      } else ready(true);
    } catch (e) {
      show((e as Error).message);
      ready(false);
    } finally {
      lock(false);
    }
  }
  return (
    <Sheet title="导入订单账本" close={close}>
      <p>
        一行一单，金额用美元分。退款前平台净额不含本次退款。账外成本可留空。
      </p>
      <p className="sub">
        最多 2,000 行，日期使用 YYYY-MM-DD。仅上传无买家信息的文件。
      </p>
      <a href="/orders.csv" download className="link">
        下载 CSV 样例
      </a>
      <input
        aria-label="CSV 文件"
        disabled={busy || saved}
        className="my-6 w-full"
        type="file"
        accept=".csv"
        onChange={async (e) => {
          ready(false);
          show("");
          set("");
          const f = e.target.files?.[0];
          if (f) {
            if (f.size > 500000) show("文件不能超过 500 KB");
            else set(await f.text());
          }
        }}
      />
      <p role="status" className="mb-6">
        {msg}
      </p>
      {saved ? (
        <button className="btn primary" onClick={close}>
          查看账本
        </button>
      ) : (
        <button
          className="btn primary"
          disabled={busy || !csv}
          onClick={submit}
        >
          {preview ? "确认导入" : "校验并预览"}
        </button>
      )}
    </Sheet>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={qc}>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </QueryClientProvider>,
);
