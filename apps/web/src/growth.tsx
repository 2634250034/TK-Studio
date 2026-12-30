import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { usd } from "../../../packages/domain/index";
import type { Role } from "../../../packages/domain/workbench";
import type {
  AdSpendRow,
  RuleRecord,
  RuleSimulation,
  SkuAdAllocation,
} from "../../../packages/domain/growth";
import type { AlertRecord, JobRecord } from "../../../packages/db/runtime";
import { Picker, Sheet } from "./ui";

type ApiFn = <T>(path: string, payload?: object) => Promise<T>;

type OverviewResponse = {
  days: number;
  combined: {
    gmv: number;
    count: number;
    refunds: number;
    refundRate: number;
    contribution: number;
    missing: number;
    adSpend: number;
    netAfterAds: number;
    openAlerts: number;
  };
  shops: {
    org: string;
    shop: string;
    name: string;
    access: Role;
    start: string;
    end: string;
    gmv: number;
    count: number;
    refunds: number;
    refundRate: number;
    contribution: number;
    missing: number;
    adSpend: number;
    netAfterAds: number;
    openAlerts: number;
  }[];
};

export function MultiShopOverview({
  api,
  selectShop,
}: {
  api: ApiFn;
  selectShop: (key: string) => void;
}) {
  const [days, setDays] = useState("28");
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["overview", days],
    queryFn: () => api<OverviewResponse>("overview?days=" + days),
  });
  if (!data) return <main>{error?.message || "正在汇总多店数据…"}</main>;

  const chartData = data.shops.map((s) => ({
    name: s.name,
    支付总额: Number((s.gmv / 100).toFixed(2)),
    贡献利润: Number((s.contribution / 100).toFixed(2)),
    广告后贡献: Number((s.netAfterAds / 100).toFixed(2)),
  }));

  return (
    <main>
      <div className="between gap-3 flex-wrap">
        <h1>多店总览</h1>
        <div className="toolbar">
          <Picker
            label="统计区间"
            value={days}
            onChange={setDays}
            items={["7", "14", "28", "56"].map((d) => [d, "近 " + d + " 天"])}
          />
          <button
            className="btn"
            disabled={isFetching}
            onClick={() => refetch()}
          >
            <RefreshCw size={14} />
            刷新
          </button>
        </div>
      </div>
      <p className="sub">
        仅汇总当前账号已授权的 {data.shops.length} 家店铺 · USD
      </p>

      <div className="kpi">
        <section>
          <small>合并支付总额</small>
          <strong>{usd(data.combined.gmv)}</strong>
          <small>{data.combined.count} 笔支付订单</small>
        </section>
        <section>
          <small>合并已知贡献</small>
          <strong>{usd(data.combined.contribution)}</strong>
          <small>
            {data.combined.missing
              ? `${data.combined.missing} 单缺成本已排除`
              : "全部订单已录成本"}
          </small>
        </section>
        <section>
          <small>广告消耗 / 扣广贡献</small>
          <strong>{usd(data.combined.netAfterAds)}</strong>
          <small>广告支出 {usd(data.combined.adSpend)}</small>
        </section>
        <section>
          <small>退款率 / 待处理告警</small>
          <strong>{data.combined.refundRate.toFixed(2)}%</strong>
          <small>
            {data.combined.openAlerts > 0 ? (
              <em className="amber">{data.combined.openAlerts} 条待处理告警</em>
            ) : (
              <em className="good">暂无未处理告警</em>
            )}
          </small>
        </section>
      </div>

      <article className="mb-4">
        <div className="between">
          <h2>各店 GMV 与贡献对比（USD）</h2>
          <small>按各自账本最近 {data.days} 天</small>
        </div>
        <div className="mt-4 h-60">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              margin={{ left: 0, right: 16, top: 8, bottom: 0 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--line)"
                strokeDasharray="3 4"
              />
              <XAxis
                dataKey="name"
                tickLine={false}
                axisLine={false}
                fontSize={12}
                stroke="var(--muted)"
              />
              <YAxis
                width={52}
                tickLine={false}
                axisLine={false}
                fontSize={11}
                stroke="var(--muted)"
              />
              <Tooltip
                contentStyle={{
                  background: "var(--menu)",
                  border: "1px solid var(--edge)",
                  borderRadius: 14,
                  backdropFilter: "blur(18px)",
                  boxShadow: "var(--shadow)",
                }}
              />
              <Bar dataKey="支付总额" fill="var(--accent)" radius={[8, 8, 0, 0]} />
              <Bar dataKey="贡献利润" fill="var(--accent-2)" radius={[8, 8, 0, 0]} />
              <Bar dataKey="广告后贡献" fill="var(--good)" radius={[8, 8, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </article>

      <article>
        <div className="between">
          <h2>店铺明细对比</h2>
          <small>点击进入对应店铺</small>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>店铺</th>
                <th>统计窗口</th>
                <th>订单数</th>
                <th>支付总额</th>
                <th>已知贡献</th>
                <th>广告支出</th>
                <th>扣广贡献</th>
                <th>缺成本</th>
                <th>告警</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.shops.map((s) => (
                <tr
                  key={s.org + "/" + s.shop}
                  onClick={() => selectShop(s.org + "/" + s.shop)}
                >
                  <td>
                    <b>{s.name}</b>
                    <small className="block">
                      {s.org}/{s.shop}
                    </small>
                  </td>
                  <td>
                    {s.start} ~ {s.end}
                  </td>
                  <td>{s.count}</td>
                  <td>{usd(s.gmv)}</td>
                  <td>{usd(s.contribution)}</td>
                  <td>{usd(s.adSpend)}</td>
                  <td>{usd(s.netAfterAds)}</td>
                  <td>
                    <span className={s.missing ? "tag" : "badge"}>
                      {s.missing ? s.missing + " 单" : "已齐"}
                    </span>
                  </td>
                  <td>
                    <span className={s.openAlerts ? "tag" : "badge"}>
                      {s.openAlerts}
                    </span>
                  </td>
                  <td>
                    <ArrowUpRight size={15} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </main>
  );
}

type AdsResponse = {
  rows: AdSpendRow[];
  allocation: {
    totalSpendCents: number;
    totalAdGmvCents: number;
    unallocatedCents: number;
    overallRoas: number | null;
    rows: SkuAdAllocation[];
  };
};

export function AdsPage({
  path,
  shopName,
  access,
  api,
}: {
  path: string;
  shopName: string;
  access: Role;
  api: ApiFn;
}) {
  const canWrite = access === "owner" || access === "finance";
  const { data, error, refetch } = useQuery({
    queryKey: ["ads", path],
    queryFn: () => api<AdsResponse>(path + "/ads"),
  });
  const [drawer, setDrawer] = useState(false);
  const [reportDate, setReportDate] = useState("2026-12-28");
  const [campaign, setCampaign] = useState("US-GMV-Max");
  const [sku, setSku] = useState("");
  const [spendUsd, setSpendUsd] = useState("120.00");
  const [gmvUsd, setGmvUsd] = useState("540.00");
  const [csv, setCsv] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  if (!data) return <main>{error?.message || "正在读取广告数据…"}</main>;

  async function submitManual() {
    setBusy(true);
    setMsg("");
    try {
      const spendCents = Math.round(Number(spendUsd) * 100);
      const gmvCents = Math.round(Number(gmvUsd) * 100);
      if (!Number.isFinite(spendCents) || spendCents < 0 || !Number.isFinite(gmvCents) || gmvCents < 0)
        throw Error("请输入有效的美元金额");
      const r = await api<{ added: number; updated: number }>(
        path + "/ads/import",
        { rows: [{ reportDate, campaign, sku: sku.trim(), spendCents, gmvCents }] },
      );
      setMsg(`已保存（新增 ${r.added}，更新 ${r.updated}）`);
      setDrawer(false);
      await refetch();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitCsv() {
    setBusy(true);
    setMsg("");
    try {
      const r = await api<{ added: number; updated: number }>(
        path + "/ads/import",
        { csv },
      );
      setMsg(`CSV 导入完成（新增 ${r.added}，更新 ${r.updated}）`);
      setCsv("");
      setDrawer(false);
      await refetch();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <div className="between gap-3 flex-wrap">
        <h1>广告分摊</h1>
        <div className="toolbar">
          <span className="badge">{shopName} · USD</span>
          {canWrite && (
            <button className="btn primary" onClick={() => setDrawer(true)}>
              <Plus size={15} />
              录入 / 导入广告费
            </button>
          )}
        </div>
      </div>
      <p className="sub">
        指定 SKU 的广告费直接归属该商品；店铺级广告费（SKU 留空）按支付总额占比精确分摊至分。
      </p>
      {msg && (
        <div className="notice" role="status">
          {msg}
        </div>
      )}

      <div className="kpi">
        <section>
          <small>广告总支出</small>
          <strong>{usd(data.allocation.totalSpendCents)}</strong>
          <small>共 {data.rows.length} 条记录</small>
        </section>
        <section>
          <small>广告归因成交</small>
          <strong>{usd(data.allocation.totalAdGmvCents)}</strong>
          <small>来自导入广告报表</small>
        </section>
        <section>
          <small>整体广告 ROAS</small>
          <strong>
            {data.allocation.overallRoas === null
              ? "—"
              : data.allocation.overallRoas.toFixed(2) + "x"}
          </strong>
          <small>归因成交 / 广告支出</small>
        </section>
        <section>
          <small>未分摊余额</small>
          <strong>{usd(data.allocation.unallocatedCents)}</strong>
          <small>
            {data.allocation.unallocatedCents > 0 ? "无对应订单可分摊" : "已全部分摊"}
          </small>
        </section>
      </div>

      <article className="mb-4">
        <div className="between">
          <h2>SKU 维度广告分摊与净贡献</h2>
          <small>扣除广告后的真实商品贡献</small>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>商品 / SKU</th>
                <th>订单数</th>
                <th>支付总额</th>
                <th>广告前贡献</th>
                <th>直投广告</th>
                <th>店铺均摊</th>
                <th>广告后贡献</th>
                <th>全站 ROAS</th>
              </tr>
            </thead>
            <tbody>
              {data.allocation.rows.map((r) => (
                <tr key={r.sku}>
                  <td>
                    <b>{r.title}</b>
                    <small className="block">{r.sku}</small>
                  </td>
                  <td>{r.orders}</td>
                  <td>{usd(r.gmvCents)}</td>
                  <td>{usd(r.contributionBeforeAds)}</td>
                  <td>{usd(r.directAdCents)}</td>
                  <td>{usd(r.sharedAdCents)}</td>
                  <td>
                    <b className={r.contributionAfterAds >= 0 ? "good" : "amber"}>
                      {usd(r.contributionAfterAds)}
                    </b>
                  </td>
                  <td>{r.roas === null ? "—" : r.roas.toFixed(2) + "x"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      <article>
        <div className="between">
          <h2>已录入广告明细</h2>
          <small>按日期倒序</small>
        </div>
        <div className="scroll">
          {data.rows.length ? (
            <table>
              <thead>
                <tr>
                  <th>日期</th>
                  <th>广告系列</th>
                  <th>归属 SKU</th>
                  <th>消耗</th>
                  <th>归因 GMV</th>
                  <th>来源</th>
                  {canWrite && <th></th>}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.reportDate}</td>
                    <td>{r.campaign}</td>
                    <td>
                      <span className="badge">{r.sku || "全店均摊"}</span>
                    </td>
                    <td>{usd(r.spendCents)}</td>
                    <td>{usd(r.gmvCents)}</td>
                    <td>{r.source}</td>
                    {canWrite && (
                      <td>
                        <button
                          className="btn"
                          aria-label="删除广告记录"
                          onClick={async () => {
                            await api(path + "/ads/" + r.id + "/delete", {});
                            await refetch();
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty">
              <p>暂无广告费用记录，点击右上角录入或导入 CSV。</p>
            </div>
          )}
        </div>
      </article>

      {drawer && (
        <Sheet title="录入或导入广告费用" close={() => setDrawer(false)}>
          <div className="fields">
            <label>
              日期（YYYY-MM-DD）
              <input value={reportDate} onChange={(e) => setReportDate(e.target.value)} />
            </label>
            <label>
              广告系列名称
              <input value={campaign} onChange={(e) => setCampaign(e.target.value)} />
            </label>
            <label>
              归属 SKU（留空表示全店按 GMV 均摊）
              <input
                placeholder="例如 ST-01 或留空"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label>
                广告消耗（USD）
                <input value={spendUsd} onChange={(e) => setSpendUsd(e.target.value)} />
              </label>
              <label>
                归因 GMV（USD）
                <input value={gmvUsd} onChange={(e) => setGmvUsd(e.target.value)} />
              </label>
            </div>
            <button
              className="btn primary"
              disabled={busy}
              onClick={submitManual}
            >
              保存单条广告费
            </button>
          </div>
          <div className="fields border-t pt-5 mt-6">
            <label>
              或粘贴 CSV（表头：report_date,campaign,sku,spend_cents,gmv_cents）
              <textarea
                rows={4}
                placeholder={"report_date,campaign,sku,spend_cents,gmv_cents\n2026-12-28,GMV-Max,ST-01,8500,42000"}
                value={csv}
                onChange={(e) => setCsv(e.target.value)}
              />
            </label>
            <button
              className="btn"
              disabled={busy || !csv.trim()}
              onClick={submitCsv}
            >
              导入 CSV
            </button>
          </div>
        </Sheet>
      )}
    </main>
  );
}

const triggerLabels: Record<string, string> = {
  margin_drop: "SKU 贡献率低于 (%)",
  missing_cost: "缺成本订单超过 (笔)",
  refund_spike: "退款率超过 (%)",
};

const actionLabels: Record<string, string> = {
  raise_alert: "生成站内告警",
  pause_publish: "告警并提示暂停铺货",
};

export function AlertsAndRulesPage({
  path,
  shopName,
  access,
  api,
}: {
  path: string;
  shopName: string;
  access: Role;
  api: ApiFn;
}) {
  const [tab, setTab] = useState<"alerts" | "rules" | "jobs">("alerts");
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [newAlertOpen, setNewAlertOpen] = useState(false);
  const [newRuleOpen, setNewRuleOpen] = useState(false);
  const [simResult, setSimResult] = useState<{
    ruleName: string;
    sim: RuleSimulation;
  } | null>(null);
  const [msg, setMsg] = useState("");

  // Alert form state
  const [aSeverity, setASeverity] = useState<"info" | "warn" | "critical">("warn");
  const [aCategory, setACategory] = useState("manual");
  const [aTitle, setATitle] = useState("");
  const [aReason, setAReason] = useState("");

  // Rule form state
  const [rName, setRName] = useState("低毛利预警");
  const [rTrigger, setRTrigger] = useState<"margin_drop" | "missing_cost" | "refund_spike">("margin_drop");
  const [rThreshold, setRThreshold] = useState("25");
  const [rAction, setRAction] = useState<"raise_alert" | "pause_publish">("raise_alert");

  const canAlert = ["owner", "operator", "finance"].includes(access);
  const canRule = ["owner", "operator"].includes(access);

  const alertsQuery = useQuery({
    queryKey: ["alerts", path, showAllAlerts],
    queryFn: () =>
      api<AlertRecord[]>(path + "/alerts" + (showAllAlerts ? "?all=true" : "")),
  });
  const rulesQuery = useQuery({
    queryKey: ["rules", path],
    queryFn: () => api<RuleRecord[]>(path + "/rules"),
  });
  const jobsQuery = useQuery({
    queryKey: ["jobs", path],
    queryFn: () => api<JobRecord[]>(path + "/jobs"),
  });

  return (
    <main>
      <div className="between gap-3 flex-wrap">
        <h1>待办与规则</h1>
        <div className="toolbar">
          <span className="badge">{shopName}</span>
          {tab === "alerts" && canAlert && (
            <button
              className="btn primary"
              onClick={() => setNewAlertOpen(true)}
            >
              <Bell size={15} />
              登记待办
            </button>
          )}
          {tab === "rules" && canRule && (
            <button
              className="btn primary"
              onClick={() => setNewRuleOpen(true)}
            >
              <Plus size={15} />
              新建规则
            </button>
          )}
        </div>
      </div>

      <div className="pipeline">
        {(
          [
            ["alerts", `今日待办 (${alertsQuery.data?.filter((a) => !a.resolvedAt).length ?? 0})`],
            ["rules", `自动化规则 (${rulesQuery.data?.length ?? 0})`],
            ["jobs", `后台任务 (${jobsQuery.data?.length ?? 0})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {msg && (
        <div className="notice" role="status">
          {msg}
        </div>
      )}

      {tab === "alerts" && (
        <article>
          <div className="between flex-wrap gap-2 mb-4">
            <h2>站内告警与今日待办</h2>
            <button
              className="btn"
              onClick={() => setShowAllAlerts((v) => !v)}
            >
              {showAllAlerts ? "仅看未处理" : "显示已关闭"}
            </button>
          </div>
          {alertsQuery.data?.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>级别</th>
                    <th>标题与说明</th>
                    <th>分类</th>
                    <th>状态</th>
                    <th>时间</th>
                    {canAlert && <th>操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {alertsQuery.data.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <span className={a.severity === "info" ? "badge" : "tag"}>
                          {a.severity === "critical"
                            ? "严重"
                            : a.severity === "warn"
                              ? "预警"
                              : "提示"}
                        </span>
                      </td>
                      <td>
                        <b>{a.title}</b>
                        <small className="block">{a.reason}</small>
                      </td>
                      <td>{a.category}</td>
                      <td>
                        {a.resolvedAt ? (
                          <span className="good">已关闭 ({a.resolvedBy})</span>
                        ) : (
                          <span className="amber">待处理</span>
                        )}
                      </td>
                      <td>{a.createdAt.slice(0, 16).replace("T", " ")}</td>
                      {canAlert && (
                        <td>
                          {!a.resolvedAt && (
                            <button
                              className="btn"
                              onClick={async () => {
                                await api(path + "/alerts/" + a.id + "/resolve", {});
                                setMsg("已关闭待办：" + a.title);
                                await alertsQuery.refetch();
                              }}
                            >
                              <CheckCircle2 size={14} />
                              标记已处理
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              <p>当前没有未处理的待办或告警。</p>
            </div>
          )}
        </article>
      )}

      {tab === "rules" && (
        <>
          {simResult && (
            <article className="mb-4">
              <div className="between">
                <h2>试运行结果 · {simResult.ruleName}</h2>
                <span className={simResult.sim.matched ? "tag" : "badge"}>
                  {simResult.sim.matched ? "命中规则" : "未命中"}
                </span>
              </div>
              <p className="sub">{simResult.sim.summary}</p>
              {simResult.sim.hits.length > 0 && (
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>对象标识</th>
                        <th>说明</th>
                        <th>命中指标</th>
                      </tr>
                    </thead>
                    <tbody>
                      {simResult.sim.hits.map((h) => (
                        <tr key={h.ref}>
                          <td>{h.ref}</td>
                          <td>{h.label}</td>
                          <td>{h.value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>
          )}
          <article>
            <div className="between mb-4">
              <h2>规则列表（支持试运行模拟，不触发外部写入）</h2>
            </div>
            {rulesQuery.data?.length ? (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>规则名称</th>
                      <th>触发条件</th>
                      <th>动作</th>
                      <th>版本</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rulesQuery.data.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <b>{r.name}</b>
                          <small className="block">
                            每日上限 {r.maxRunsPerDay} 次
                          </small>
                        </td>
                        <td>
                          {triggerLabels[r.trigger]} {r.threshold}
                        </td>
                        <td>{actionLabels[r.action]}</td>
                        <td>v{r.version}</td>
                        <td>
                          <span className={r.enabled ? "badge" : "tag"}>
                            {r.enabled ? "已启用" : "已停用"}
                          </span>
                        </td>
                        <td>
                          <div className="toolbar">
                            <button
                              className="btn"
                              onClick={async () => {
                                const res = await api<{
                                  simulation: RuleSimulation;
                                }>(path + "/rules/" + r.id + "/simulate", {
                                  execute: false,
                                });
                                setSimResult({
                                  ruleName: r.name,
                                  sim: res.simulation,
                                });
                              }}
                            >
                              <Play size={13} />
                              试运行
                            </button>
                            {canRule && (
                              <>
                                <button
                                  className="btn"
                                  onClick={async () => {
                                    const res = await api<{
                                      simulation: RuleSimulation;
                                      alert: AlertRecord | null;
                                    }>(path + "/rules/" + r.id + "/simulate", {
                                      execute: true,
                                    });
                                    setSimResult({
                                      ruleName: r.name,
                                      sim: res.simulation,
                                    });
                                    setMsg(
                                      res.alert
                                        ? "规则命中并已写入今日待办"
                                        : "规则未命中，未生成告警",
                                    );
                                    await Promise.all([
                                      alertsQuery.refetch(),
                                      rulesQuery.refetch(),
                                    ]);
                                  }}
                                >
                                  执行检查
                                </button>
                                <button
                                  className="btn"
                                  onClick={async () => {
                                    await api(path + "/rules/" + r.id + "/toggle", {
                                      enabled: !r.enabled,
                                    });
                                    await rulesQuery.refetch();
                                  }}
                                >
                                  {r.enabled ? "停用" : "启用"}
                                </button>
                                <button
                                  className="btn"
                                  aria-label="删除规则"
                                  onClick={async () => {
                                    await api(path + "/rules/" + r.id + "/delete", {});
                                    await rulesQuery.refetch();
                                  }}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty">
                <p>暂无自动化规则。可创建低毛利、缺成本或退款率预警规则并试运行。</p>
              </div>
            )}
          </article>
        </>
      )}

      {tab === "jobs" && (
        <article>
          <div className="between mb-4">
            <h2>后台任务队列（SKIP LOCKED 租约）</h2>
            <button className="btn" onClick={() => jobsQuery.refetch()}>
              <RefreshCw size={14} />
              刷新
            </button>
          </div>
          {jobsQuery.data?.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>任务类型</th>
                    <th>状态</th>
                    <th>代次 / 尝试</th>
                    <th>执行者</th>
                    <th>计划时间</th>
                    <th>最近错误</th>
                  </tr>
                </thead>
                <tbody>
                  {jobsQuery.data.map((j) => (
                    <tr key={j.id}>
                      <td>
                        <b>{j.kind}</b>
                        <small className="block">{j.dedupeKey || j.id.slice(0, 8)}</small>
                      </td>
                      <td>
                        <span className={j.state === "FAILED" ? "tag" : "badge"}>
                          {j.state}
                        </span>
                      </td>
                      <td>
                        g{j.generation} · {j.attempts}/{j.maxAttempts}
                      </td>
                      <td>{j.workerId || "—"}</td>
                      <td>{j.runAt.slice(0, 19).replace("T", " ")}</td>
                      <td>{j.lastError || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              <p>当前店铺暂无队列任务记录。</p>
            </div>
          )}
        </article>
      )}

      {newAlertOpen && (
        <Sheet title="登记待办 / 告警" close={() => setNewAlertOpen(false)}>
          <div className="fields">
            <label>
              级别
              <Picker
                label="告警级别"
                value={aSeverity}
                onChange={(v) => setASeverity(v as any)}
                items={[
                  ["info", "提示"],
                  ["warn", "预警"],
                  ["critical", "严重"],
                ]}
              />
            </label>
            <label>
              分类
              <input value={aCategory} onChange={(e) => setACategory(e.target.value)} />
            </label>
            <label>
              标题
              <input
                placeholder="例如：ST-01 补货审核"
                value={aTitle}
                onChange={(e) => setATitle(e.target.value)}
              />
            </label>
            <label>
              详细说明
              <textarea
                rows={3}
                value={aReason}
                onChange={(e) => setAReason(e.target.value)}
              />
            </label>
            <button
              className="btn primary"
              disabled={!aTitle.trim() || !aReason.trim()}
              onClick={async () => {
                await api(path + "/alerts", {
                  severity: aSeverity,
                  category: aCategory,
                  title: aTitle,
                  reason: aReason,
                });
                setATitle("");
                setAReason("");
                setNewAlertOpen(false);
                setMsg("已登记待办");
                await alertsQuery.refetch();
              }}
            >
              保存待办
            </button>
          </div>
        </Sheet>
      )}

      {newRuleOpen && (
        <Sheet title="新建自动化规则" close={() => setNewRuleOpen(false)}>
          <div className="fields">
            <label>
              规则名称
              <input value={rName} onChange={(e) => setRName(e.target.value)} />
            </label>
            <label>
              触发条件
              <Picker
                label="触发条件"
                value={rTrigger}
                onChange={(v) => setRTrigger(v as any)}
                items={[
                  ["margin_drop", "SKU 贡献率低于 (%)"],
                  ["missing_cost", "缺成本订单超过 (笔)"],
                  ["refund_spike", "退款率超过 (%)"],
                ]}
              />
            </label>
            <label>
              阈值（整数）
              <input
                type="number"
                value={rThreshold}
                onChange={(e) => setRThreshold(e.target.value)}
              />
            </label>
            <label>
              命中动作
              <Picker
                label="命中动作"
                value={rAction}
                onChange={(v) => setRAction(v as any)}
                items={[
                  ["raise_alert", "生成站内告警"],
                  ["pause_publish", "告警并提示暂停铺货"],
                ]}
              />
            </label>
            <button
              className="btn primary"
              disabled={!rName.trim()}
              onClick={async () => {
                await api(path + "/rules", {
                  name: rName,
                  trigger: rTrigger,
                  threshold: Number(rThreshold) || 0,
                  action: rAction,
                  enabled: true,
                  maxRunsPerDay: 5,
                });
                setNewRuleOpen(false);
                setMsg("规则已保存");
                await rulesQuery.refetch();
              }}
            >
              保存规则
            </button>
          </div>
        </Sheet>
      )}
    </main>
  );
}
