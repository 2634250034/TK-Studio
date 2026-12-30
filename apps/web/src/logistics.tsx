import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plane, Printer, ArrowUpRight } from "lucide-react";
import { phases, type DispatchBoard } from "../../../packages/domain/dispatch";
import { Sheet } from "./ui";
type Row = DispatchBoard["rows"][number];
type Run = (body: object) => Promise<void>;
function Quote({ row, live, run }: { row: Row; live: boolean; run: Run }) {
  const j = row.journey,
    b = j?.box ?? row.box!,
    c = j?.customs;
  const pickup =
    new Date(Date.now() + 32 * 3600000).toISOString().slice(0, 11) + "10:00";
  return (
    <form
      className="fields"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget),
          num = (k: string) => Number(f.get(k));
        void run({
          op: "quote",
          dimensions: {
            grams: num("grams"),
            length: num("length"),
            width: num("width"),
            height: num("height"),
          },
          customs: {
            description: f.get("description"),
            origin: f.get("origin"),
            hs: f.get("hs"),
            netGrams: num("net"),
            unitCents: Math.round(num("unit") * 100),
            pickup: f.get("pickup"),
            close: f.get("close"),
            terms: f.get("terms"),
          },
        });
      }}
    >
      <b>实测包裹 · {b.qty} 件</b>
      <div className="grid grid-cols-2 gap-2">
        {(["grams", "length", "width", "height"] as const).map((k, i) => (
          <label key={k}>
            {["毛重 g", "长 cm", "宽 cm", "高 cm"][i]}
            <input
              required
              type="number"
              min={1}
              name={k}
              defaultValue={b[k]}
            />
          </label>
        ))}
      </div>
      <b>商业发票与报关资料</b>
      <label>
        英文品名、用途及材质
        <input
          name="description"
          required
          maxLength={70}
          defaultValue={
            c?.description ?? (live ? "" : "Plastic cable clips for desk use")
          }
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label>
          美国进口税号 · 10 位
          <input
            required
            name="hs"
            pattern="[0-9]{10}"
            defaultValue={c?.hs ?? (live ? "" : "0000000000")}
          />
        </label>
        <label>
          原产国 · 两位代码
          <input
            required
            pattern="[A-Z]{2}"
            name="origin"
            defaultValue={c?.origin ?? (live ? "" : "CN")}
          />
        </label>
        <label>
          申报单价 USD
          <input
            type="number"
            required
            name="unit"
            min=".01"
            step=".01"
            defaultValue={c ? c.unitCents / 100 : live ? "" : 12}
          />
        </label>
        <label>
          总净重 g
          <input
            type="number"
            required
            name="net"
            min="1"
            defaultValue={
              c?.netGrams ?? (live ? "" : Math.max(1, b.grams - 20))
            }
          />
        </label>
      </div>
      <label>
        贸易术语
        <select
          className="btn"
          name="terms"
          defaultValue={c?.terms ?? ""}
          required
        >
          <option value="" disabled>
            选择税费承担方式
          </option>
          <option value="DAP">DAP · 收件方承担进口税费</option>
          <option value="DDP">DDP · 寄件方承担进口税费</option>
        </select>
      </label>
      <b>预约揽收 · 北京时间</b>
      <label>
        备货完成时间
        <input
          required
          type="datetime-local"
          name="pickup"
          defaultValue={c?.pickup ?? pickup}
        />
      </label>
      <label>
        仓库截止时间
        <input
          required
          type="time"
          name="close"
          defaultValue={c?.close ?? "17:00"}
        />
      </label>
      <button className="btn primary">
        {live ? "查询 DHL 账户报价" : "获取模拟报价"}
      </button>
    </form>
  );
}
function Detail({
  row,
  live,
  run,
  go,
}: {
  row: Row;
  live: boolean;
  run: Run;
  go: (i: number) => void;
}) {
  const j = row.journey;
  return (
    <div className="grid gap-4">
      <div className="between">
        <b>{row.sku}</b>
        <span className="badge">{j ? phases[j.phase] : "待报价"}</span>
      </div>
      {j?.issue && <p className="notice amber">{j.issue}</p>}
      {(!j || j.phase === "quoted") && row.reason && <p>{row.reason}</p>}
      {j && (
        <div className="toolbox">
          <b>中国集运仓 → 美国 · {j.box.grams} g</b>
          <p>
            {j.customs.description} × {j.box.qty} · {j.customs.origin}
          </p>
          <small>
            {j.customs.hs} · {j.customs.terms} · 申报 USD{" "}
            {((j.customs.unitCents * j.box.qty) / 100).toFixed(2)}
          </small>
          <small>
            {j.customs.pickup.replace("T", " ")} 至 {j.customs.close} 北京时间
          </small>
          {j.selected && (
            <b>
              {j.selected.name} · {j.selected.currency}{" "}
              {(j.selected.cents / 100).toFixed(2)}
            </b>
          )}
          {j.phase === "quoted" && !row.reason && (
            <>
              <small>报价有效 15 分钟，关税及后续附加费以实际账单为准。</small>
              {j.rates.map((r) => (
                <button
                  key={r.code}
                  disabled={Date.now() >= j.expires}
                  className="btn primary flex-wrap"
                  onClick={() => {
                    if (
                      confirm(
                        (live
                          ? "确认实物已到仓、申报内容准确，授权付费下单及预约揽收？"
                          : "确认模拟下单并预约揽收？") +
                          " " +
                          r.currency +
                          " " +
                          (r.cents / 100).toFixed(2),
                      )
                    )
                      void run({ op: "book", code: r.code, approval: true });
                  }}
                >
                  {r.name} · {r.currency} {(r.cents / 100).toFixed(2)}{" "}
                  {r.eta && "预计 " + r.eta}
                </button>
              ))}
            </>
          )}
          {j.phase === "queued" && (
            <button className="btn" onClick={() => run({ op: "cancel" })}>
              撤销待提交任务
            </button>
          )}
        </div>
      )}
      {!row.reason && (!j || j.phase === "quoted") && (
        <Quote row={row} live={live} run={run} />
      )}
      {j?.tracking && (
        <>
          <b>运单 {j.tracking}</b>
          <p>揽收确认号 · {j.pickup ?? "待核实"}</p>
          <div className="toolbar flex-wrap">
            {["label", "invoice"].map((doc) => (
              <button
                key={doc}
                className="btn"
                disabled={!row.docs.includes(doc)}
                onClick={() => run({ op: "print", doc })}
              >
                <Printer size={14} />
                {doc === "label" ? "打印面单" : "商业发票"}
              </button>
            ))}
          </div>
          {row.docs.length < 2 && (
            <small>缺少的文件请在 DHL 后台按运单号核实。</small>
          )}
          {j.phase !== "delivered" && (
            <>
              <button
                className="btn primary"
                onClick={() => run({ op: "track" })}
              >
                {live
                  ? "刷新运输轨迹"
                  : j.phase === "transit"
                    ? "模拟买家签收"
                    : "模拟揽收 / 恢复运输"}
              </button>
              {!live && (
                <button
                  className="btn"
                  onClick={() => run({ op: "simulateDelay" })}
                >
                  模拟清关异常
                </button>
              )}
            </>
          )}
          {row.sent ? (
            <span className="badge">已回传 TikTok</span>
          ) : (
            j.phase !== "delivered" && (
              <>
                <button
                  className="btn"
                  disabled={!row.auto && !row.canRelay}
                  onClick={() => {
                    if (
                      row.auto ||
                      confirm("授权查到有效运输扫描后自动回传此运单？")
                    )
                      void run({ op: "relay", auto: !row.auto });
                  }}
                >
                  {row.auto ? "取消自动回传" : "揽收后自动回传"}
                </button>
                {!row.canRelay && (
                  <small>
                    自动回传需要开启定时同步和发货开关，并符合订单发货条件。
                  </small>
                )}
              </>
            )
          )}
          <button className="btn" onClick={() => go(11)}>
            前往订单履约核验回传 <ArrowUpRight size={14} />
          </button>
          {j.events.map((e, i) => (
            <div className="entry" key={i}>
              <small>
                {e.at} · {e.code}
              </small>
              <p>{e.description}</p>
            </div>
          ))}
        </>
      )}
      {j && j.phase !== "quoted" && (
        <form
          className="fields"
          onSubmit={(e) => {
            e.preventDefault();
            void run({
              op: "note",
              note: new FormData(e.currentTarget).get("note"),
            });
          }}
        >
          <label>
            异常处理记录
            <textarea
              required
              name="note"
              minLength={2}
              maxLength={300}
              placeholder="填写处理措施或工单编号，避免录入买家隐私"
            />
          </label>
          <button className="btn">记录处理结果</button>
          {j.notes.map((n) => (
            <p key={n.time}>
              {new Date(n.time).toLocaleString()} · {n.note}
            </p>
          ))}
        </form>
      )}
    </div>
  );
}
export function Logistics({
  path,
  api,
  go,
}: {
  path: string;
  api: <T>(path: string, payload?: object) => Promise<T>;
  go: (n: number) => void;
}) {
  const url = path + "/logistics";
  const query = useQuery({
    queryKey: ["logistics", path],
    queryFn: () => api<DispatchBoard>(url),
    refetchInterval: 5000,
  });
  const [id, open] = useState(""),
    [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [only, filter] = useState(false);
  const b = query.data;
  if (!b || query.error)
    return <main>{query.error?.message ?? "读取物流任务…"}</main>;
  const row = b.rows.find((x) => x.id === id),
    exceptions = b.rows.filter((x) => x.journey?.issue);
  async function run(action: { op?: string; doc?: string }) {
    if (!row || !b || busy) return;
    const win = action.op === "print" ? window.open("", "_blank") : null;
    lock(true);
    fail("");
    try {
      const response = await api<{ demo?: boolean; pdf?: string }>(url, {
        ...action,
        target: b.target,
        id,
        rev: row.rev,
      });
      if (action.op === "print") {
        if (!win) throw Error("请允许打开打印窗口");
        if (response.pdf) {
          const bytes = Uint8Array.from(atob(response.pdf), (x) =>
            x.charCodeAt(0),
          );
          const href = URL.createObjectURL(
            new Blob([bytes], { type: "application/pdf" }),
          );
          win.location.replace(href);
          setTimeout(() => URL.revokeObjectURL(href), 180000);
        } else if (response.demo) {
          const j = row.journey!,
            c = j.customs;
          const pre = win.document.createElement("pre");
          pre.style.cssText =
            "font:16px/1.7 monospace;white-space:pre-wrap;padding:30px;border:2px solid";
          pre.textContent = [
            "DEMO · 模拟文件 · 禁止交运",
            action.doc === "label" ? "SHIPPING LABEL" : "COMMERCIAL INVOICE",
            id,
            j.tracking,
            "CN → US",
            j.box.grams + " g",
            c.description,
            c.hs + " / " + c.origin + " / " + c.terms,
            j.box.qty + " × USD " + (c.unitCents / 100).toFixed(2),
          ].join("\n");
          win.document.body.append(pre);
          win.print();
        }
      }
    } catch (e) {
      win?.close();
      fail((e as Error).message);
    } finally {
      await query.refetch();
      lock(false);
    }
  }
  const count = (phase: string) =>
    b.rows.filter((x) => x.journey?.phase === phase).length;
  return (
    <main className="catalog">
      <div className="between flex-wrap gap-2">
        <h1>跨境物流</h1>
        <span className="badge">
          {b.live
            ? b.enabled
              ? "实单通道已配置"
              : "中国直发未启用"
            : "模拟环境 · 不产生运费"}
        </span>
      </div>
      <div className="pipeline">
        <Plane size={16} />
        中国集运仓 → 美国{" "}
        <button onClick={() => go(12)}>
          采购与结算 <ArrowUpRight size={14} />
        </button>
      </div>
      <div className="kpi">
        {[
          ["待揽收", count("booked")],
          ["运输中", count("transit")],
          ["异常待核对", exceptions.length],
          ["已签收", count("delivered")],
        ].map(([k, v]) => (
          <section key={k}>
            <small>{k}</small>
            <strong>{v}</strong>
          </section>
        ))}
      </div>
      {!b.enabled && (
        <p className="notice">
          请先核实平台直发资格、授权仓库与承运商，再配置 DHL 账号。
        </p>
      )}
      <article>
        <div className="between">
          <h2>DHL Express</h2>
          <button className="btn" onClick={() => filter(!only)}>
            {only ? "全部订单" : "只看异常"}
          </button>
        </div>
        {(only ? exceptions : b.rows).map((r) => (
          <div key={r.id} className="entry between flex-wrap gap-3">
            <div>
              <b>{r.sku}</b>
              <small className="block">{r.id}</small>
            </div>
            <div>
              {r.journey?.tracking ?? "—"}
              <small className="block">
                {r.journey?.issue ??
                  r.journey?.events[0]?.description ??
                  (!r.journey ? r.reason : "")}
              </small>
            </div>
            <span className={r.journey?.issue ? "tag" : "badge"}>
              {r.journey
                ? phases[r.journey.phase]
                : r.reason
                  ? "待处理"
                  : "待报价"}
            </span>
            <button
              className="btn"
              onClick={() => {
                open(r.id);
                fail("");
              }}
            >
              {r.journey ? "查看物流" : "包裹详情"}
            </button>
          </div>
        ))}
        {!(only ? exceptions : b.rows).length && (
          <div className="empty">
            {only ? "暂无物流异常" : "请先在订单履约同步订单"}
          </div>
        )}
      </article>
      {row && (
        <Sheet
          title={id}
          close={() => {
            if (!busy) open("");
          }}
        >
          <fieldset disabled={busy} className="min-w-0">
            <div className="sticky top-0 z-10 bg-[var(--bg)]" role="status">
              {busy ? "正在处理…" : error}
            </div>
            <Detail key={row.rev} row={row} live={b.live} run={run} go={go} />
          </fieldset>
        </Sheet>
      )}
    </main>
  );
}
