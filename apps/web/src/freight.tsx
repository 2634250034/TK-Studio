import { useState } from "react";
import { Truck, FileDown } from "lucide-react";
import {
  estimate,
  allocate,
  type Manifest,
} from "../../../packages/domain/freight";
import type {
  Batch,
  Lane,
  WarehouseView,
} from "../../../packages/domain/warehouse";
const yuan = (n: number) => "¥" + (n / 100).toFixed(2);
const money = ["rate", "minimum", "extra", "usd"];
const numeric = ["kg", "length", "width", "height", "divisor"];
const bill = [
  ["transport", "运输费"],
  ["clearance", "报关清关"],
  ["tax", "关税"],
  ["delivery", "派送费"],
  ["other", "其他费用"],
];
const fields = [
  ["origin", "起运仓地址", "深圳集运仓"],
  ["destination", "美国收货仓地址", "US demo FC"],
  [
    "eta",
    "预计到仓日",
    new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
  ],
  ["importer", "进口商名称", "Example Co."],
  ["kg", "毛重 kg", "12"],
  ["length", "长 cm", "50"],
  ["width", "宽 cm", "40"],
  ["height", "高 cm", "35"],
  ["item", "英文品名", "Cotton towels"],
  ["hs", "美国 HTS · 10 位", "6302600030"],
  ["country", "原产国代码", "CN"],
  ["material", "材质", "Cotton"],
  ["use", "用途", "Home"],
  ["usd", "单件申报 USD", "4.20"],
  ["rate", "合同价 ¥/kg", "32"],
  ["divisor", "材积系数 cm³/kg", "6000"],
  ["minimum", "最低运费 ¥", "100"],
  ["extra", "附加费 ¥", "50"],
];
function values(f: FormData, names: string[]) {
  const data: Record<string, string | number> = {};
  for (const n of names) {
    const v = String(f.get(n));
    data[n] =
      money.includes(n) || (f.has("invoice") && bill.some(([k]) => k === n))
        ? Math.round(Number(v) * 100)
        : numeric.includes(n)
          ? Number(v)
          : v;
  }
  return data;
}
function download(l: Lane, b: Batch) {
  const f = b.freight!,
    m = f.form;
  const rows = [
    [
      "SKU",
      "箱号",
      "采购单",
      "订舱号",
      "入库单",
      "件数",
      "总申报 USD",
      "起运仓",
      "目的仓",
      "进口商",
      "品名",
      "HTS",
      "材质",
      "用途",
      "原产国",
      "单价 USD",
      "毛重 kg",
      "长 cm",
      "宽 cm",
      "高 cm",
      "预计到仓",
    ],
    [
      l.sku,
      b.carton,
      b.po,
      f.booking,
      f.inbound || b.inbound,
      b.actual,
      ((b.actual! * m.usd) / 100).toFixed(2),
      m.origin,
      m.destination,
      m.importer,
      m.item,
      m.hs,
      m.material,
      m.use,
      m.country,
      (m.usd / 100).toFixed(2),
      m.kg,
      m.length,
      m.width,
      m.height,
      m.eta,
    ],
  ];
  const csv = rows
    .map((r) =>
      r
        .map(
          (v) =>
            '"' +
            String(v ?? "")
              .replace(/^[=+@-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv" }),
  );
  a.download = "customs-" + b.id + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function printDemo(l: Lane, b: Batch) {
  const win = window.open("", "_blank");
  if (!win) return;
  win.opener = null;
  const node = win.document.createElement("h2");
  node.style.whiteSpace = "pre-line";
  node.textContent = [
    "模拟箱唛 · 禁止发运",
    "FBT " + l.center,
    "IBR " + (b.freight?.inbound || b.inbound),
    l.sku + " × " + b.actual,
    b.carton,
  ].join("\n");
  win.document.body.append(node);
  win.print();
}
export function FreightPanel({
  view: v,
  lane: l,
  batch: b,
  send,
}: {
  view: WarehouseView;
  lane: Lane;
  batch: Batch;
  send: (t: object) => Promise<void>;
}) {
  const f = b.freight,
    m = f?.form;
  const [receipt, set] = useState("booking");
  const inbound = f?.inbound || b.inbound;
  const btn = (
    action: string,
    label: string,
    confirmText?: string,
    disabled = false,
  ) => (
    <button
      type="button"
      className="btn"
      disabled={disabled}
      onClick={() => {
        if (!confirmText || confirm(confirmText)) void send({ action });
      }}
    >
      {label}
    </button>
  );
  const frozen = !!(b.tracking || f?.booking || f?.plan);
  if (!f && b.tracking) return null;
  const cost = f?.cost && allocate(f.cost, b.closed ? b.good : 0);
  return (
    <details className="freight8" open={!!f}>
      <summary>
        <Truck size={16} /> 4PX 头程与入仓 {f?.booking ? " · 已订舱" : ""}
      </summary>
      <div className="fields">
        {!frozen && (
          <details open={!m}>
            <summary>装箱、申报与合同价</summary>
            <form
              className="fields"
              onSubmit={(e) => {
                e.preventDefault();
                void send({
                  action: "estimate",
                  form: values(new FormData(e.currentTarget), [
                    ...fields.map((x) => x[0]),
                    "mode",
                    "delivery",
                  ]),
                });
              }}
            >
              <div className="grid grid-cols-2 gap-3">
                <label>
                  头程
                  <select name="mode" className="btn" defaultValue={m?.mode}>
                    <option>空运</option>
                    <option>海运</option>
                    <option>快递</option>
                  </select>
                </label>
                <label>
                  美国末端
                  <select
                    name="delivery"
                    className="btn"
                    defaultValue={m?.delivery}
                  >
                    <option value="SMALL_PARCEL">包裹</option>
                    <option value="LTL">零担 LTL</option>
                    <option value="FTL">整车 FTL</option>
                  </select>
                </label>
                {fields.map(([k, title, sample]) => {
                  const number = money.includes(k) || numeric.includes(k),
                    value = m?.[k as keyof Manifest];
                  return (
                    <label key={k}>
                      {title}
                      <input
                        name={k}
                        required
                        maxLength={120}
                        pattern={
                          k === "hs"
                            ? "[0-9]{10}"
                            : k === "country"
                              ? "[A-Z]{2}"
                              : undefined
                        }
                        type={number ? "number" : k === "eta" ? "date" : "text"}
                        min={
                          number
                            ? ["extra", "minimum"].includes(k)
                              ? 0
                              : k === "divisor"
                                ? 1000
                                : 0.01
                            : undefined
                        }
                        step={k === "divisor" ? 1 : 0.01}
                        defaultValue={
                          value !== undefined
                            ? money.includes(k)
                              ? Number(value) / 100
                              : value
                            : v.live
                              ? ""
                              : sample
                        }
                      />
                    </label>
                  );
                })}
              </div>
              <small>
                按半公斤进位，仅适用于按公斤报价的线路。请核对真实品名、归类和货值。
              </small>
              <button className="btn primary">保存并试算头程费</button>
            </form>
          </details>
        )}
        {m && f && (
          <>
            <div className="between">
              <b>
                {m.mode} · {estimate(m).weight} kg
              </b>
              <b>试算 {yuan(estimate(m).total)}</b>
            </div>
            <small>
              {m.origin} → {m.destination} · {m.eta}
              <br />
              {m.item} × {b.actual} · 申报 $
              {((m.usd * b.actual!) / 100).toFixed(2)}
            </small>
            <button className="btn" onClick={() => download(l, b)}>
              <FileDown size={14} />
              导出装箱与报关资料
            </button>
            {!b.closed && (
              <>
                {l.kind === "FBT" && (
                  <section className="fields">
                    <b>FBT · 直送仓 {l.center}</b>
                    {!v.fbtWrite && !b.tracking && (
                      <small>自动建单未启用，可使用已有 IBR 发运。</small>
                    )}
                    {!b.tracking &&
                      v.fbtWrite &&
                      !f.plan &&
                      !f.booking &&
                      btn(
                        "plan",
                        "创建 FBT 入库计划",
                        "按本箱实装数量提交平台？",
                      )}
                    {f.plan && (
                      <small>
                        计划 {f.plan} · {m.delivery}
                      </small>
                    )}
                    {f.plan && !inbound && (
                      <>
                        {!f.booking && (
                          <details>
                            <summary>修改预计到仓日</summary>
                            <form
                              className="fields"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void send({
                                  action: "reschedule",
                                  eta: new FormData(e.currentTarget).get("eta"),
                                });
                              }}
                            >
                              <input
                                type="date"
                                name="eta"
                                required
                                defaultValue={m.eta}
                              />
                              <button className="btn">
                                更新日期并清除旧报价
                              </button>
                            </form>
                          </details>
                        )}
                        {btn(
                          "placement",
                          f.window ? "刷新分仓方案" : "匹配到仓时间窗",
                        )}
                        {f.window && !f.option && (
                          <small>分仓计算中，请稍后刷新</small>
                        )}
                        {f.option && (
                          <>
                            <small>
                              方案 {f.option} · 预估费用 {f.fee}
                            </small>
                            {btn(
                              "confirm",
                              "确认分仓并创建入库单",
                              "确认目的仓及可能产生的分仓费用？",
                            )}
                          </>
                        )}
                      </>
                    )}
                    {inbound && <b>IBR {inbound}</b>}
                    {f.inbound &&
                      !f.shipped &&
                      btn(
                        "shipFBT",
                        "提交 FBT 装箱与配送方式",
                        "提交后平台将进入收货阶段，确认箱规、数量及配送方式？",
                      )}
                    {(f.shipped || b.tracking) &&
                      (v.live ? (
                        btn(
                          "labels",
                          f.printing
                            ? "查询箱唛生成进度"
                            : "获取官方箱唛与装箱单",
                        )
                      ) : (
                        <button className="btn" onClick={() => printDemo(l, b)}>
                          打印模拟箱唛
                        </button>
                      ))}
                  </section>
                )}
              </>
            )}
            <section className="fields">
              {b.issue && <small className="amber">{b.issue}</small>}
              <b>
                {v.live
                  ? v.gateway
                    ? "4PX · 合同网关"
                    : "4PX · 手工回执"
                  : "4PX · 模拟业务"}
              </b>
              {!f.booking && v.gateway && !b.tracking && (
                <>
                  {btn("quote", "获取头程报价")}
                  {f.quote && (
                    <>
                      <small>
                        {f.quote.id} · {yuan(f.quote.cny)} ·{" "}
                        {new Date(f.quote.expires).toLocaleString()} 到期
                      </small>
                      {btn(
                        "book",
                        "按报价自动订舱",
                        "确认按 " +
                          yuan(f.quote.cny) +
                          " 提交订舱？可能产生实际费用。",
                        f.quote.expires <= Date.now() ||
                          !!(f.plan && !f.inbound),
                      )}
                    </>
                  )}
                </>
              )}
              {f.booking && (
                <>
                  <small>
                    订舱 {f.booking} <br />
                    报关委托 {f.declaration || "待提交"} · 出口{" "}
                    {f.export || "待核实"} · 清关 {f.release || "待放行"}
                  </small>
                  {v.gateway &&
                    !b.closed &&
                    !f.declaration &&
                    !f.export &&
                    btn(
                      "declare",
                      "提交报关委托",
                      "已核对申报资料并授权货代办理？",
                    )}
                  {m.delivery === "SMALL_PARCEL" ? (
                    <small>包裹配送，请核实仓库收货规则。</small>
                  ) : (
                    <>
                      <small>
                        送仓预约{" "}
                        {f.appointment ||
                          (f.request ? "待确认 " + f.request : "未预约")}{" "}
                        {f.time}
                      </small>
                      {inbound &&
                        v.gateway &&
                        !b.closed &&
                        !f.request &&
                        !f.appointment && (
                          <form
                            className="fields"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const time = new FormData(e.currentTarget).get(
                                "time",
                              );
                              if (confirm("确认向货代申请该送仓时段？"))
                                void send({ action: "slot", time });
                            }}
                          >
                            <label>
                              仓库当地时间 · 含时差
                              <input
                                required
                                name="time"
                                placeholder="2027-05-10T10:00:00-07:00"
                                defaultValue={
                                  v.live ? "" : m.eta + "T10:00:00-07:00"
                                }
                              />
                            </label>
                            <button className="btn">申请预约送仓</button>
                          </form>
                        )}
                    </>
                  )}
                  {v.gateway && btn("status", "同步清关与预约回执")}
                </>
              )}
              <details>
                <summary>登记外部回执</summary>
                <form
                  className="fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    void send({
                      action: "receipt",
                      type: receipt,
                      ref: data.get("ref"),
                      time: data.get("time") || undefined,
                    });
                  }}
                >
                  <select
                    className="btn"
                    value={receipt}
                    onChange={(e) => set(e.target.value)}
                  >
                    <option value="booking">订舱号</option>
                    <option value="export">出口报关单</option>
                    <option value="release">进口放行回执</option>
                    <option value="appointment">送仓预约号</option>
                  </select>
                  <input name="ref" required placeholder="已核实的回执编号" />
                  {receipt === "appointment" && (
                    <input
                      name="time"
                      required
                      placeholder="2027-05-10T10:00:00-07:00"
                    />
                  )}
                  <button className="btn">登记回执</button>
                </form>
              </details>
            </section>
            {b.tracking &&
              (!cost ? (
                <details>
                  <summary>头程费用分摊 · 人民币</summary>
                  <form
                    className="fields"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (confirm("核对实际账单后入账，入账后不可重复提交。"))
                        void send({
                          action: "bill",
                          cost: values(new FormData(e.currentTarget), [
                            ...bill.map((x) => x[0]),
                            "invoice",
                          ]),
                        });
                    }}
                  >
                    <label>
                      账单号
                      <input required name="invoice" />
                    </label>
                    {bill.map(([k, title]) => (
                      <label key={k}>
                        {title}
                        <input
                          name={k}
                          type="number"
                          required
                          step=".01"
                          min="0"
                          defaultValue={0}
                        />
                      </label>
                    ))}
                    <button className="btn">确认入账</button>
                  </form>
                </details>
              ) : (
                <>
                  <b>
                    实际头程 {yuan(cost.total)} · 较试算{" "}
                    {yuan(cost.total - estimate(m).total)}
                  </b>
                  <small>
                    {cost.unit === null
                      ? "待结批且有合格件后分摊"
                      : b.good +
                        " 件 · 每件 " +
                        yuan(cost.unit) +
                        "，其中 " +
                        cost.remainder +
                        " 件各加 1 分"}{" "}
                    · {f.cost!.invoice}
                  </small>
                </>
              ))}
          </>
        )}
      </div>
    </details>
  );
}
