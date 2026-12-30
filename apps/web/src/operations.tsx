import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ReceiptText } from "lucide-react";
import { Sheet } from "./ui";
import { usd } from "../../../packages/domain/index";
import {
  quote,
  tariff,
  type Tariff,
  type OperationsView,
} from "../../../packages/domain/operations";
type Row = OperationsView["rows"][number];
const amount = (n?: number | null) => (n == null ? "—" : usd(n));
const fields = {
  grams: "实重 g",
  length: "长 cm",
  width: "宽 cm",
  height: "高 cm",
  divisor: "材积系数 cm³/kg",
  step: "计费步长 g",
  first: "首段 $",
  extra: "每续段 $",
  surcharge: "附加费 $",
};
function stage(r: Row) {
  const l = r.ledger;
  if (l.fifo) return "FIFO 核销";
  if (l.job) return l.job.kind === "buy" ? "待自动采购" : "待自动购单";
  if (l.label) return l.tracking ? "已购面单" : "面单待核实";
  if (l.received) return "已到仓";
  if (l.buy)
    return ["pending", "unknown"].includes(l.buy) ? "采购待核实" : "待到仓";
  return l.plan ? "待采购" : "待建计划";
}
type Run = (a: object) => Promise<void>;
function Plan({ row, b, run }: { row: Row; b: OperationsView; run: Run }) {
  const item = row.source!,
    plan = row.ledger.plan;
  const [t, set] = useState<Tariff>(
    plan?.tariff ?? {
      grams: item.grams,
      length: item.dim?.[0] ?? 20,
      width: item.dim?.[1] ?? 15,
      height: item.dim?.[2] ?? 10,
      divisor: 6000,
      step: 500,
      first: b.live ? 0 : 450,
      extra: b.live ? 0 : 180,
      surcharge: 0,
    },
  );
  const result = tariff.safeParse(t).success ? quote(t) : null;
  return (
    <form
      className="fields"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget),
          autoBuy = f.has("auto");
        if (
          autoBuy &&
          !confirm("授权下次同步后向 1688 采购 " + item.purchaseQty + " 件？")
        )
          return;
        void run({
          op: "plan",
          spec: f.get("spec"),
          rate: "",
          tariff: t,
          autoBuy,
        });
      }}
    >
      <b>
        1688 · {item.offerId} · 采购 {item.purchaseQty} 件 · 预计{" "}
        {usd(item.budget)}
      </b>
      {item.qty < item.purchaseQty && (
        <p className="notice amber">
          起订 {item.moq} 件，订单用 {item.qty} 件，余下{" "}
          {item.purchaseQty - item.qty} 件备货。实际成本仅填本单分摊金额。
        </p>
      )}
      <label>
        1688 规格 specId
        <input
          name="spec"
          required
          defaultValue={plan?.spec ?? (b.live ? "" : "demo")}
        />
      </label>
      <div className="toolbox">
        <b>运费试算 · 按整包计费</b>
        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(fields) as (keyof Tariff)[]).map((k) => {
            const money = ["first", "extra", "surcharge"].includes(k);
            return (
              <label key={k}>
                {fields[k]}
                <input
                  type="number"
                  required
                  min={money ? 0 : 1}
                  step={money ? ".01" : "1"}
                  defaultValue={money ? t[k] / 100 : t[k]}
                  onChange={(e) =>
                    set({
                      ...t,
                      [k]: Math.round(
                        Number(e.target.value) * (money ? 100 : 1),
                      ),
                    })
                  }
                />
              </label>
            );
          })}
        </div>
        {result && (
          <div className="between">
            <small>
              材积 {result.volume} g · 计费 {result.billed} g
            </small>
            <b>{usd(result.cost)}</b>
          </div>
        )}
        <small>
          按实重和材积重较大值向上取整。试算金额作为购买面单的最高限额。
        </small>
      </div>
      <label>
        <span>
          <input
            style={{ width: 16, minHeight: 0, height: 16 }}
            type="checkbox"
            name="auto"
            disabled={!b.poll || !b.buy}
          />{" "}
          定时同步后自动采购
        </span>
      </label>
      <button className="btn primary" disabled={!result}>
        保存采购计划
      </button>
    </form>
  );
}
function Panel({
  row: r,
  b,
  run,
  go,
}: {
  row: Row;
  b: OperationsView;
  run: Run;
  go: (n: number) => void;
}) {
  const l = r.ledger,
    c = l.costs,
    s = l.settlement;
  const confirmed = (op: string, message: string) => {
    if (confirm(message)) void run({ op });
  };
  return (
    <div className="grid gap-4 break-words">
      <div className="between">
        <b>{l.fifo ? r.id : r.source?.sku + " × " + (r.source?.qty ?? "—")}</b>
        <span className="badge">{stage(r)}</span>
      </div>
      {l.fifo && (
        <section className="profit9">
          <small>订单利润 · USD</small>
          <strong
            className={
              r.summary.profit !== null && r.summary.profit < 0 ? "amber" : ""
            }
          >
            {r.summary.profit === null ? "待核算" : usd(r.summary.profit)}
          </strong>
          <small>
            结算净额 {amount(s?.net)} · 批次成本{" "}
            {amount(
              l.fifo.purchase != null && l.fifo.freight != null
                ? l.fifo.purchase + l.fifo.freight
                : null,
            )}{" "}
            · 额外支出{" "}
            {amount(l.extras ? l.extras.last + l.extras.other : null)}
          </small>
        </section>
      )}
      {r.summary.alerts.map((a) => (
        <p className="amber" key={a}>
          {a}
        </p>
      ))}
      {l.job && b.owner && (
        <button className="btn" onClick={() => run({ op: "cancelJob" })}>
          取消自动任务
        </button>
      )}
      {l.buy && <p>1688 采购单 · {l.buy}</p>}
      {l.label && (
        <p>
          {l.label.startsWith("DHL-") ? "DHL Express" : "Shippo 交易"} ·{" "}
          {l.label}
          <br />
          运单 · {l.tracking ?? "待核对"} · {amount(l.charge)}
        </p>
      )}
      {l.received && b.owner && !l.job && !l.label && (
        <button className="btn" onClick={() => go(13)}>
          前往跨境物流报价 <ArrowUpRight size={14} />
        </button>
      )}
      {l.tracking && b.owner && (
        <button className="btn" onClick={() => go(11)}>
          前往订单履约 <ArrowUpRight size={14} />
        </button>
      )}
      {b.owner &&
        !l.fifo &&
        !l.job &&
        !l.label &&
        (r.block ? (
          <small>{r.block}</small>
        ) : (
          <>
            {!l.buy && <Plan row={r} b={b} run={run} />}
            {l.plan && !l.buy && (
              <button
                disabled={!b.buy}
                className="btn"
                onClick={() =>
                  confirmed(
                    "buy",
                    "向 1688 采购 " +
                      l.plan!.purchaseQty +
                      " 件，收件地为配置的集运仓，继续？",
                  )
                }
              >
                提交采购 · {l.plan.spec}
              </button>
            )}
            {l.buy && !["pending", "unknown"].includes(l.buy) && (
              <form
                className="fields"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget),
                    autoLabel = f.has("auto");
                  if (
                    autoLabel &&
                    !confirm("授权定时同步后按已保存的运费上限购买面单？")
                  )
                    return;
                  void run({
                    op: "receive",
                    rate: f.get("rate") || undefined,
                    autoLabel,
                  });
                }}
              >
                <small>
                  完成付款并核实到仓后，核对包裹与报价。运费上限{" "}
                  {amount(l.plan && quote(l.plan.tariff).cost)}
                </small>
                {b.live && (
                  <label>
                    Shippo Rate ID · 走 DHL 直连时留空
                    <input name="rate" defaultValue={l.plan?.rate} />
                  </label>
                )}
                <label>
                  <span>
                    <input
                      type="checkbox"
                      name="auto"
                      style={{ width: 16, height: 16, minHeight: 0 }}
                      disabled={!b.label || !b.poll}
                    />{" "}
                    定时同步后自动购买面单
                  </span>
                </label>
                <button className="btn">
                  {l.received ? "更新到仓信息" : "确认已到仓"}
                </button>
              </form>
            )}
            {l.received && (
              <button
                className="btn primary"
                disabled={!b.label}
                onClick={() =>
                  confirmed("label", "确认使用已保存的报价购买面单？")
                }
              >
                购买面单
              </button>
            )}
          </>
        ))}
      {l.fifo ? (
        <div className="toolbox">
          <b>先进先出 · 批次成本</b>
          {l.fifo.parts.map((p, i) => (
            <section key={i} className="grid gap-1">
              <b>
                {p.sku} × {p.qty} · 仓 {p.center}
              </b>
              <small>
                批次 {p.lot.slice(0, 8)} · {p.po} · 箱 {p.carton}
                <br />
                入库 {p.inbound} · 凭证 {p.invoice ?? "待入账"}
              </small>
              <small>
                采购 {amount(p.purchase)} · 头程 {amount(p.freight)}
              </small>
            </section>
          ))}
          <b>
            采购合计 {amount(l.fifo.purchase)} · 头程合计{" "}
            {amount(l.fifo.freight)}
          </b>
          <small>
            仅填写结算净额之外的实际支出。平台已扣或无额外支出时确认填 0。
            {l.costs ? "原手工成本保留，当前使用批次成本。" : ""}
          </small>
          <form
            className="fields"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run({
                op: "extras",
                extras: {
                  last: Math.round(Number(f.get("last")) * 100),
                  other: Math.round(Number(f.get("other")) * 100),
                },
              });
            }}
          >
            <label>
              未扣尾程及仓配 USD
              <input
                name="last"
                type="number"
                required
                min="0"
                step=".01"
                defaultValue={l.extras ? l.extras.last / 100 : ""}
              />
            </label>
            <label>
              其他平台外成本 USD
              <input
                name="other"
                type="number"
                required
                min="0"
                step=".01"
                defaultValue={l.extras ? l.extras.other / 100 : ""}
              />
            </label>
            <button className="btn">确认额外支出</button>
          </form>
        </div>
      ) : (
        <form
          className="fields"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const cost = (k: string) => Math.round(Number(f.get(k)) * 100);
            void run({
              op: "costs",
              costs: {
                purchase: cost("purchase"),
                shipment: cost("shipment"),
                other: cost("other"),
              },
            });
          }}
        >
          <b>实际成本 · USD</b>
          {(["purchase", "shipment", "other"] as const).map((k, i) => (
            <label key={k}>
              {
                ["本单分摊采购及国内运费", "国际物流及清关", "其他平台外费用"][
                  i
                ]
              }
              <input
                required
                name={k}
                type="number"
                min="0"
                step=".01"
                defaultValue={
                  c
                    ? c[k] / 100
                    : k === "shipment" && l.charge != null
                      ? l.charge / 100
                      : ""
                }
              />
            </label>
          ))}
          <button className="btn">保存实际成本</button>
        </form>
      )}
      <div className="toolbox">
        <b>TikTok 结算</b>
        {s && (
          <>
            <small>账单 {s.ids.join(" · ")}</small>
            <p>
              净额 {usd(s.net)} · 明细合计 {usd(s.detail)}
            </p>
            <p>
              差额 {amount(r.summary.difference)} · 订单利润{" "}
              {amount(r.summary.profit)}
            </p>
          </>
        )}
        {b.owner && (
          <button className="btn primary" onClick={() => run({ op: "settle" })}>
            {b.live ? "同步订单结算" : "模拟结算 · 按九折净额"}
          </button>
        )}
      </div>
    </div>
  );
}
export function Operations({
  path,
  api,
  go,
}: {
  path: string;
  api: <T>(path: string, payload?: object) => Promise<T>;
  go: (n: number) => void;
}) {
  const url = path + "/operations";
  const query = useQuery({
    queryKey: ["operations", path],
    queryFn: () => api<OperationsView>(url),
    refetchInterval: 12000,
  });
  const [id, open] = useState(""),
    [filter, choose] = useState(false),
    [q, set] = useState(""),
    [busy, lock] = useState(false),
    [msg, tell] = useState("");
  const b = query.data;
  if (!b || query.error)
    return <main>{query.error?.message ?? "读取采购与结算…"}</main>;
  const current = b.rows.find((r) => r.id === id);
  const warnings = b.rows.filter((r) => r.summary.alerts.length);
  const settled = b.rows.filter((r) => r.summary.profit !== null);
  const rows = (filter ? warnings : b.rows).filter((r) =>
    [
      r.id,
      r.source?.sku,
      r.ledger.buy,
      r.ledger.tracking,
      ...(r.ledger.fifo?.parts.flatMap((p) => [
        p.sku,
        p.po,
        p.lot,
        p.invoice,
        p.inbound,
        p.carton,
      ]) ?? []),
    ]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  async function run(a: object) {
    if (!current || busy) return;
    lock(true);
    tell("");
    try {
      await api(url, { ...a, id, rev: current.rev, target: b!.target });
      tell("已更新");
    } catch (e) {
      tell((e as Error).message);
    } finally {
      await query.refetch();
      lock(false);
    }
  }
  return (
    <main className="catalog">
      <div className="between flex-wrap gap-2">
        <h1>采购与结算</h1>
        <span className="badge">
          {b.live
            ? "采购" +
              (b.buy ? "开启" : "关闭") +
              " · 面单" +
              (b.label ? "开启" : "关闭")
            : "模拟环境 · 示例运价"}
        </span>
      </div>
      <div className="pipeline">
        {b.owner && (
          <button onClick={() => go(11)}>
            订单履约 <ArrowUpRight size={14} />
          </button>
        )}
        <span>
          {b.poll ? "定时同步已开启" : "自动任务需在订单履约开启定时同步"}
        </span>
      </div>
      <div className="kpi">
        {[
          ["订单", b.rows.length],
          ["预警订单", warnings.length],
          ["已核算", settled.length],
          [
            "已核算利润",
            settled.length
              ? usd(settled.reduce((n, r) => n + r.summary.profit!, 0))
              : "—",
          ],
        ].map(([k, v]) => (
          <section key={k}>
            <small>{k}</small>
            <strong>{v}</strong>
          </section>
        ))}
      </div>
      <article>
        <div className="toolbar mb-4 flex-wrap">
          <input
            placeholder="订单、SKU 或运单"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
          <button
            className={"btn " + (filter ? "primary" : "")}
            onClick={() => choose(!filter)}
          >
            {filter ? "查看全部" : "只看预警"}
          </button>
        </div>
        {!rows.length ? (
          <div className="empty">
            <ReceiptText />
            {b.rows.length ? "没有匹配订单" : "请先同步履约订单"}
          </div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {[
                    "订单",
                    "SKU",
                    "采购进度",
                    "结算净额",
                    "订单利润",
                    "预警",
                    "操作",
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="break-all">
                      <small className="block md:hidden">订单</small>
                      {r.id}
                    </td>
                    <td className="break-all">
                      <small className="block md:hidden">SKU</small>
                      {r.source?.sku ||
                        [
                          ...new Set(r.ledger.fifo?.parts.map((p) => p.sku)),
                        ].join(" / ") ||
                        "—"}
                    </td>
                    <td className="break-all">
                      <small className="block md:hidden">采购进度</small>
                      {stage(r)}
                    </td>
                    <td className="break-all">
                      <small className="block md:hidden">结算净额</small>
                      {amount(r.ledger.settlement?.net)}
                    </td>
                    <td className="break-all">
                      <small className="block md:hidden">订单利润</small>
                      {amount(r.summary.profit)}
                    </td>
                    <td>
                      <small className="block md:hidden">预警</small>
                      <span className={r.summary.alerts.length ? "amber" : ""}>
                        {r.summary.alerts[0] || "—"}
                      </span>
                    </td>
                    <td>
                      <button
                        className="btn"
                        onClick={() => {
                          open(r.id);
                          tell("");
                        }}
                      >
                        处理订单
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
      {current && (
        <Sheet
          title={id}
          close={() => {
            if (!busy) open("");
          }}
        >
          <fieldset className="min-w-0" disabled={busy}>
            <div role="status" className="sticky top-0 z-10 bg-[var(--bg)]">
              {busy ? "正在处理…" : msg}
            </div>
            <Panel key={current.rev} row={current} b={b} run={run} go={go} />
          </fieldset>
        </Sheet>
      )}
    </main>
  );
}
