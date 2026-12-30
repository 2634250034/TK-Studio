import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bookmark,
  BookmarkCheck,
  KeyRound,
  ShieldCheck,
  Sparkles,
  Store,
  Users,
  Search,
  ArrowUpRight,
  Settings2,
} from "lucide-react";
import { Sheet, Picker } from "./ui";
import { usd } from "../../../packages/domain/index";
import {
  labels,
  roles,
  rank,
  type Summary,
  type Service,
  type Candidate,
  type Action,
} from "../../../packages/domain/workbench";
type Run = (a: Action) => Promise<boolean>;
type Props = {
  source: (id: string) => void;
  path: string;
  shop: string;
  page: number;
  title: string;
  go: (n: number) => void;
  api: <T>(path: string, payload?: object) => Promise<T>;
};
type Panel = { s: Summary; run: Run; busy: boolean; error: string };
const date = (iso: string | number) =>
  new Date(iso).toLocaleString("zh-CN", { hour12: false });
export function Center({ path, shop, page, title, go, api, source }: Props) {
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [msg, tell] = useState("");
  const summary = useQuery({
    queryKey: ["settings", path],
    queryFn: () => api<Summary>(path + "/summary"),
    staleTime: 0,
  });
  const candidates = useQuery({
    queryKey: ["candidates", path],
    queryFn: () => api<Candidate[]>(path + "/candidates"),
    enabled: page === 4,
  });
  useEffect(() => {
    const link = new URLSearchParams(location.search).get("linked");
    if (link) {
      history.replaceState(null, "", "/");
      if (link === "ok") tell("远端店铺身份核验通过");
      else fail("授权未完成，请核对店铺编号、回调地址及授权时效。");
    }
  }, []);
  const run: Run = async (a) => {
    if (busy) return false;
    lock(true);
    tell("");
    fail("");
    try {
      const r = await api<{ message?: string; url?: string }>(
        path + "/action",
        a,
      );
      if (r.url) {
        location.assign(r.url);
        return true;
      }
      tell(r.message ?? "成功");
      return true;
    } catch (e) {
      fail((e as Error).message);
      return false;
    } finally {
      await Promise.all([
        summary.refetch(),
        ...(page === 4 ? [candidates.refetch()] : []),
      ]);
      lock(false);
    }
  };
  const s = summary.data;
  if (!s || summary.error)
    return <main>{summary.error?.message || "正在读取配置…"}</main>;
  const props = { s, run, busy, error };
  return (
    <main className="center">
      <div className="between">
        <h1>{title}</h1>
        <span className="badge">{shop} · US</span>
      </div>
      <p className="sub">
        {page === 4
          ? s.live
            ? "FastMoss 美国市场 · 估算数据仅供选品"
            : "美国市场 · 演示与手工候选 · 本地规则评分，未调用外部服务"
          : page === 7
            ? "权限按当前店铺分配，变更在下次请求生效。"
            : s.live
              ? "仅店主可管理此店铺的连接。"
              : "演示模式 · 仅使用模拟凭据，不会访问外部平台"}
      </p>
      {busy && (
        <div role="status" className="notice">
          正在处理…
        </div>
      )}
      {!busy && (error || msg) && (
        <div className={"notice " + (error ? "amber" : "good")} role="status">
          {error || msg}
        </div>
      )}
      {page === 7 ? (
        <Team {...props} />
      ) : page === 6 ? (
        <Keys {...props} />
      ) : page === 5 ? (
        <Binding {...props} go={go} />
      ) : candidates.error ? (
        <p>{candidates.error.message}</p>
      ) : candidates.data ? (
        <Selection source={source} {...props} rows={candidates.data} />
      ) : (
        <p>正在读取候选…</p>
      )}
    </main>
  );
}
function Team({ s, busy, run }: Panel) {
  const [subject, set] = useState(""),
    [role, pick] = useState<"operator" | "finance" | "viewer">("viewer");
  const options = [
    ["viewer", "只读"],
    ["finance", "财务"],
    ["operator", "运营"],
  ];
  const existing = s.members.some((m) => m.subject === subject.trim());
  return (
    <>
      <article>
        <h2>店铺成员 · {s.members.length}</h2>
        <p className="sub">
          {s.live
            ? "填写同一 OIDC 身份提供方的用户标识 sub，需由对方使用已有账号登录。"
            : "添加本地模拟成员以验证角色设置。演示成员无法用这些标识直接登录。"}
        </p>
        <form
          className="toolbar"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run({ op: "member", role, subject })) set("");
          }}
        >
          <input
            required
            aria-label="成员标识"
            placeholder="成员标识 / OIDC sub"
            value={subject}
            maxLength={160}
            onChange={(e) => set(e.target.value)}
          />
          <Picker
            label="分配角色"
            value={role}
            onChange={(v) => pick(v as typeof role)}
            items={options}
          />
          <button
            className="btn primary"
            disabled={busy || existing || !subject.trim()}
          >
            <Users size={16} />
            添加成员
          </button>
        </form>
        {s.members.map((m) => (
          <div className="entry flex-wrap" key={m.subject}>
            <b className="break-all">
              {m.subject} {m.self ? " · 本人" : ""}
            </b>
            {m.access === "owner" ? (
              <span className="badge">店主</span>
            ) : (
              <div className="toolbar">
                <Picker
                  label={"角色 " + m.subject}
                  items={options}
                  value={m.access}
                  onChange={(v) => {
                    if (confirm("确认更改 " + m.subject + " 的当前店铺权限？"))
                      void run({
                        op: "member",
                        role: v as typeof role,
                        subject: m.subject,
                      });
                  }}
                />
                <button
                  className="btn amber"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("移除 " + m.subject + " 对当前店铺的访问权？"))
                      void run({
                        op: "member",
                        role: "remove",
                        subject: m.subject,
                      });
                  }}
                >
                  移除
                </button>
              </div>
            )}
          </div>
        ))}
        <p className="sub mt-4">
          只读可查看订单和利润。财务可额外导入账本，运营可额外编辑候选并使用已启用的付费接口。店主拥有全部权限，不能在这里降级或移除。
        </p>
      </article>
      <article className="mt-5">
        <h2>最近操作</h2>
        {s.audit.length ? (
          s.audit.map((e, i) => (
            <div className="entry flex-wrap break-all" key={i}>
              <span>
                {e.actor} · {e.action}
              </span>
              <small>{date(e.at)}</small>
            </div>
          ))
        ) : (
          <p className="sub">尚无变更记录</p>
        )}
      </article>
    </>
  );
}
function Keys({ s, busy, run, error }: Panel) {
  const [id, edit] = useState<Service>();
  const key = id && s.keys[id];
  return (
    <>
      {!s.ready && (
        <p className="notice amber">请在服务端配置 TK_MASTER_KEY 后重启。</p>
      )}
      {(Object.keys(labels) as Service[]).map((k) => {
        const current = s.keys[k];
        return (
          <article key={k} className="mb-4">
            <div className="between flex-wrap">
              <div className="toolbar">
                <span className="thumb">
                  <KeyRound size={18} />
                </span>
                <h2>{labels[k]}</h2>
                <span className="badge">
                  {!current ? "未配置" : current.enabled ? "已启用" : "已停用"}
                </span>
              </div>
              <div className="toolbar">
                <button
                  className="btn"
                  disabled={busy || !s.ready}
                  onClick={() => edit(k)}
                >
                  {current ? "轮换凭据" : "配置凭据"}
                </button>
                {current &&
                  (["disable", "enable", "delete"] as const)
                    .filter(
                      (a) => a !== (current.enabled ? "enable" : "disable"),
                    )
                    .map((a) => (
                      <button
                        key={a}
                        disabled={busy}
                        className="btn"
                        onClick={() => {
                          if (
                            a === "enable" ||
                            confirm(
                              "确认操作？TikTok 凭据变更会同时解除本地绑定。",
                            )
                          )
                            void run({
                              op: "key",
                              version: current.version,
                              service: k,
                              change: a,
                            });
                        }}
                      >
                        {a === "enable"
                          ? "启用"
                          : a === "disable"
                            ? "停用"
                            : "删除"}
                      </button>
                    ))}
              </div>
            </div>
            <p className="sub">
              {
                {
                  fourpx:"自建合同网关 Bearer 令牌 · 不要填递四方 App Secret",
                  shipbob:"个人访问令牌 · 分仓库存、收货预报与美国出库",
                  shippo: "承运商轨迹查询 · 面单购买需单独开启",
                  sourcing: "跨境关键词检索及采购 · 需交易权限与有效令牌",
                  fastmoss: "搜索美区商品和近七天预估销量",
                  bailian: "北京地域 · 选品分析、英文文案与 AI 修图",
                  tiktok: "卖家授权、店铺身份核验及令牌刷新",
                }[k]
              }
            </p>
            {current && (
              <div className="between flex-wrap">
                <code>•••• {current.tail}</code>
                <small>更新于 {date(current.updated)}</small>
                <b>
                  今日请求 {current.used} / {current.limit}
                </b>
              </div>
            )}
          </article>
        );
      })}
      <small>
        限额按 UTC
        自然日及操作次数统计，失败也占用额度。启用仅表示允许调用，服务商权限在实际请求时验证。
      </small>
      {id && (
        <Sheet
          title={labels[id] + (key ? " · 轮换凭据" : " · 配置凭据")}
          close={() => edit(undefined)}
        >
          <form
            className="fields"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              if (key && !confirm("轮换后旧凭据将失效。TikTok 需重新授权。"))
                return;
              if (
                await run({
                  op: "saveKey",
                  service: id,
                  version: key?.version ?? "",
                  secret: String(form.get("secret") ?? ""),
                  limit: Number(form.get("limit")),
                  token: String(form.get("token") ?? ""),
                  appKey: String(form.get("appKey") ?? ""),
                  authorizeUrl: String(form.get("url") ?? ""),
                })
              )
                edit(undefined);
            }}
          >
            {s.live ? (
              <>
                {id === "sourcing" && (
                  <>
                    <label>
                      App Key
                      <input required name="appKey" pattern="[0-9]{3,30}" />
                    </label>
                    <label>
                      Access Token
                      <input
                        required
                        name="token"
                        autoComplete="new-password"
                        type="password"
                      />
                    </label>
                  </>
                )}
                {id === "tiktok" && (
                  <>
                    <label>
                      App Key
                      <input required name="appKey" />
                    </label>
                    <label>
                      Partner Center 卖家授权链接
                      <input type="url" name="url" required />
                    </label>
                  </>
                )}
                <label>
                  {id === "tiktok" || id === "sourcing"
                    ? "App Secret"
                    : "API Key"}
                  <input
                    name="secret"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                  />
                </label>
              </>
            ) : (
              <p className="notice">系统将创建模拟凭据，无需输入真实密钥。</p>
            )}
            <label>
              每日操作上限
              <input
                name="limit"
                type="number"
                required
                min={1}
                max={500}
                defaultValue={key?.limit ?? 20}
              />
            </label>
            {error && <p className="amber">{error}</p>}
            <button className="btn primary" disabled={busy}>
              {s.live ? "加密保存" : "生成模拟凭据"}
            </button>
          </form>
        </Sheet>
      )}
    </>
  );
}
function Binding({ s, run, busy, go }: Panel & { go: (n: number) => void }) {
  const b = s.binding;
  const [id, set] = useState(s.live ? "" : "70001001");
  return (
    <>
      <article>
        <div className="toolbar">
          <span className="thumb">
            <Store size={20} />
          </span>
          <h2>TikTok Shop · 美国跨境店</h2>
          <span className="badge">
            {b
              ? b.expires <= Date.now()
                ? "已过期"
                : b.demo
                  ? "模拟绑定"
                  : "已核验"
              : "未连接"}
          </span>
        </div>
        {b ? (
          <>
            <p className="entry">
              平台店铺<b>{b.name}</b>
            </p>
            <p className="entry">
              Shop ID<b>{b.id}</b>
            </p>
            <p className="entry">
              最近验证<span>{date(b.checked)}</span>
            </p>
            <p className="entry">
              访问令牌到期<span>{date(b.expires)}</span>
            </p>
            <div className="toolbar mt-6">
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => run({ op: "refresh" })}
              >
                刷新授权
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => {
                  if (confirm("解除本地绑定并清除令牌？远端授权需另行取消。"))
                    void run({ op: "disconnect" });
                }}
              >
                解除绑定
              </button>
            </div>
          </>
        ) : !s.keys.tiktok?.enabled ? (
          <>
            <p className="sub">先配置应用凭据，再核验目标店铺。</p>
            <button className="btn primary" onClick={() => go(6)}>
              配置 TikTok 凭据
              <ArrowUpRight size={15} />
            </button>
          </>
        ) : (
          <form
            className="fields"
            onSubmit={(e) => {
              e.preventDefault();
              void run({ op: "connect", shopId: id });
            }}
          >
            <label>
              目标 Shop ID
              <input
                value={id}
                onChange={(e) => set(e.target.value)}
                required
                pattern="[0-9]{1,32}"
                placeholder="填写平台数字店铺 ID"
              />
            </label>
            <button className="btn primary" disabled={busy}>
              <ShieldCheck size={16} />
              {s.live ? "前往 TikTok 授权" : "模拟授权"}
            </button>
          </form>
        )}
      </article>
      <article className="mt-5">
        <h2>授权范围</h2>
        <p className="sub">
          仅核对美区店铺身份。订单仍使用本地数据，真实铺货另需配置发布开关和店主审批。
        </p>
        <p>
          回调路径　<code>/api/tiktok/callback</code>
        </p>
        <small>
          正式授权需在 Partner Center 登记受支持的回调 URL，使用同一登录会话在
          10 分钟内完成。
        </small>
      </article>
    </>
  );
}
function Selection({
  source,
  s,
  rows,
  run,
  busy,
  error,
}: Panel & { rows: Candidate[]; source: (id: string) => void }) {
  const [query, set] = useState(""),
    [view, filter] = useState("全部"),
    [selected, open] = useState(""),
    [sort, order] = useState("score");
  const [word, keyword] = useState("");
  const items = rows.map((c) => ({ ...c, ...rank(c) }));
  const [mass, setMass] = useState(""),
    [floor, setFloor] = useState(""),
    [creating, create] = useState(false);
  const current = items.find((x) => x.id === selected);
  const filtered = items
    .filter(
      (x) =>
        (x.title + x.category)
          .toLowerCase()
          .includes(query.trim().toLowerCase()) &&
        (!mass || (x.weight !== null && x.weight <= Number(mass))) &&
        (!floor || (x.margin !== null && x.margin * 100 >= Number(floor))) &&
        (view === "全部" || (view === "已收藏" ? x.saved : x.status === view)),
    )
    .sort((a, b) =>
      sort === "sales"
        ? b.units - a.units
        : sort === "profit"
          ? (b.fees?.normal ?? -Infinity) - (a.fees?.normal ?? -Infinity)
          : (b.score ?? -1) - (a.score ?? -1),
    );
  const pct = (n: number | null) =>
    n === null ? "—" : (n * 100).toFixed(1) + "%";
  const star = (x: Candidate) => (
    <button
      className={"btn " + (x.saved ? "marked" : "")}
      aria-label={x.saved ? "取消收藏" : "收藏"}
      aria-pressed={x.saved}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        void run({ op: "save", id: x.id, saved: !x.saved });
      }}
    >
      {x.saved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
    </button>
  );
  return (
    <>
      {s.live && (
        <form
          className="toolbar mb-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (confirm("将向 FastMoss 发送关键词并使用一次接口额度，继续？"))
              void run({ op: "search", keyword: word });
          }}
        >
          <input
            required
            value={word}
            placeholder="美国市场关键词"
            onChange={(e) => keyword(e.target.value)}
          />
          <button
            disabled={busy || !s.keys.fastmoss?.enabled}
            className="btn primary"
          >
            FastMoss 搜索
          </button>
          <small>
            {s.keys.fastmoss?.enabled
              ? "单次最多 30 款"
              : "请店主启用 FastMoss 凭据"}
          </small>
        </form>
      )}
      <div className="kpi filters">
        {["全部", "优先打样", "利润风险", "已收藏"].map((v) => (
          <section key={v}>
            <button aria-pressed={v === view} onClick={() => filter(v)}>
              <small>{v === "全部" ? "候选商品" : v}</small>
              <strong>
                {
                  items.filter(
                    (x) =>
                      v === "全部" ||
                      (v === "已收藏" ? x.saved : x.status === v),
                  ).length
                }
              </strong>
            </button>
          </section>
        ))}
      </div>
      <article>
        <div className="between flex-wrap">
          <label className="toolbar">
            <Search size={16} />
            <input
              value={query}
              onChange={(e) => set(e.target.value)}
              placeholder="搜索商品或类目"
            />
          </label>
          <div className="toolbar">
            <Picker
              label="选品状态"
              value={view}
              onChange={filter}
              items={[
                "全部",
                "优先打样",
                "继续观察",
                "待补报价",
                "待补数据",
                "利润风险",
                "已收藏",
              ].map((x) => [x, x])}
            />
            <Picker
              label="排序"
              icon={<Settings2 size={15} />}
              value={sort}
              onChange={order}
              items={[
                ["score", "综合评分"],
                ["sales", "近七天销量"],
                ["profit", "单件贡献"],
              ]}
            />
          </div>
        </div>
        <div className="toolbar mt-3">
          <input
            aria-label="重量上限"
            type="number"
            min="1"
            className="w-36"
            placeholder="重量上限 (g)"
            value={mass}
            onChange={(e) => setMass(e.target.value)}
          />
          <input
            aria-label="最低贡献率"
            type="number"
            step="any"
            className="w-36"
            placeholder="最低贡献率 (%)"
            value={floor}
            onChange={(e) => setFloor(e.target.value)}
          />
          <button
            className="link"
            onClick={() => {
              set("");
              filter("全部");
              setMass("");
              setFloor("");
            }}
          >
            重置
          </button>
          <button className="btn primary ml-auto" onClick={() => create(true)}>
            ＋ 录入候选
          </button>
        </div>
        {creating && (
          <Sheet title="录入候选商品" close={() => create(false)}>
            <form
              className="fields"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                if (
                  await run({
                    op: "manual",
                    title: String(f.get("title")),
                    category: String(f.get("category")),
                    price: Math.round(Number(f.get("price")) * 100),
                    units: Number(f.get("units")),
                  })
                ) {
                  create(false);
                  set("");
                  filter("已收藏");
                  setMass("");
                  setFloor("");
                }
              }}
            >
              <label>
                商品名称
                <input name="title" required maxLength={120} />
              </label>
              <label>
                类目
                <input name="category" required maxLength={48} />
              </label>
              <label>
                参考售价（美元）
                <input
                  name="price"
                  type="number"
                  required
                  min=".01"
                  step=".01"
                  max="100000"
                />
              </label>
              <label>
                近七天销量
                <input name="units" type="number" required min="0" />
              </label>
              <small>
                录入后自动收藏。打开商品详情填写成本、前期销量及重量后计算评分。
              </small>
              {error && <p className="amber">{error}</p>}
              <button className="btn primary" disabled={busy}>
                保存候选
              </button>
            </form>
          </Sheet>
        )}
        <div className="scroll picks">
          <table>
            <thead>
              <tr>
                {[
                  "商品 / 来源",
                  "参考售价",
                  "近 7 天销量",
                  "环比",
                  "贡献率",
                  "评分",
                  "建议",
                  "收藏",
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((x) => (
                <tr key={x.id} onClick={() => open(x.id)}>
                  <td>
                    <button className="itemName">
                      {x.title}
                      <small className="block">
                        {x.source === "demo"
                          ? "演示"
                          : x.source === "manual"
                            ? "手工"
                            : "FastMoss"}{" "}
                        · {x.category}
                      </small>
                    </button>
                  </td>
                  <td>{usd(x.price)}</td>
                  <td>{x.units.toLocaleString()}</td>
                  <td className={Number(x.growth) > 0 ? "good" : ""}>
                    {pct(x.growth)}
                  </td>
                  <td>{pct(x.margin)}</td>
                  <td>
                    <b>{x.score ?? "—"}</b>
                    {x.score !== null && (
                      <div className="meter">
                        <i style={{ width: x.score + "%" }} />
                      </div>
                    )}
                  </td>
                  <td>
                    <span
                      className={
                        x.status === "优先打样"
                          ? "badge"
                          : x.status === "利润风险"
                            ? "tag"
                            : ""
                      }
                    >
                      {x.status}
                    </span>
                  </td>
                  <td>{star(x)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && (
          <p className="sub mt-6">
            没有符合条件的商品，请更换筛选条件或获取市场数据。
          </p>
        )}
        <details className="mt-5">
          <summary>评分依据与限制</summary>
          <p className="sub">
            当前试算分由贡献率 45 分、销量增长 30 分、近七天销量 15 分、轻量化
            10 分组成，分别以 40%、60%、1,000 件和 0–1,000
            克线性计分并封顶。缺数据不评分。达到 75 分、贡献率不低于 20%
            且压力测试盈利才建议打样。未核验类目、知识产权、发货资质与售后风险。
          </p>
        </details>
      </article>
      {current && (
        <Sheet title="选品分析" close={() => open("")}>
          <div className="between">
            <h3>{current.title}</h3>
            {star(current)}
          </div>
          <p className="sub">
            {current.category} · {current.captured} ·{" "}
            {current.source === "demo"
              ? "合成样本"
              : current.source === "manual"
                ? "手工录入"
                : current.id}
          </p>
          <button
            className="btn primary mb-5"
            onClick={() => source(current.id)}
          >
            匹配 1688 货源 <ArrowUpRight size={15} />
          </button>
          <div className="notice">
            <b>
              {current.status}　{current.score ?? "—"} 分
            </b>
            <div className="between mt-2">
              单件贡献
              <b>{current.fees ? usd(current.fees.normal) : "待报价"}</b>
            </div>
            <div className="between">
              降价 10% 且运费涨 20%
              <b>{current.fees ? usd(current.fees.stressed) : "—"}</b>
            </div>
          </div>
          <form
            className="fields"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const v = (k: string) => Number(f.get(k));
              await run({
                op: "quote",
                id: current.id,
                weight: v("weight"),
                previous: v("previous"),
                cost: Math.round(v("cost") * 100),
                shipping: Math.round(v("shipping") * 100),
                other: Math.round(v("other") * 100),
              });
            }}
          >
            <p>
              参考售价 {usd(current.price)} · 近 7 天 {current.units} 件
            </p>
            <div className="grid grid-cols-2 gap-3">
              {(
                ["cost", "shipping", "other", "weight", "previous"] as const
              ).map((k, i) => (
                <label key={k}>
                  {
                    [
                      "采购成本 $",
                      "运费与税 $",
                      "其他费用 $",
                      "包裹重量 g",
                      "前 7 天销量",
                    ][i]
                  }
                  <input
                    required
                    name={k}
                    type="number"
                    step={i < 3 ? ".01" : "1"}
                    min={i === 0 ? 0.01 : i === 3 ? 1 : 0}
                    defaultValue={
                      current[k] === null ? "" : current[k] / (i < 3 ? 100 : 1)
                    }
                  />
                </label>
              ))}
            </div>
            <button className="btn" disabled={busy}>
              保存报价并重算
            </button>
          </form>
          <div className="mt-6">
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => {
                if (
                  !s.live ||
                  confirm(
                    "仅将已保存的数值指标发送给百炼进行分析，可能产生费用。继续？",
                  )
                )
                  void run({ op: "analyze", id: current.id });
              }}
            >
              <Sparkles size={16} />
              {s.live ? "百炼 AI 分析" : "生成规则分析"}
            </button>
            {error && <p className="amber mt-4">{error}</p>}
            {current.analysis && (
              <p className="notice mt-4 whitespace-pre-wrap">
                {current.analysis}
              </p>
            )}
          </div>
        </Sheet>
      )}
    </>
  );
}
