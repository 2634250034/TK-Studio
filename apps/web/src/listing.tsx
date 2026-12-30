import {
  Photo,
  VariantFields,
  variantPatch,
  type PhotoApi,
} from "./product-tools";
import { units } from "../../../packages/domain/listing";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  Check,
  ChevronRight,
  ExternalLink,
  FilePlus2,
  Pause,
  Play,
  Sparkles,
} from "lucide-react";
import { Sheet, Picker } from "./ui";
import { type Candidate } from "../../../packages/domain/workbench";
import {
  type Offer,
  type Draft,
  type CatalogView,
  type Command,
  issue,
  costOf,
  similarity,
  supplierUrl,
  economics,
  stages,
  pt,
  toUTC,
} from "../../../packages/domain/listing";
import { usd } from "../../../packages/domain/index";
type Props = {
  page: number;
  path: string;
  shop: string;
  title: string;
  initial: string;
  go: (i: number) => void;
  api: <T>(path: string, payload?: object) => Promise<T>;
};
type Lead = {
  offerId: string;
  title: string;
  facts: string;
  cny: number | null;
};
type Shared = {
  c: CatalogView;
  busy: boolean;
  error: string;
  run: (a: Command) => Promise<boolean>;
  go: Props["go"];
};
const time = (n: number) => pt(n).replace("T", " ") + " PT";
export function CatalogPage({
  page,
  path,
  shop,
  title,
  initial,
  api,
  go,
}: Props) {
  const catalog = useQuery({
    queryKey: ["catalog", path],
    queryFn: () => api<CatalogView>(path + "/catalog"),
    refetchInterval: page === 9 ? 3000 : false,
  });
  const candidates = useQuery({
    queryKey: ["candidates", path],
    queryFn: () => api<Candidate[]>(path + "/candidates"),
    enabled: page === 10,
  });
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [msg, tell] = useState("");
  async function run(a: Command) {
    if (busy) return false;
    lock(true);
    fail("");
    tell("");
    try {
      const r = await api<{ message: string }>(path + "/catalog", a);
      tell(r.message);
      return true;
    } catch (e) {
      fail((e as Error).message);
      return false;
    } finally {
      await catalog.refetch();
      lock(false);
    }
  }
  const c = catalog.data;
  if (!c || catalog.error)
    return <main>{catalog.error?.message || "读取商品…"}</main>;
  const shared = { c, run, busy, error, go };
  return (
    <main className="catalog">
      <div className="between flex-wrap">
        <h1>{title}</h1>
        <span className="badge">
          {shop} ·{" "}
          {c.live
            ? c.allowLive
              ? "真实发布已开启"
              : "真实发布已关闭"
            : "模拟环境"}
        </span>
      </div>
      <div className="pipeline">
        {[4, 10, 8, 9, 11].map((id, i) => (
          <button key={id} onClick={() => go(id)} aria-pressed={page === id}>
            {["候选商品", "匹配货源", "草稿审核", "定时铺货", "订单履约"][i]}
            {i < 4 && <ChevronRight size={14} />}
          </button>
        ))}
      </div>
      {busy ? (
        <p role="status" className="notice">
          正在处理…
        </p>
      ) : (
        (error || msg) && (
          <p role="status" className={"notice " + (error ? "amber" : "good")}>
            {error || msg}
          </p>
        )
      )}
      {page === 10 ? (
        candidates.error ? (
          <p>{candidates.error.message}</p>
        ) : (
          <Sources
            {...shared}
            search={(keyword) => api<Lead[]>(path + "/sourcing", { keyword })}
            initial={initial}
            rows={candidates.data ?? []}
          />
        )
      ) : (
        <Drafts
          send={(a) => api(path + "/photo", a)}
          {...shared}
          tasks={page === 9}
        />
      )}
    </main>
  );
}
function Sources({
  rows,
  initial,
  c,
  run,
  busy,
  error,
  go,
  search,
}: Shared & {
  rows: Candidate[];
  initial: string;
  search: (keyword: string) => Promise<Lead[]>;
}) {
  const [leads, results] = useState<Lead[]>(),
    [lead, fill] = useState<Lead>(),
    [keyword, word] = useState(""),
    [loading, wait] = useState(false),
    [failure, warn] = useState("");
  const [id, choose] = useState(initial),
    [query, set] = useState(""),
    [add, show] = useState(false),
    [chosen, pick] = useState<Offer>();
  const item = rows.find((r) => r.id === id) ?? rows[0];
  const ranked = c.offers
    .map((o) => ({ o, score: item ? similarity(item, o) : 0 }))
    .filter(({ o }) =>
      (o.title + o.supplier + o.variant + o.offerId)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.score - a.score || costOf(a.o) - costOf(b.o));
  const existing = c.drafts.find((d) => d.candidate === item?.id);
  async function generate(ai: boolean) {
    if (!chosen || !item) return;
    if (
      ai &&
      !confirm("将已核对的英文商品事实发送到百炼，消耗一次模型额度，继续？")
    )
      return;
    if (await run({ op: "generate", offer: chosen.id, candidate: item.id, ai }))
      go(8);
  }
  return (
    <>
      <article>
        <div className="between flex-wrap">
          <h2>选品目标</h2>
          <button className="btn" onClick={() => go(4)}>
            返回选品
          </button>
        </div>
        {item ? (
          <>
            <div className="toolbar mt-4">
              <Picker
                label="选择候选商品"
                value={item.id}
                onChange={choose}
                items={rows.map((x) => [x.id, x.title.slice(0, 55)])}
              />
              <b>{usd(item.price)}</b>
              <small>参考售价 · {item.weight ?? "未知"} g</small>
            </div>
            {existing && (
              <button className="link mt-3" onClick={() => go(8)}>
                该候选已生成草稿，前往查看 <ArrowRight size={14} />
              </button>
            )}
          </>
        ) : (
          <p className="sub">请先在选品中心添加候选商品</p>
        )}
      </article>
      {c.live && (
        <article className="mt-5">
          <h2>1688 跨境搜货 · 待实店验证</h2>
          <p className="sub">
            请先配置 1688 凭据。只发送关键词，结果未核价，不会直接创建商品。
          </p>
          <form
            className="toolbar"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!confirm("使用一次 1688 搜索额度？")) return;
              wait(true);
              warn("");
              results(undefined);
              try {
                results(await search(keyword));
              } catch (e) {
                warn((e as Error).message);
              } finally {
                wait(false);
              }
            }}
          >
            <input
              required
              maxLength={80}
              placeholder="输入 1688 关键词"
              value={keyword}
              onChange={(e) => word(e.target.value)}
            />
            <button className="btn" disabled={loading}>
              {loading ? "搜索中…" : "搜索货源"}
            </button>
          </form>
          {failure && <p className="amber">{failure}</p>}
          {leads?.length === 0 && <small>无结果</small>}
          {leads?.map((x) => (
            <div className="entry" key={x.offerId}>
              <a
                target="_blank"
                rel="noreferrer"
                href={"https://detail.1688.com/offer/" + x.offerId + ".html"}
              >
                {x.title}
              </a>
              <span>{x.cny ? "¥" + x.cny : "待核价"}</span>
              <button
                className="btn"
                onClick={() => {
                  fill(x);
                  show(true);
                }}
              >
                补齐报价
              </button>
            </div>
          ))}
        </article>
      )}
      <article className="mt-5">
        <div className="between flex-wrap">
          <div>
            <h2>供应报价 · {ranked.length}</h2>
            <small>
              按标题词组重合度、采购成本排序，需人工确认同款及规格。
            </small>
          </div>
          <div className="toolbar">
            <input
              value={query}
              onChange={(e) => set(e.target.value)}
              placeholder="商品、供应商或货号"
            />
            <button
              className="btn primary"
              onClick={() => {
                fill(undefined);
                show(true);
              }}
            >
              录入 / 导入报价
            </button>
          </div>
        </div>
        <div className="scroll offerList">
          <table>
            <thead>
              <tr>
                {[
                  "商品与规格",
                  "匹配度",
                  "采购价",
                  "起订 / 库存",
                  "包装重量",
                  "备货",
                  "操作",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ranked.map(({ o, score }) => (
                <tr key={o.id} onClick={() => pick(o)}>
                  <td>
                    <div className="itemName">
                      {o.title.includes(o.variant)
                        ? o.title
                        : o.title + " · " + o.variant}
                    </div>
                    <small>
                      {o.supplier} {o.demo ? "· 合成报价" : ""}
                    </small>
                  </td>
                  <td>
                    <b>{score}%</b>
                  </td>
                  <td>
                    {usd(costOf(o))}
                    <small className="block">¥{o.cny}</small>
                  </td>
                  <td>
                    {o.moq} / {o.stock}
                  </td>
                  <td>{o.weight} g</td>
                  <td>{o.lead} 天</td>
                  <td>
                    <button className="link ml-auto">
                      核对货源 <ChevronRight size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!ranked.length && (
          <p className="sub">
            暂无匹配，请录入 1688 链接或导入已授权的报价表。
          </p>
        )}
      </article>
      {chosen && (
        <Sheet title="核对商品与货源" close={() => pick(undefined)}>
          <h3>
            {chosen.title} · {chosen.variant}
          </h3>
          <p className="sub">
            {chosen.supplier} ·{" "}
            {chosen.demo ? "模拟报价" : time(chosen.updated)}
          </p>
          {!chosen.demo && (
            <a
              className="link"
              target="_blank"
              rel="noreferrer"
              href={supplierUrl(chosen)}
            >
              查看 1688 原商品 <ExternalLink size={14} />
            </a>
          )}
          <div className="entry">
            采购成本{" "}
            <b>
              ¥{chosen.cny} ÷ {chosen.fx} ≈ {usd(costOf(chosen))}
            </b>
          </div>
          <div className="entry">
            起订 / 可用库存{" "}
            <b>
              {chosen.moq} / {chosen.stock}
            </b>
          </div>
          <p className="sub mt-4">商品事实 · 文案依据</p>
          <div className="notice break-words">{chosen.facts}</div>
          <p className="sub">
            请确认与「{item?.title}
            」为同一规格、报价有效且素材已获许可。生成后还需审核，不会直接发布。
          </p>
          {error && <p className="amber">{error}</p>}
          {existing ? (
            <button className="btn" onClick={() => go(8)}>
              查看已有草稿
            </button>
          ) : (
            <div className="toolbar">
              <button
                className="btn primary"
                disabled={busy || !item || chosen.stock < chosen.moq}
                onClick={() => generate(false)}
              >
                <FilePlus2 size={15} />
                确认并生成模板草稿
              </button>
              {c.live && (
                <button
                  disabled={!c.ai || busy || !item || chosen.stock < chosen.moq}
                  className="btn"
                  onClick={() => generate(true)}
                >
                  <Sparkles size={15} />
                  百炼生成英文草稿
                </button>
              )}
            </div>
          )}
          <p className="sub">
            {!c.live
              ? "演示模式使用英文模板，不调用模型。"
              : !c.ai
                ? "百炼未启用，可先用模板。"
                : ""}
          </p>
        </Sheet>
      )}
      {add && (
        <Sheet title="1688 供应报价" close={() => show(false)}>
          <a className="link" href="/offers.csv" download>
            下载 CSV 样例
          </a>
          <p className="sub">
            最多 300 条，按商品 ID 和规格更新。录入代表已核对报价，7 天内有效。
          </p>
          <input
            aria-label="导入报价"
            type="file"
            className="w-full"
            accept=".csv"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (
                file &&
                confirm(
                  "确认导入已核实的报价？同一商品和规格的旧报价将被覆盖。",
                ) &&
                (await run({ op: "csv", csv: await file.text() }))
              ) {
                set("");
                show(false);
              }
            }}
          />
          <form
            className="fields"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget),
                v = (k: string) => String(f.get(k));
              const offerId = v("offerId").match(
                /^(?:https:\/\/detail\.1688\.com\/offer\/)?(\d{5,30})(?:\.html(?:[?#].*)?)?$/,
              )?.[1];
              if (!offerId) {
                alert("请填写商品数字 ID 或 detail.1688.com 商品链接");
                return;
              }
              if (
                await run({
                  op: "offers",
                  offers: [
                    {
                      offerId,
                      title: v("title"),
                      supplier: v("supplier"),
                      variant: v("variant"),
                      facts: v("facts"),
                      cny: +v("cny"),
                      fx: +v("fx"),
                      stock: +v("stock"),
                      moq: +v("moq"),
                      weight: +v("weight"),
                      lead: +v("lead"),
                    },
                  ],
                })
              ) {
                set(offerId);
                show(false);
              }
            }}
          >
            {Object.entries({
              offerId: "1688 商品链接或数字 ID",
              title: "商品名称",
              supplier: "供应商",
              variant: "规格 / 型号",
              facts: "核实后的英文商品事实",
            }).map(([name, label]) => (
              <label key={name}>
                {label}
                <input
                  required
                  name={name}
                  defaultValue={
                    lead && ["offerId", "title", "facts"].includes(name)
                      ? lead[name as "offerId" | "title" | "facts"]
                      : ""
                  }
                  maxLength={name === "facts" ? 700 : 150}
                />
              </label>
            ))}
            <div className="grid grid-cols-2 gap-3">
              {Object.entries({
                cny: "单价（元）",
                fx: "每美元兑人民币",
                stock: "库存",
                moq: "起订量",
                weight: "包装重量 g",
                lead: "备货天数",
              }).map(([name, label]) => (
                <label key={name}>
                  {label}
                  <input
                    required
                    type="number"
                    name={name}
                    defaultValue={name === "cny" ? (lead?.cny ?? "") : ""}
                    min="0"
                    step={
                      name === "fx" ? ".0001" : name === "cny" ? ".01" : "1"
                    }
                  />
                </label>
              ))}
            </div>
            {error && <p className="amber">{error}</p>}
            <button className="btn primary" disabled={busy}>
              保存报价
            </button>
          </form>
        </Sheet>
      )}
    </>
  );
}
const editable = (d: Draft) =>
  ["draft", "approved", "blocked", "rejected"].includes(d.status) && !d.remote;
const refs = (rows: Draft[]) => rows.map(({ id, rev }) => ({ id, rev }));
function Drafts({
  c,
  busy,
  error,
  run,
  go,
  tasks,
  send,
}: Shared & { send: PhotoApi; tasks: boolean }) {
  const [ids, select] = useState<string[]>([]),
    [editing, edit] = useState<Draft[]>(),
    [plan, schedule] = useState<Draft[]>(),
    [q, set] = useState(""),
    [stage, filter] = useState("all");
  const [when, change] = useState("");
  const rows = c.drafts.filter(
    (d) =>
      (!tasks || d.job) &&
      (stage === "all" || stage === d.status) &&
      (
        d.title +
        units(d)
          .map((x) => x.sku)
          .join(" ") +
        d.offer.title
      )
        .toLowerCase()
        .includes(q.toLowerCase()),
  );
  const chosen = rows.filter((x) => ids.includes(x.id));
  const all = chosen.length === rows.length && rows.length > 0;
  const eligible = chosen.length > 0 && chosen.every(editable);
  const dispatch = async (a: Command) => {
    if (await run(a)) {
      select([]);
      edit(undefined);
      schedule(undefined);
      return true;
    }
    return false;
  };
  const openPlan = (list: Draft[]) => {
    change(pt(Date.now() + 600000));
    schedule(list);
  };
  const current = editing?.length === 1 ? editing[0] : null;
  const latest = c.drafts.find((x) => x.id === current?.id);
  const check = (d: Draft) =>
    !c.offers.find(
      (x) => x.id === d.offer.id && (x.demo || x.updated === d.offer.updated),
    )
      ? "报价已变化，请重新匹配"
      : issue(d, Date.now(), c.live);
  const approve = (list: Draft[]) => {
    const problem = list.map(check).find(Boolean);
    if (problem) {
      alert(problem);
      return;
    }
    if (
      confirm(
        "已逐款确认 " +
          list.length +
          " 款商品的英文内容、货源、库存、类目、履约和素材权属，批准此版本？",
      )
    )
      void dispatch({ op: "approve", refs: refs(list) });
  };
  return (
    <>
      <article>
        <div className="between flex-wrap">
          <div>
            <h2>
              {tasks ? "任务队列" : "商品草稿"} · {rows.length}
            </h2>
            <small>
              {tasks
                ? "美西时间 · 每 5 秒检查到期任务，平台审核时间另计"
                : "修改后需重新审核 · 一次最多选择 30 款"}
            </small>
          </div>
          {tasks && c.owner ? (
            <button
              className="btn"
              disabled={busy}
              onClick={() => run({ op: "pause", paused: !c.paused })}
            >
              {c.paused ? <Play size={15} /> : <Pause size={15} />}
              {c.paused ? "恢复提交" : "暂停提交"}
            </button>
          ) : (
            <button className="btn primary" onClick={() => go(10)}>
              匹配新货源
            </button>
          )}
        </div>
        {c.paused && (
          <p className="notice amber mt-4">
            已暂停新提交，已受理商品将继续回查。
          </p>
        )}
        <div className="toolbar my-5">
          <input
            placeholder="搜索标题或 SKU"
            value={q}
            onChange={(e) => {
              set(e.target.value);
              select([]);
            }}
          />
          <Picker
            label="草稿状态"
            value={stage}
            onChange={(v) => {
              filter(v);
              select([]);
            }}
            items={[["all", "全部状态"], ...Object.entries(stages)]}
          />
          <span className="badge">已选 {chosen.length}</span>
          <button
            className="btn"
            disabled={busy || !eligible}
            onClick={() => edit(chosen)}
          >
            批量编辑
          </button>
          {c.owner && (
            <>
              <button
                className="btn"
                disabled={!eligible || busy}
                onClick={() => approve(chosen)}
              >
                批量审核
              </button>
              <button
                className="btn primary"
                disabled={
                  busy ||
                  !chosen.length ||
                  chosen.some((d) => d.status !== "approved") ||
                  c.paused
                }
                onClick={() => openPlan(chosen)}
              >
                <CalendarClock size={16} />
                定时铺货
              </button>
              <button
                className="btn"
                disabled={
                  busy ||
                  !chosen.length ||
                  chosen.some((d) => d.status !== "queued")
                }
                onClick={() => dispatch({ op: "cancel", refs: refs(chosen) })}
              >
                取消排期
              </button>
            </>
          )}
        </div>
        <div className="scroll draftList">
          <table>
            <thead>
              <tr>
                <th>
                  <input
                    aria-label="全选"
                    type="checkbox"
                    checked={all}
                    onChange={() =>
                      select(all ? [] : rows.slice(0, 30).map((x) => x.id))
                    }
                  />
                </th>
                {[
                  "标题 / SKU",
                  "售价",
                  "贡献利润",
                  "数量",
                  "状态",
                  "计划送审 · PT",
                  "操作",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const calc = economics(d);
                return (
                  <tr key={d.id} onClick={() => edit([d])}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={"选择 " + d.sku}
                        checked={ids.includes(d.id)}
                        disabled={chosen.length >= 30 && !ids.includes(d.id)}
                        onChange={() =>
                          select(
                            ids.includes(d.id)
                              ? ids.filter((x) => x !== d.id)
                              : [...ids, d.id],
                          )
                        }
                      />
                    </td>
                    <td className="text-left">
                      <button className="itemName">
                        {d.title}
                        <small className="block">
                          {d.sku} · {d.origin === "ai" ? "AI" : "模板"} · v
                          {d.rev}
                        </small>
                      </button>
                    </td>
                    <td>{usd(d.price)}</td>
                    <td className={calc?.pass ? "good" : "amber"}>
                      {calc ? usd(calc.normal) : "待补充"}
                    </td>
                    <td>
                      {units(d).reduce((n, u) => n + u.quantity, 0)}
                      {d.variants && (
                        <small className="block">{units(d).length} SKU</small>
                      )}
                    </td>
                    <td>
                      <span
                        className={
                          ["blocked", "unknown", "rejected"].includes(d.status)
                            ? "tag"
                            : "badge"
                        }
                      >
                        {!c.live && d.status === "listed"
                          ? "模拟上架"
                          : stages[d.status]}
                      </span>
                    </td>
                    <td>{d.at ? pt(d.at).replace("T", " ") : "—"}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="toolbar justify-end">
                        <button className="link" onClick={() => edit([d])}>
                          详情
                        </button>
                        {c.owner &&
                          editable(d) &&
                          (d.status === "approved" ? (
                            <button
                              className="btn"
                              disabled={busy || c.paused}
                              onClick={() => openPlan([d])}
                            >
                              排期
                            </button>
                          ) : (
                            <button
                              className="btn"
                              disabled={busy}
                              onClick={() => approve([d])}
                            >
                              审核
                            </button>
                          ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <div className="empty">
            <BookOpen size={28} />
            <b>{tasks ? "暂无匹配的铺货任务" : "暂无匹配的草稿"}</b>
            <button className="link" onClick={() => go(tasks ? 8 : 10)}>
              {tasks ? "前往草稿箱" : "从货源生成草稿"}
              <ArrowRight size={14} />
            </button>
          </div>
        )}
      </article>
      {editing && (
        <Sheet
          title={
            current
              ? "商品详情 · " + stages[current.status]
              : "批量编辑 " + editing.length + " 款"
          }
          close={() => edit(undefined)}
        >
          {current && (
            <>
              <div className="notice">
                <b>
                  {current.offer.title} · {current.offer.variant}
                </b>
                <p>
                  {current.offer.supplier} · {usd(costOf(current.offer))} / 件 ·
                  库存 {current.offer.stock}
                </p>
                <small>{current.offer.facts}</small>
              </div>
              {current.reason && (
                <p className="notice amber">{current.reason}</p>
              )}
              {current.remote && <p>平台编号 {current.remote}</p>}
              {editable(current) &&
                c.offers.some(
                  (o) =>
                    o.id === current.offer.id &&
                    !o.demo &&
                    o.updated !== current.offer.updated,
                ) && (
                  <button
                    className="btn mb-3"
                    disabled={busy}
                    onClick={() => {
                      if (
                        confirm(
                          "将采用新成本、重量与库存，并清除已有审批，继续？",
                        )
                      )
                        void dispatch({ op: "renew", refs: refs([current]) });
                    }}
                  >
                    采用最新报价并重审
                  </button>
                )}
              {editable(current) && check(current) && (
                <p className="notice amber">{check(current)}</p>
              )}
            </>
          )}
          {current && !editable(current) ? (
            <>
              <h3>{current.title}</h3>
              {units(current).map((u) => (
                <p key={u.sku}>
                  {u.value} {u.secondary} · {u.sku} · {usd(u.price)} ×{" "}
                  {u.quantity}
                </p>
              ))}
              <p className="sub whitespace-pre-wrap">{current.description}</p>
              {c.owner && latest?.status === "queued" && (
                <button
                  className="btn"
                  onClick={() =>
                    dispatch({ op: "cancel", refs: refs([latest]) })
                  }
                >
                  取消本次排期
                </button>
              )}
              {c.owner && latest?.status === "review" && (
                <button
                  className="btn"
                  onClick={() =>
                    dispatch({ op: "check", refs: refs([latest]) })
                  }
                >
                  立即回查
                </button>
              )}
            </>
          ) : (
            <form
              className="fields"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget),
                  patch: Record<string, unknown> = {};
                for (const [name, value] of f.entries()) {
                  if (name.startsWith("_") || name.startsWith("dim")) continue;
                  if (!current && !value) continue;
                  patch[name] = ["shipping", "price", "other"].includes(name)
                    ? Math.round(Number(value) * 100)
                    : name === "quantity"
                      ? Number(value)
                      : value;
                }
                if (current) patch.variants = variantPatch(f);
                if (current && c.live)
                  patch.dimensions = [1, 2, 3].map((i) =>
                    Number(f.get("dim" + i)),
                  );
                if (
                  !current &&
                  !confirm(
                    "确认批量更新 " +
                      editing.length +
                      " 款商品？已有审批将失效。",
                  )
                )
                  return;
                await dispatch({ op: "edit", refs: refs(editing), patch });
              }}
            >
              {current ? (
                <>
                  <label>
                    英文标题
                    <input
                      name="title"
                      required
                      maxLength={180}
                      defaultValue={current.title}
                    />
                  </label>
                  <label>
                    英文描述
                    <textarea
                      required
                      name="description"
                      rows={5}
                      defaultValue={current.description}
                    />
                  </label>
                  <label>
                    商家 SKU
                    <input name="sku" required defaultValue={current.sku} />
                  </label>
                </>
              ) : (
                <small>留空的字段不会被修改，金额单位为美元。</small>
              )}
              <div className="grid grid-cols-2 gap-3">
                {(["price", "quantity", "shipping", "other"] as const).map(
                  (k, i) => (
                    <label key={k}>
                      {["售价 $", "上架数量", "运费及清关 $", "其他费用 $"][i]}
                      <input
                        name={k}
                        required={!!current}
                        min={k === "quantity" ? 1 : k === "price" ? 0.01 : 0}
                        type="number"
                        step={i === 1 ? "1" : "0.01"}
                        defaultValue={
                          current?.[k] != null
                            ? current[k] / (i === 1 ? 1 : 100)
                            : ""
                        }
                      />
                    </label>
                  ),
                )}
              </div>
              {current && (
                <>
                  <VariantFields d={current} />
                  <Photo c={c} d={current} send={send} />
                </>
              )}
              {c.live && (
                <>
                  {(["category", "brand", "warehouse"] as const).map((k, i) => (
                    <label key={k}>
                      {["叶子类目 ID", "品牌 ID", "仓库 ID"][i]}
                      <input name={k} defaultValue={current?.[k]} />
                    </label>
                  ))}
                  {current && (
                    <>
                      <div className="grid grid-cols-3 gap-2">
                        {[1, 2, 3].map((i) => (
                          <label key={i}>
                            {["长", "宽", "高"][i - 1]} cm
                            <input
                              type="number"
                              required
                              min={1}
                              name={"dim" + i}
                              defaultValue={current.dimensions?.[i - 1]}
                            />
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}
              <button disabled={busy} className="btn primary">
                保存修改
              </button>
              {current && c.owner && (
                <button
                  type="button"
                  className="btn amber"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("确认移除此草稿并释放匹配的货源？"))
                      void dispatch({ op: "remove", refs: refs([current]) });
                  }}
                >
                  移除草稿
                </button>
              )}
            </form>
          )}
          {error && <p className="notice amber">{error}</p>}
          {current && (
            <div className="mt-5">
              <h3>操作记录</h3>
              {(latest ?? current).history.map((h, i) => (
                <div className="entry" key={i}>
                  {h.event}
                  <small>
                    {time(h.time)} · {h.actor}
                  </small>
                </div>
              ))}
            </div>
          )}
        </Sheet>
      )}
      {plan && (
        <Sheet title="确认定时铺货" close={() => schedule(undefined)}>
          <div className="notice">
            {c.live
              ? "将提交到真实店铺 " + (c.target || "（未绑定）")
              : "仅模拟发布，不会上传至 TikTok Shop"}
            <p>按美西时间送审，平台通过后才会上架。</p>
          </div>
          {plan.map((x) => (
            <p className="entry" key={x.id}>
              {x.title}
              <b>
                {usd(x.price)} × {x.quantity}
              </b>
            </p>
          ))}
          <form
            className="fields"
            onSubmit={async (e) => {
              e.preventDefault();
              const at = toUTC(when);
              if (!at || at < Date.now()) {
                alert(
                  "请填写有效的未来美西时间，避开夏令时切换的重复或缺失时段",
                );
                return;
              }
              if (
                c.live &&
                !confirm(
                  "确认向 " +
                    c.target +
                    " 实际提交 " +
                    plan.length +
                    " 款商品？",
                )
              )
                return;
              if (
                await dispatch({
                  op: "schedule",
                  refs: refs(plan),
                  at,
                  target: c.target,
                })
              )
                go(9);
            }}
          >
            <label>
              送审时间 · America/Los_Angeles
              <input
                type="datetime-local"
                required
                value={when}
                onChange={(e) => change(e.target.value)}
              />
            </label>
            <small>
              可预约未来 7 天。进程停机期间不会执行，延误超过 15 分钟将拦截。
            </small>
            {error && <p className="amber">{error}</p>}
            {(!c.allowLive || !c.target) && (
              <p>请先核对店铺授权及服务端发布开关。</p>
            )}
            <button
              className="btn primary"
              disabled={busy || !c.allowLive || !c.target}
            >
              <Check size={16} />
              确认排期
            </button>
            {!c.live && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={async () => {
                  if (
                    await dispatch({
                      op: "schedule",
                      refs: refs(plan),
                      at: Date.now() + 5000,
                      target: "demo",
                    })
                  )
                    go(9);
                }}
              >
                5 秒后模拟送审
              </button>
            )}
          </form>
        </Sheet>
      )}
    </>
  );
}
