import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Truck, RefreshCw, PackageCheck, ArrowUpRight } from "lucide-react";
import { Picker, Sheet } from "./ui";
import type { Board, Carriers } from "../../../packages/domain/fulfillment";
import { pt } from "../../../packages/domain/listing";
type Row = Board["rows"][number];
const statuses: Record<string, string> = {
  AWAITING_SHIPMENT: "待发货",
  IN_TRANSIT: "运输中",
  DELIVERED: "已送达",
  COMPLETED: "已完成",
  CANCELLED: "已取消",
  ON_HOLD: "已冻结",
  UNPAID: "待付款",
  AWAITING_COLLECTION: "待揽收",
};
function stage(r: Row) {
  const p = r.parcel;
  if (p?.result)
    return {
      pending: "已提交 · 待核对",
      sent: "已回传",
      unknown: "结果待核对",
      failed: "平台拒绝",
    }[p.result];
  return r.tracking
    ? "已有运单"
    : r.block
      ? "不可发货"
      : p?.auto
        ? "自动回传中"
        : p
          ? "已登记"
          : "待登记";
}
export function Fulfillment({
  path,
  api,
  go,
}: {
  path: string;
  api: <T>(p: string, a?: object) => Promise<T>;
  go: (n: number) => void;
}) {
  const url = path + "/fulfillment";
  const query = useQuery({
    queryKey: ["orders-flow", path],
    queryFn: () => api<Board>(url),
    refetchInterval: 10000,
  });
  const [id, open] = useState(""),
    [busy, lock] = useState(false),
    [msg, tell] = useState(""),
    [q, search] = useState(""),
    [filter, choose] = useState("all"),
    [list, set] = useState<Carriers>([]),
    [provider, pick] = useState("");
  async function run(a: object) {
    lock(true);
    tell("");
    try {
      const r = await api<{ message?: string; providers?: Carriers }>(url, a);
      if (r.providers) {
        set(r.providers);
        pick(r.providers[0]?.id || "");
        if (!r.providers.length) tell("未找到可用承运商");
      } else {
        tell(r.message || "");
        set([]);
      }
    } catch (e) {
      tell((e as Error).message);
    } finally {
      await query.refetch();
      lock(false);
    }
  }
  const b = query.data;
  if (!b || query.error)
    return <main>{query.error?.message || "读取订单…"}</main>;
  const pending = b.rows.filter((r) => !r.block && !r.parcel?.result);
  const rows = (filter === "ready" ? pending : b.rows).filter((r) =>
    [r.id, r.tracking, r.parcel?.tracking, ...r.lines.map((l) => l.sku)]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  const x = b.rows.find((r) => r.id === id),
    p = x?.parcel;
  const info = msg || b.error;
  return (
    <main className="catalog">
      <div className="between flex-wrap gap-3">
        <h1>订单履约</h1>
        <span className="badge">
          {b.live
            ? b.enabled
              ? "真实回传已开启"
              : "真实回传已关闭"
            : "模拟环境 · 不会实际发货"}
        </span>
      </div>
      <div className="pipeline">
        <button onClick={() => go(9)}>
          铺货任务 <ArrowUpRight size={14} />
        </button>
        <span>
          同步至{" "}
          {b.cursor
            ? pt(b.cursor * 1000).replace("T", " ") + " PT"
            : "尚未同步"}
        </span>
        <span>{b.poll ? "每 5 分钟同步" : "手动同步"}</span>
      </div>
      <div className="kpi">
        {[
          ["已同步订单", b.rows.length],
          ["待处理", pending.length],
          ["自动回传中", pending.filter((r) => r.parcel?.auto).length],
          ["已回传", b.rows.filter((r) => r.parcel?.result === "sent").length],
        ].map(([label, n]) => (
          <section key={label}>
            <small>{label}</small>
            <strong>{n}</strong>
          </section>
        ))}
      </div>
      {info && !x && (
        <p role="status" className="notice">
          {info}
        </p>
      )}
      <article>
        <div className="toolbar flex-wrap mb-5">
          <input
            placeholder="搜索订单、运单或 SKU"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          <Picker
            label="筛选订单"
            items={[
              ["all", "全部订单"],
              ["ready", "待处理"],
            ]}
            value={filter}
            onChange={choose}
          />
          {b.owner && (
            <>
              <button
                className="btn"
                disabled={busy || !b.target}
                onClick={() => {
                  if (
                    !b.poll ||
                    confirm("停止同步并取消所有待自动回传的运单？")
                  )
                    void run({ op: "poll", enabled: !b.poll });
                }}
              >
                {b.poll ? "停止定时同步" : "开启定时同步"}
              </button>
              <button
                className="btn primary"
                disabled={busy || !b.target}
                onClick={() => run({ op: "sync" })}
              >
                <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
                {b.more ? "同步下一页" : "同步订单"}
              </button>
            </>
          )}
        </div>
        {!rows.length ? (
          <div className="empty">
            <PackageCheck size={30} />
            {q || filter !== "all"
              ? "暂无匹配订单"
              : !b.target
                ? "请先授权美区店铺"
                : b.live
                  ? "首次同步读取近 7 天更新的订单"
                  : "模拟上架后，同步订单即可体验履约"}
          </div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {[
                    "订单号",
                    "商家 SKU",
                    "订单金额",
                    "平台状态",
                    "回传进度",
                    "运单号",
                    "操作",
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>
                      {r.lines[0]?.sku || "—"} · {r.lines.length} 件
                    </td>
                    <td>{r.total || "—"}</td>
                    <td>{statuses[r.status] ?? r.status}</td>
                    <td>
                      <span
                        className={
                          r.parcel?.result === "unknown" ? "tag" : "badge"
                        }
                      >
                        {stage(r)}
                      </span>
                    </td>
                    <td>{r.tracking || r.parcel?.tracking || "—"}</td>
                    <td>
                      <button
                        className="btn"
                        onClick={() => {
                          set([]);
                          open(r.id);
                          tell("");
                        }}
                      >
                        查看包裹
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
      <article className="mt-5">
        <h2>SKU 库存占用</h2>
        <p className="sub">
          按已同步订单估算，未付款和取消订单不占用库存。此处不回写平台库存。
        </p>
        {b.inventory.map((u) => (
          <div className="entry between flex-wrap gap-2" key={u.sku}>
            <b>
              {u.sku} · {u.value}
            </b>
            <small>
              占用 {u.used} / 上架 {u.stock}
            </small>
            <span className={u.stock < u.used ? "amber" : "good"}>
              剩余 {u.stock - u.used}
            </span>
          </div>
        ))}
      </article>
      {x && (
        <Sheet title="包裹详情" close={() => open("")}>
          <div className="grid gap-4 break-all">
            <div className="between">
              <b>{x.id}</b>
              <span className="badge">{stage(x)}</span>
            </div>
            <small>
              {x.shipping === "SELLER" ? "卖家物流" : x.shipping} ·{" "}
              {x.pack || "无单包裹编号"} · {x.total}
            </small>
            {x.lines.map((l, i) => (
              <div key={i}>
                {l.sku || "缺失 SKU"} · 商品 {l.product}
              </div>
            ))}
            {x.block && !x.tracking && (
              <p className="notice amber">{x.block}</p>
            )}
            {x.tracking && <p>平台运单 {x.tracking}</p>}
            {info && (
              <p className="notice" role="status">
                {info}
              </p>
            )}
            {p && (
              <div className="toolbox">
                <b>
                  {p.carrier} · {p.tracking}
                </b>
                <small>
                  平台物流商 {p.provider} · {p.state}
                </small>
                {p.error && <p className="amber">{p.error}</p>}
                {b.owner && (
                  <>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => run({ op: "track", id, rev: x.rev })}
                    >
                      查询轨迹
                    </button>
                    {p.auto ? (
                      <button
                        className="btn"
                        disabled={busy}
                        onClick={() => run({ op: "stop", id, rev: x.rev })}
                      >
                        取消自动回传
                      </button>
                    ) : (
                      !x.block &&
                      !p.result && (
                        <button
                          className="btn primary"
                          disabled={busy || !b.enabled}
                          onClick={() => {
                            if (
                              confirm(
                                "确认向 " +
                                  b.target +
                                  " 回传运单 " +
                                  p.tracking +
                                  " ？",
                              )
                            )
                              void run({ op: "ship", id, rev: x.rev });
                          }}
                        >
                          核验并回传运单
                        </button>
                      )
                    )}
                  </>
                )}
              </div>
            )}
            {b.owner &&
              !x.block &&
              (!p?.result || p.result === "failed") &&
              !p?.auto && (
                <>
                  <small>
                    仅登记货代已分配给本包裹的运单。承运商与 Shippo
                    代码须一致。核验到运输中才会回传，不购买面单。
                  </small>
                  {!list.length ? (
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => run({ op: "providers", id })}
                    >
                      <Truck size={15} />
                      {p ? "重新登记" : "登记运单"}
                    </button>
                  ) : (
                    <form
                      className="fields"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget),
                          auto = f.has("auto");
                        if (
                          auto &&
                          !confirm(
                            "已确认运单属于此包裹，授权查到运输中后自动回传？",
                          )
                        )
                          return;
                        void run({
                          op: "register",
                          id,
                          rev: x.rev,
                          provider,
                          auto,
                          tracking: f.get("tracking"),
                          carrier: f.get("carrier"),
                        });
                      }}
                    >
                      <Picker
                        label="平台承运商"
                        items={list.map((c) => [c.id, c.name])}
                        value={provider}
                        onChange={pick}
                      />
                      <label>
                        Shippo 承运商代码
                        <input
                          required
                          name="carrier"
                          placeholder="如 usps"
                          defaultValue={b.live ? "" : "demo"}
                        />
                      </label>
                      <label>
                        货代运单号
                        <input
                          required
                          name="tracking"
                          defaultValue={x.suggested??(b.live ? "" : "TEST-" + x.id)}
                        />
                      </label>
                      <label>
                        <span>
                          <input
                            style={{ width: 16, height: 16, minHeight: 0 }}
                            type="checkbox"
                            name="auto"
                            disabled={!b.poll || !b.enabled}
                          />{" "}
                          自动回传 · 需开启定时同步及发货开关
                        </span>
                      </label>
                      <button className="btn primary" disabled={busy}>
                        保存运单
                      </button>
                    </form>
                  )}
                </>
              )}
          </div>
        </Sheet>
      )}
    </main>
  );
}
