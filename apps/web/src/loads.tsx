import { useState } from "react";
import { Boxes, ArrowUpRight, PackagePlus } from "lucide-react";
import type { WarehouseView, Batch } from "../../../packages/domain/warehouse";
import type { Load } from "../../../packages/domain/loads";
import { allocate } from "../../../packages/domain/freight";
import { usd } from "../../../packages/domain/index";
type Props = { b: WarehouseView; run: (a: object) => Promise<void> };
function sources(b: WarehouseView) {
  return b.lanes.flatMap((l) =>
    l.batches
      .filter(
        (x) =>
          x.actual &&
          !x.tracking &&
          !x.group &&
          !x.pending &&
          !x.cancelled &&
          !x.freight,
      )
      .map((x) => ({ l, x })),
  );
}
export function LoadBoard({
  b,
  open,
}: {
  b: WarehouseView;
  open: (id: string) => void;
}) {
  const [q, set] = useState("");
  const layers = b.layers ?? [];
  const matching = layers.filter((x) =>
    [
      x.id,
      x.group,
      x.po,
      x.sku,
      x.inbound,
      x.invoice,
      x.center,
      x.carton,
      ...(x.uses ?? []).map((u) => u.order),
    ]
      .join(" ")
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  );
  return (
    <article className="loads9">
      <div className="between gap-2 flex-wrap">
        <h2>合箱与分仓</h2>
        <button
          className="btn primary"
          disabled={!sources(b).length}
          onClick={() => open("pack")}
        >
          <PackagePlus size={16} />
          创建装箱单
        </button>
      </div>
      <small>
        {sources(b).length} 个可装箱采购批次 · 仅限国内已集运、尚未建单的货物
      </small>
      {b.loads?.map((g) => (
        <button className="loadrow" key={g.id} onClick={() => open(g.id)}>
          <Boxes size={19} />
          <span>
            <b>
              {g.kind} · {g.sources.length} SKU · {g.boxes.length} 箱
            </b>
            <small>
              {g.id.slice(0, 8)} · {g.eta} · {g.children.length} 仓
            </small>
          </span>
          <span className="badge">
            {g.pending ||
              (g.bill
                ? "已入账"
                : g.children.some((x) => x.tracking)
                  ? "发运与入账"
                  : g.ids
                    ? "已建单"
                    : g.option
                      ? "待确认分仓"
                      : g.plan
                        ? "待匹配"
                        : "待处理")}
          </span>
          <ArrowUpRight size={15} />
        </button>
      ))}
      <details>
        <summary>
          FIFO 成本台账 · {layers.length} 批 · 账面余量{" "}
          {layers.reduce((n, x) => n + x.left, 0)} 件
        </summary>
        <div className="fields">
          <input
            value={q}
            onChange={(e) => set(e.target.value)}
            placeholder="搜索销售单、采购单、箱号、仓号或凭证"
          />
          <small>
            按已同步的出库订单核销，仅用于成本核算。实时可售以仓方库存为准。
          </small>
          {matching.map((x) => (
            <div className="toolbox" key={x.id}>
              <div className="between">
                <b>
                  {x.sku} · 仓 {x.center}
                </b>
                <span className="badge">
                  {x.left} / {x.qty} 件
                </span>
              </div>
              <small>
                {new Date(x.at).toLocaleString()} · {x.id.slice(0, 8)}
                <br />
                采购 {x.po} · 箱 {x.carton} · 入库 {x.inbound}
              </small>
              {!!x.uses?.length && (
                <details>
                  <summary>流向 {x.uses.length} 笔订单</summary>
                  {x.uses.map((u) => (
                    <p key={u.order}>
                      {u.order} · {u.qty} 件
                    </p>
                  ))}
                </details>
              )}
              {x.invoice ? (
                <small>
                  {x.invoice} · 汇率 {x.fx! / 10000} · 采购 {usd(x.purchase!)} ·
                  头程 {usd(x.freight!)}
                </small>
              ) : (
                <small className="amber">待录入成本</small>
              )}
            </div>
          ))}
        </div>
      </details>
    </article>
  );
}
export function Pack({ b, run }: Props) {
  const rows = sources(b);
  const [qty, set] = useState<Record<string, number[]>>({}),
    [count, resize] = useState(1);
  const nums = Array.from({ length: count }, (_, i) => i);
  const used = (id: string) =>
    nums.reduce((n, i) => n + (qty[id]?.[i] || 0), 0);
  const chosen = rows.filter(({ x }) => used(x.id));
  const ok =
    chosen.length > 0 &&
    chosen.every(
      ({ l, x }) =>
        used(x.id) === x.actual &&
        l.kind === chosen[0].l.kind &&
        l.center === chosen[0].l.center,
    ) &&
    nums.every((i) => chosen.some(({ x }) => qty[x.id]?.[i]));
  return (
    <form
      className="fields loads9"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const boxes = nums.map((i) => ({
          ...Object.fromEntries(
            ["kg", "length", "width", "height"].map((k) => [
              k,
              Number(f.get(k + i)),
            ]),
          ),
          items: chosen
            .map(({ x }) => ({ source: x.id, qty: qty[x.id]?.[i] }))
            .filter((x) => x.qty),
        }));
        void run({
          op: "load",
          task: {
            action: "pack",
            eta: f.get("eta"),
            mode: f.get("mode"),
            delivery: f.get("delivery"),
            boxes,
          },
        });
      }}
    >
      <small>
        选择同一服务商、同一初始仓的货物。每个 SKU
        选一笔采购批次，可分到多个箱。未选填 0，选中后需装完全部实收数量。
      </small>
      <div className="grid grid-cols-2 gap-2">
        <label>
          运输方式
          <select name="mode" className="btn">
            <option>空运</option>
            <option>海运</option>
            <option>快递</option>
          </select>
        </label>
        <label>
          末端配送
          <select name="delivery" className="btn">
            <option value="SMALL_PARCEL">包裹</option>
            <option>LTL</option>
            <option>FTL</option>
          </select>
        </label>
      </div>
      <label>
        预计到仓日期
        <input
          type="date"
          name="eta"
          required
          defaultValue={new Date(Date.now() + 1209600000)
            .toISOString()
            .slice(0, 10)}
        />
      </label>
      {nums.map((i) => (
        <section className="toolbox" key={i}>
          <b>箱 C{String(i + 1).padStart(4, "0")}</b>
          <div className="grid grid-cols-2 gap-2">
            {["kg", "length", "width", "height"].map((k, n) => (
              <label key={k}>
                {["毛重 kg", "长 cm", "宽 cm", "高 cm"][n]}
                <input
                  type="number"
                  min=".01"
                  max={n ? 300 : 1000}
                  required
                  step=".01"
                  defaultValue={b.live ? "" : [10, 40, 30, 30][n]}
                  name={k + i}
                />
              </label>
            ))}
          </div>
          {rows.map(({ l, x }) => (
            <label key={x.id}>
              {l.sku} · {l.kind} {l.center}
              <small>
                {x.po} · 已分配 {used(x.id)} / {x.actual}
              </small>
              <input
                type="number"
                min={0}
                max={x.actual}
                name={x.id + "-" + i}
                value={qty[x.id]?.[i] ?? ""}
                placeholder="0"
                onChange={(e) => {
                  const next = [...(qty[x.id] ?? [])];
                  next[i] = Number(e.target.value);
                  set({ ...qty, [x.id]: next });
                }}
              />
            </label>
          ))}
        </section>
      ))}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className="btn"
          disabled={count >= 50}
          onClick={() => resize(count + 1)}
        >
          增加一箱
        </button>
        <button
          type="button"
          disabled={count === 1}
          className="btn"
          onClick={() => resize(count - 1)}
        >
          移除末箱
        </button>
      </div>
      <button className="btn primary" disabled={!ok}>
        锁定装箱清单
      </button>
    </form>
  );
}
export function Bill({ b, run, g, x }: { g?: Load; x?: Batch } & Props) {
  const list = g?.sources ?? [{ id: x!.id, sku: x!.po! }];
  const fixed = x?.freight?.cost && allocate(x.freight.cost, x.good).total;
  return (
    <details>
      <summary>录入采购与头程实付</summary>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const cents = (key: string) =>
            Math.round(Number(data.get(key)) * 100);
          if (
            confirm(
              "确认整批实付及汇率？费用将自动分摊并重算相关订单，入账后不能重复录入。",
            )
          )
            void run({
              op: "load",
              task: {
                action: g ? "bill" : "legacy",
                id: g?.id ?? x?.id,
                received: data.get("received"),
                bill: {
                  invoice: data.get("invoice"),
                  fx: Math.round(Number(data.get("fx")) * 10000),
                  freight: cents("freight"),
                  purchases: list.map((s) => ({
                    source: s.id,
                    cny: cents(s.id),
                  })),
                },
              },
            });
        }}
      >
        <small>
          按人民币整批实付录入。采购含国内运费，头程含清关及送仓，避免重复计入平台已扣费用。
        </small>
        {x && (
          <label>
            合格入库日 · UTC
            <input
              type="date"
              name="received"
              readOnly={!!x.receipts?.length}
              required
              defaultValue={
                x.receivedAt
                  ? new Date(x.receivedAt).toISOString().slice(0, 10)
                  : ""
              }
            />
          </label>
        )}
        <label>
          核算凭证号
          <input required name="invoice" maxLength={80} />
        </label>
        {list.map((s) => (
          <label key={s.id}>
            {s.sku} · 采购 ¥
            <input type="number" name={s.id} min=".01" step=".01" required />
          </label>
        ))}
        <label>
          头程总费用 ¥
          <input
            name="freight"
            type="number"
            required
            min="0"
            step=".01"
            readOnly={fixed != null}
            defaultValue={fixed != null ? fixed / 100 : ""}
          />
        </label>
        <label>
          实际汇率 · 人民币 / 美元
          <input
            name="fx"
            type="number"
            required
            min="1"
            max="100"
            step=".0001"
            defaultValue={b.live ? "" : "7.2"}
          />
        </label>
        <button className="btn primary">确认分摊并回写</button>
      </form>
    </details>
  );
}
export function Shipment({ g, b, run }: { g: Load } & Props) {
  const send = (action: string, args: object = {}) =>
    run({ op: "load", task: { action, id: g.id, ...args } });
  const lots = b.lanes.flatMap((l) =>
    l.batches
      .filter((x) => x.group === g.id && x.parent)
      .map((x) => ({ l, x })),
  );
  const done = lots.length > 0 && lots.every(({ x }) => x.closed);
  const label = (
    action: string,
    title: string,
    confirmText?: string,
    center?: string,
  ) => (
    <button
      className="btn"
      onClick={() => {
        if (!confirmText || confirm(confirmText)) void send(action, { center });
      }}
    >
      {title}
    </button>
  );
  return (
    <div className="fields loads9">
      <b>
        {g.kind} · {g.mode} · {g.delivery} · {g.eta}
      </b>
      {g.sources.map((s) => (
        <small key={s.id}>
          {s.sku} · 采购 {s.po}
        </small>
      ))}
      {g.boxes.map((box) => (
        <section key={box.no} className="toolbox">
          <b>
            {box.no} · {box.kg} kg
          </b>
          <small>
            {box.length} × {box.width} × {box.height} cm
          </small>
          {box.items.map((i) => (
            <small key={i.source}>
              {g.sources.find((s) => s.id === i.source)?.sku} × {i.qty}
            </small>
          ))}
        </section>
      ))}
      {g.pending ? (
        <p className="amber">{g.pending}</p>
      ) : (
        <>
          {!g.plan &&
            !g.children.some((c) => c.tracking) &&
            label("discard", "撤销装箱", "退回原采购批次？")}
          {g.kind === "FBT" && (
            <>
              {!g.plan ? (
                b.fbtWrite ? (
                  label("plan", "创建多箱 FBT 计划", "确认按清单创建入库计划？")
                ) : (
                  <small>请在服务端启用 FBT 入库写入权限。</small>
                )
              ) : (
                <b>计划 {g.plan}</b>
              )}
              {!g.ids && (
                <details>
                  <summary>修改到仓日期</summary>
                  <form
                    className="fields"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void send("eta", {
                        eta: new FormData(e.currentTarget).get("eta"),
                      });
                    }}
                  >
                    <input
                      type="date"
                      name="eta"
                      defaultValue={g.eta}
                      required
                    />
                    <button className="btn">改期并重置分仓</button>
                  </form>
                </details>
              )}
              {g.plan &&
                !g.ids &&
                label("split", g.window ? "刷新分仓方案" : "自动匹配分仓")}
              {g.window && !g.option && <small>等待平台计算，请稍后刷新</small>}
              {g.option && !g.ids && (
                <>
                  <small>
                    方案 {g.option} · {new Date(g.expires!).toLocaleString()}{" "}
                    过期
                  </small>
                  {label(
                    "confirm",
                    "确认分仓建单",
                    "请核对下方仓号、箱号及平台费用后确认。",
                  )}
                </>
              )}
              {g.ids && !g.children[0]?.inbound && (
                <>
                  <small>平台子单 {g.ids.join(" · ")}</small>
                  {label("match", "核对子单与仓库")}
                </>
              )}
            </>
          )}
          {g.children.map((c) => (
            <section key={c.center} className="toolbox">
              <b>
                仓 {c.center} · {c.boxes.join(" / ")}
              </b>
              {c.inbound && <small>入库单 {c.inbound}</small>}
              {g.kind === "FBT" &&
                c.inbound &&
                (!c.shipped ? (
                  label(
                    "ship",
                    "提交该仓装箱",
                    "确认向平台提交此仓所有箱？",
                    c.center,
                  )
                ) : b.live ? (
                  label("labels", "获取该仓官方箱唛", undefined, c.center)
                ) : (
                  <small>已模拟提交装箱</small>
                ))}
              {c.parcels
                ? c.parcels.map((p) => (
                    <small key={p.carton_number}>
                      {p.carton_number} · {p.provider_name} {p.tracking_number}
                    </small>
                  ))
                : c.shipped &&
                  g.delivery === "SMALL_PARCEL" &&
                  !g.bill && (
                    <details>
                      <summary>按箱回传美国末端运单</summary>
                      <form
                        className="fields"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const data = new FormData(e.currentTarget);
                          if (
                            confirm(
                              "将完整替换该入库单已有包裹运单，确认已核对每个箱号？",
                            )
                          )
                            void send("parcels", {
                              center: c.center,
                              parcels: c.boxes.map((no) => ({
                                carton_number: no,
                                tracking_number: data.get(no),
                                provider_name: data.get(no + "-provider"),
                              })),
                            });
                        }}
                      >
                        {c.boxes.map((no) => (
                          <label key={no}>
                            {no}
                            <select className="btn" name={no + "-provider"}>
                              {["UPS", "FEDEX", "USPS", "DHL", "OTHER"].map(
                                (k) => (
                                  <option key={k}>{k}</option>
                                ),
                              )}
                            </select>
                            <input
                              required
                              name={no}
                              placeholder="8 至 40 位字母数字运单号"
                            />
                          </label>
                        ))}
                        <button className="btn">提交全箱运单</button>
                      </form>
                    </details>
                  )}
              {!c.tracking && (c.shipped || g.kind === "ShipBob") && (
                <form
                  className="fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send("depart", {
                      center: c.center,
                      ...Object.fromEntries(new FormData(e.currentTarget)),
                    });
                  }}
                >
                  {g.kind === "ShipBob" && (
                    <label>
                      已建 WRO
                      <input name="wro" required pattern="[1-9][0-9]*" />
                    </label>
                  )}
                  <label>
                    承运商代码
                    <input
                      required
                      name="carrier"
                      defaultValue={b.live ? "" : "demo"}
                    />
                  </label>
                  <label>
                    该仓总运单或提单号
                    <input
                      required
                      name="tracking"
                      defaultValue={
                        b.live
                          ? ""
                          : "LINE-" + g.id.slice(0, 6) + "-" + c.center
                      }
                    />
                  </label>
                  <button className="btn primary">登记该仓发运</button>
                </form>
              )}
              {c.tracking && <small>已发运 · {c.tracking}</small>}
              {lots
                .filter(({ l }) => l.center === c.center)
                .map(({ l, x }) => (
                  <div className="fields" key={x.id}>
                    <b>
                      {l.sku} · 合格 {x.good} / {x.actual}
                    </b>
                    {x.tracking &&
                      !x.closed &&
                      (b.live ? (
                        <button
                          className="btn"
                          onClick={() =>
                            run({ op: "check", lane: l.id, batch: x.id })
                          }
                        >
                          核对仓方收货
                        </button>
                      ) : (
                        <button
                          className="btn"
                          onClick={() =>
                            run({
                              op: "receive",
                              lane: l.id,
                              batch: x.id,
                              good: x.actual! - x.bad,
                              bad: x.bad,
                              close: true,
                            })
                          }
                        >
                          模拟剩余合格入库
                        </button>
                      ))}
                  </div>
                ))}
            </section>
          ))}
          {g.bill ? (
            <>
              <b>
                {g.bill.invoice} ·{" "}
                {lots.some(({ x }) => x.good) ? "已分摊" : "全损，头程待核销"} ¥
                {(g.bill.freight / 100).toFixed(2)}
              </b>
              {g.sources
                .filter(
                  (s) => !lots.some(({ x }) => x.parent === s.id && x.good),
                )
                .map((s) => (
                  <small className="amber" key={s.id}>
                    {s.sku} 全损，采购损失需单列 ¥
                    {(
                      g.bill!.purchases.find((p) => p.source === s.id)!.cny /
                      100
                    ).toFixed(2)}
                  </small>
                ))}
            </>
          ) : done ? (
            <Bill b={b} run={run} g={g} />
          ) : (
            <small>
              全部子批次结批后可分摊费用。差异收货在各仓批次管理中处理。
            </small>
          )}
        </>
      )}
    </div>
  );
}
