import { LoadBoard, Shipment, Pack, Bill } from "./loads";
import { allocate } from "../../../packages/domain/freight";
import { FreightPanel } from "./freight";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Warehouse, Plus, ArrowUpRight, RefreshCw } from "lucide-react";
import { Sheet } from "./ui";
import {
  balance,
  batchState,
  type WarehouseView,
  type Lane,
  type Batch,
  type Rule,
} from "../../../packages/domain/warehouse";
type Run = (body: object) => Promise<void>;
type Props = { b: WarehouseView; run: Run };
function rule(f: FormData) {
  return {
    minimum: Number(f.get("minimum")),
    goal: Number(f.get("goal")),
    auto: f.has("auto"),
  };
}
function Rules({ value }: { value?: Rule }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <label>
          补货点 · 件
          <input
            name="minimum"
            type="number"
            min="0"
            required
            defaultValue={value?.minimum ?? 10}
          />
        </label>
        <label>
          目标库存 · 件
          <input
            name="goal"
            type="number"
            min="1"
            required
            defaultValue={value?.goal ?? 40}
          />
        </label>
      </div>
      <label>
        <span>
          <input
            style={{ width: 15, height: 15, minHeight: 0 }}
            type="checkbox"
            name="auto"
            defaultChecked={value?.auto ?? true}
          />{" "}
          自动生成补货计划
        </span>
      </label>
      <small>
        可售、集运、在途和待采购合计不超过补货点时补至目标，按起订量向上调整。
      </small>
    </>
  );
}
function Bind({ b, run }: Props) {
  const [kind, set] = useState("FBT");
  const demo = (val: string) => (b.live ? "" : val);
  return (
    <form
      className="fields"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void run({
          op: "bind",
          kind,
          sku: f.get("sku"),
          center: f.get("center"),
          goods: f.get("goods"),
          warehouse: f.get("warehouse"),
          channel: f.get("channel") || undefined,
          product: f.get("product") || undefined,
          rule: rule(f),
        });
      }}
    >
      <label>
        履约服务
        <select
          className="btn"
          value={kind}
          onChange={(e) => set(e.target.value)}
        >
          <option>FBT</option>
          <option>ShipBob</option>
        </select>
      </label>
      <label>
        已上架 SKU
        <select className="btn" required name="sku">
          {b.skus.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <label>
        TikTok 美国业务仓 ID
        <input
          name="warehouse"
          pattern="[0-9]+"
          required
          defaultValue={demo("100")}
        />
      </label>
      <label>
        {kind === "FBT" ? "FBT 仓库 ID" : "ShipBob 履约中心 ID"}
        <input
          name="center"
          required
          pattern="[0-9]+"
          defaultValue={demo("201")}
        />
      </label>
      <label>
        {kind === "FBT" ? "FBT Goods ID" : "ShipBob Inventory ID"}
        <input
          name="goods"
          required
          pattern="[0-9]+"
          defaultValue={demo("301")}
        />
      </label>
      {kind === "ShipBob" && (
        <>
          <label>
            ShipBob Channel ID
            <input
              name="channel"
              required
              pattern="[0-9]+"
              defaultValue={demo("401")}
            />
          </label>
          <label>
            ShipBob Product ID
            <input
              name="product"
              required
              pattern="[0-9]+"
              defaultValue={demo("501")}
            />
          </label>
        </>
      )}
      <Rules />
      <button className="btn primary">保存仓库映射</button>
    </form>
  );
}
function Lot({ b, l, x, run }: Props & { l: Lane; x: Batch }) {
  const act = (op: string, args: object = {}) =>
    run({ op, lane: l.id, batch: x.id, ...args });
  const demo = (v: string) => (b.live ? "" : v);
  const id = x.id.slice(0, 8);
  return (
    <div className="toolbox">
      <div className="between">
        <b>
          批次 {id} · {x.qty} 件
        </b>
        <span className="badge">{batchState(x)}</span>
      </div>
      {x.po && <small>采购单 {x.po}</small>}
      {x.actual && (
        <small>
          集运箱 {x.carton} · {x.actual} 件 · 国内单 {x.domestic}
        </small>
      )}
      {x.tracking && (
        <>
          <small>
            {x.mode} · {x.carrier} · {x.tracking} · {x.trace ?? "待查件"}
          </small>
          <small
            className={
              !x.closed && x.eta! < new Date().toISOString().slice(0, 10)
                ? "amber"
                : ""
            }
          >
            预计到仓 {x.eta} · 入库单 {x.inbound}
          </small>
          <p>
            合格 {x.good} · 不可售 {x.bad} ·{" "}
            {x.closed
              ? "短少 " + (x.qty - x.bad - x.good)
              : "待收 " + (x.actual! - x.bad - x.good)}
          </p>
        </>
      )}
      {x.group && (
        <small>
          合箱单 {x.group.slice(0, 8)} ·{" "}
          {x.archived
            ? "来源采购批次"
            : x.tracking
              ? "按仓核销"
              : "请在合箱单中发运"}
        </small>
      )}
      {x.closed && !!x.good && !x.group && !x.bill && (
        <Bill b={b} run={run} x={x} />
      )}
      {x.bill && <small>成本已入账 · {x.bill.invoice}</small>}
      {x.actual && !x.group && !x.bill && !x.cancelled && !x.pending && (
        <FreightPanel
          view={b}
          lane={l}
          batch={x}
          send={(task) => act("freight", { task })}
        />
      )}
      {!x.closed &&
        !x.cancelled &&
        !x.pending &&
        (!x.group || !!x.tracking) && (
          <>
            {!x.actual && (
              <>
                {!x.po && (
                  <form
                    className="fields"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (
                        confirm(
                          "确认从 1688 采购 " + x.qty + " 件到国内集运仓？",
                        )
                      )
                        void act("buy", {
                          spec: new FormData(e.currentTarget).get("spec"),
                        });
                    }}
                  >
                    <label>
                      1688 规格 ID · 货源 {l.offer}
                      <input required name="spec" defaultValue={demo("demo")} />
                    </label>
                    <button className="btn" disabled={!b.buy}>
                      提交 1688 采购
                    </button>
                    <button
                      className="btn"
                      type="button"
                      onClick={() => act("cancel")}
                    >
                      撤销计划
                    </button>
                  </form>
                )}
                <form
                  className="fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void act("collect", {
                      po: f.get("po"),
                      domestic: f.get("domestic"),
                      carton: f.get("carton"),
                      actual: Number(f.get("actual")),
                    });
                  }}
                >
                  <label>
                    采购单号 · 支持外部采购
                    <input
                      name="po"
                      required
                      readOnly={!!x.po}
                      defaultValue={x.po ?? demo("PO-" + id)}
                    />
                  </label>
                  <label>
                    国内快递单号
                    <input
                      name="domestic"
                      required
                      defaultValue={demo("CN-" + id)}
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label>
                      集运箱号
                      <input
                        name="carton"
                        required
                        defaultValue={demo("BOX-" + id)}
                      />
                    </label>
                    <label>
                      实装数量
                      <input
                        type="number"
                        min="1"
                        max={x.qty}
                        required
                        name="actual"
                        defaultValue={x.qty}
                      />
                    </label>
                  </div>
                  <button className="btn primary">确认国内集运</button>
                </form>
              </>
            )}
            {x.actual &&
              !x.tracking &&
              (!x.freight ||
                (x.freight.booking &&
                  (!x.freight.plan || x.freight.shipped))) && (
                <form
                  className="fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget),
                      create = f.has("create");
                    if (create && !confirm("向 ShipBob 创建单箱入库预报？"))
                      return;
                    void act("depart", {
                      mode: f.get("mode"),
                      carrier: f.get("carrier"),
                      tracking: f.get("tracking"),
                      eta: f.get("eta"),
                      inbound: f.get("inbound") || undefined,
                      create,
                    });
                  }}
                >
                  <label>
                    头程方式
                    <select
                      key={x.freight?.form.mode}
                      defaultValue={x.freight?.form.mode}
                      name="mode"
                      className="btn"
                    >
                      <option>空运</option>
                      <option>海运</option>
                      <option>快递</option>
                    </select>
                  </label>
                  <label>
                    承运商代码 · 查件使用 Shippo
                    <input
                      name="carrier"
                      required
                      defaultValue={demo("demo")}
                    />
                  </label>
                  <label>
                    头程提单或运单号
                    <input
                      name="tracking"
                      required
                      defaultValue={demo("LINE-" + id)}
                    />
                  </label>
                  <label>
                    预计到仓
                    <input
                      type="date"
                      name="eta"
                      required
                      defaultValue={
                        x.freight?.form.eta ??
                        new Date(Date.now() + 864000000)
                          .toISOString()
                          .slice(0, 10)
                      }
                    />
                  </label>
                  <label>
                    {l.kind === "FBT"
                      ? "FBT 入库单号 · 去掉 IBR"
                      : "已有 ShipBob WRO 编号"}
                    <input
                      name="inbound"
                      readOnly={!!x.freight?.inbound}
                      defaultValue={x.freight?.inbound}
                      pattern="[0-9]+"
                      required={b.live && l.kind === "FBT"}
                    />
                  </label>
                  {l.kind === "ShipBob" && (
                    <label>
                      <span>
                        <input
                          type="checkbox"
                          style={{ width: 15, minHeight: 0, height: 15 }}
                          disabled={!b.write}
                          name="create"
                        />{" "}
                        新建 ShipBob 单箱 WRO
                      </span>
                    </label>
                  )}
                  <button className="btn primary">登记头程发运</button>
                </form>
              )}
            {x.tracking && (
              <>
                <button className="btn" onClick={() => act("trace")}>
                  查询头程轨迹
                </button>
                {b.live ? (
                  <button className="btn primary" onClick={() => act("check")}>
                    同步入库实收
                  </button>
                ) : (
                  <form
                    className="fields"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void act("receive", {
                        good: Number(f.get("good")),
                        bad: Number(f.get("bad")),
                        close: f.has("close"),
                      });
                    }}
                  >
                    <div className="grid grid-cols-2 gap-3">
                      <label>
                        累计合格
                        <input
                          name="good"
                          type="number"
                          required
                          min={x.good}
                          defaultValue={x.actual! - x.bad}
                        />
                      </label>
                      <label>
                        累计破损
                        <input
                          name="bad"
                          type="number"
                          min={x.bad}
                          required
                          defaultValue={x.bad}
                        />
                      </label>
                    </div>
                    <label>
                      <span>
                        <input
                          type="checkbox"
                          name="close"
                          style={{ width: 15, minHeight: 0, height: 15 }}
                        />{" "}
                        按实收结案，剩余记为短少
                      </span>
                    </label>
                    <button className="btn primary">模拟仓库收货</button>
                  </form>
                )}
              </>
            )}
          </>
        )}
    </div>
  );
}
function Manage({ b, l, run }: Props & { l: Lane }) {
  const totals = balance(l);
  return (
    <div className="grid gap-4 break-words">
      <div className="between">
        <b>{l.sku}</b>
        <span className="badge">
          {l.kind} · {l.center}
        </span>
      </div>
      <small>
        货品 {l.goods} · 美国业务仓 {l.warehouse} · 起订 {l.moq} 件
      </small>
      <div className="between">
        <span>
          可售 {l.available} · 占用 {l.reserved}
        </span>
        <button className="btn" onClick={() => run({ op: "sync", lane: l.id })}>
          <RefreshCw size={14} />
          同步库存
        </button>
      </div>
      {!l.approval &&
        !l.batches.some((x) => x.po || x.pending || x.actual) &&
        !b.out.some((o) => o.lane === l.id) && (
          <button
            className="btn"
            onClick={() => {
              if (confirm("解除此映射并移除未采购的补货计划？"))
                void run({ op: "unbind", lane: l.id });
            }}
          >
            解除映射
          </button>
        )}
      {l.error && <p className="notice amber">{l.error}</p>}
      <details>
        <summary>
          补货规则 · {l.rule.minimum} → {l.rule.goal} 件
        </summary>
        <form
          className="fields"
          onSubmit={(e) => {
            e.preventDefault();
            void run({
              op: "rule",
              lane: l.id,
              rule: rule(new FormData(e.currentTarget)),
            });
          }}
        >
          <Rules value={l.rule} />
          <button className="btn">更新规则</button>
        </form>
      </details>
      {l.approval ? (
        <div className="toolbox">
          <b>自动采购 · 余量 {l.approval.remaining} 件</b>
          <small>
            规格 {l.approval.spec} · 至{" "}
            {new Date(l.approval.expires).toLocaleString()}
          </small>
          <button
            className="btn"
            onClick={() => run({ op: "disable", lane: l.id })}
          >
            关闭自动采购
          </button>
        </div>
      ) : (
        <details>
          <summary>授权 1688 自动采购</summary>
          <form
            className="fields"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget),
                limit = Number(f.get("limit"));
              if (
                confirm(
                  "授权 7 天内按自动补货计划向 1688 下单，累计最多 " +
                    limit +
                    " 件？",
                )
              )
                void run({
                  op: "authorize",
                  lane: l.id,
                  limit,
                  spec: f.get("spec"),
                });
            }}
          >
            <small>
              需先开启订单定时同步及自动补货计划。仅创建采购单，付款前请核价。
            </small>
            <label>
              1688 规格 ID
              <input name="spec" required defaultValue={b.live ? "" : "demo"} />
            </label>
            <label>
              7 天累计采购上限 · 件
              <input
                type="number"
                min={l.moq}
                name="limit"
                required
                defaultValue={l.rule.goal}
              />
            </label>
            <button
              className="btn"
              disabled={!b.buy || !b.poll || !l.rule.auto}
            >
              确认授权
            </button>
          </form>
        </details>
      )}
      <form
        className="grid grid-cols-2 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run({
            op: "plan",
            lane: l.id,
            qty: Number(new FormData(e.currentTarget).get("qty")),
          });
        }}
      >
        <input
          aria-label="手动补货量"
          type="number"
          min={l.moq}
          name="qty"
          required
          defaultValue={totals.suggest || l.moq}
        />
        <button className="btn">新建补货计划</button>
      </form>
      {l.batches.map((x) => (
        <Lot key={x.id} b={b} run={run} l={l} x={x} />
      ))}
    </div>
  );
}
export function USWarehouse({
  api,
  path,
  go,
}: {
  api: <T>(p: string, a?: object) => Promise<T>;
  path: string;
  go: (n: number) => void;
}) {
  const url = path + "/warehouse",
    query = useQuery({
      queryKey: ["warehouse", path],
      queryFn: () => api<WarehouseView>(url),
      refetchInterval: 20000,
    });
  const [selected, open] = useState(""),
    [busy, lock] = useState(false),
    [msg, tell] = useState("");
  const [file, setFile] = useState("");
  const b = query.data;
  if (!b || query.error)
    return <main>{query.error?.message || "加载库存…"}</main>;
  const lane = b.lanes.find((l) => l.id === selected);
  const group = b.loads?.find((x) => x.id === selected);
  async function run(a: object) {
    if (busy || !b) return;
    lock(true);
    tell("");
    setFile("");
    try {
      const result = await api<{ download?: string; printing?: boolean }>(url, {
        ...a,
        rev: b.rev,
        target: b.target,
      });
      if (result?.download) {
        setFile(result.download);
      }
      if (selected === "new" || ("op" in a && a.op === "unbind")) open("");
      if (
        selected === "pack" ||
        ("task" in a && (a.task as any)?.action === "discard")
      )
        open("");
      tell(result?.printing ? "平台正在生成箱唛，请稍后重查" : "");
    } catch (e) {
      tell((e as Error).message);
    } finally {
      await query.refetch();
      lock(false);
    }
  }
  const jobs = b.lanes.flatMap((l) =>
    l.batches.filter((x) => x.freight).map((x) => ({ l, x, f: x.freight! })),
  );
  const sum = (k: "transit" | "collected" | "planned" | "loss") =>
    b.lanes.reduce((n, l) => n + balance(l)[k], 0);
  return (
    <main className="catalog">
      <div className="between flex-wrap gap-2">
        <h1>美国仓与 FBT</h1>
        <span className="badge">
          {!b.live ? "模拟环境" : b.write ? "ShipBob 写入开启" : "ShipBob 只读"}
        </span>
      </div>
      <div className="pipeline">
        <button onClick={() => go(11)}>
          订单履约 <ArrowUpRight size={14} />
        </button>
        <span>{b.poll ? "随订单同步库存" : "手动同步库存"}</span>
        <a
          href="https://scm-us.tiktok.com/home"
          target="_blank"
          rel="noreferrer"
        >
          FBT 入库计划 ↗
        </a>
      </div>
      <div className="kpi">
        {[
          ["待采购及到货", sum("planned")],
          ["国内集运", sum("collected")],
          ["头程在途", sum("transit")],
          ["美国可售", b.lanes.reduce((n, l) => n + l.available, 0)],
        ].map(([k, v]) => (
          <section key={k}>
            <small>{k}</small>
            <strong>{v}</strong>
          </section>
        ))}
      </div>
      {!!jobs.length && (
        <article>
          <div className="between flex-wrap gap-2">
            <h2>头程与送仓</h2>
            <span className="badge">
              累计入账 ¥
              {(
                jobs.reduce(
                  (sum, { f }) =>
                    sum + (f.cost ? allocate(f.cost, 0).total : 0),
                  0,
                ) / 100
              ).toFixed(2)}
            </span>
          </div>
          <div className="grid gap-2 mt-3">
            {jobs.map(({ l, x, f }) => (
              <button
                key={x.id}
                className="between flex-wrap gap-2 text-left py-2"
                onClick={() => {
                  tell("");
                  open(l.id);
                }}
              >
                <span>
                  <b>{x.carton}</b> · {l.kind} {l.center}
                  <br />
                  <small>
                    {f.form.mode} · {f.form.eta} · {f.booking ?? "待订舱"}
                  </small>
                </span>
                <span className="badge">
                  {x.issue ||
                    x.pending ||
                    (!f.booking
                      ? "待订舱"
                      : !f.release
                        ? "待放行"
                        : f.form.delivery !== "SMALL_PARCEL" && !f.appointment
                          ? "待预约"
                          : !x.closed
                            ? "待收货"
                            : !f.cost
                              ? "待入账"
                              : "已结批")}
                </span>
              </button>
            ))}
          </div>
        </article>
      )}
      <LoadBoard
        b={b}
        open={(id) => {
          tell("");
          open(id);
        }}
      />
      {!selected && msg && (
        <p role="status" className="notice">
          {msg}
        </p>
      )}
      <article>
        <div className="between flex-wrap gap-2">
          <h2>分仓库存</h2>
          <button
            className="btn primary"
            disabled={!b.skus.length || busy}
            onClick={() => {
              open("new");
              tell("");
            }}
          >
            <Plus size={16} />
            绑定仓库
          </button>
        </div>
        {!b.lanes.length && (
          <div className="empty">
            <Warehouse size={28} />
            {b.skus.length
              ? "绑定已上架 SKU 与美国仓货品"
              : "请先在铺货任务完成上架"}
          </div>
        )}
        {b.lanes.map((l) => {
          const v = balance(l);
          return (
            <div key={l.id} className="entry between flex-wrap gap-3">
              <div>
                <b>{l.sku}</b>
                <small className="block">
                  {l.kind} · {l.center}
                </small>
              </div>
              <div>
                可售 {l.checked ? l.available : "—"} · 占用 {l.reserved}
                <small className="block">
                  {l.checked
                    ? new Date(l.checked).toLocaleString()
                    : "待首次同步"}
                </small>
              </div>
              <div>
                补货中 {v.planned + v.collected + v.transit}
                <small className="block">
                  {l.rule.auto ? "自动计划" : "手动补货"} · 目标 {l.rule.goal}
                </small>
              </div>
              <span
                className={l.error || v.loss || v.suggest ? "tag" : "badge"}
              >
                {l.error ||
                  (v.loss
                    ? "入库差异 " + v.loss
                    : v.suggest
                      ? "建议补 " + v.suggest
                      : "预计 " + v.projected + " 件")}
              </span>
              <button
                className="btn"
                disabled={busy}
                onClick={() => {
                  open(l.id);
                  tell("");
                }}
              >
                批次管理
              </button>
            </div>
          );
        })}
      </article>
      <article className="mt-5">
        <div className="between">
          <h2>美国本地出库</h2>
          <button className="btn" onClick={() => go(11)}>
            运单回传 <ArrowUpRight size={14} />
          </button>
        </div>
        {!b.orders.length && <div className="empty">请先同步店铺订单</div>}
        {b.orders.map((o) => {
          const out = b.out.find((x) => x.order === o.id),
            choices = b.lanes.filter(
              (x) =>
                x.sku === o.sku &&
                (!b.live ||
                  (x.kind === "ShipBob" && x.warehouse === o.warehouse)),
            );
          const submit = (op: string, l: Lane) =>
            run({ op, lane: l.id, order: o.id, orderRev: o.rev });
          return (
            <div key={o.id} className="entry between flex-wrap gap-3">
              <div>
                <b>
                  {o.sku} × {o.qty}
                </b>
                <small className="block">
                  {o.id} · {o.status}
                </small>
              </div>
              {out ? (
                <>
                  <div>
                    {out.status}
                    <small className="block">
                      {out.remote} · {out.carrier} {out.tracking}
                    </small>
                  </div>
                  {out.remote && (
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        submit(
                          "refresh",
                          b.lanes.find((l) => l.id === out.lane)!,
                        )
                      }
                    >
                      同步出库单
                    </button>
                  )}
                </>
              ) : o.fbt ? (
                <span className="badge">
                  FBT 平台履约 · {o.tracking || o.status}
                </span>
              ) : o.blocked ? (
                <small>当前订单不可出库</small>
              ) : choices.length ? (
                choices.map((l) => (
                  <button
                    key={l.id}
                    className="btn"
                    disabled={busy || l.available < o.qty || !b.write}
                    onClick={() => {
                      if (
                        confirm(
                          "确认调用 " + l.kind + " 履约订单 " + o.id + "？",
                        )
                      )
                        void submit("ship", l);
                    }}
                  >
                    {l.kind} · {l.center} 出库
                  </button>
                ))
              ) : (
                <small>待匹配美国仓</small>
              )}
            </div>
          );
        })}
      </article>
      {selected && (
        <Sheet
          title={
            group
              ? "分仓发运 · " + group.id.slice(0, 8)
              : selected === "pack"
                ? "创建装箱单"
                : lane
                  ? "补货与入库"
                  : "绑定仓库"
          }
          close={() => {
            if (!busy) {
              setFile("");
              open("");
            }
          }}
        >
          <fieldset disabled={busy} className="min-w-0">
            <div role="status" className="sticky top-0 z-10 bg-[var(--bg)]">
              {busy ? "处理中…" : msg}{" "}
              {file && (
                <a className="btn" href={file} target="_blank" rel="noreferrer">
                  下载 FBT 箱唛与装箱单 ZIP
                </a>
              )}
            </div>
            {group ? (
              <Shipment b={b} g={group} run={run} />
            ) : selected === "pack" ? (
              <Pack b={b} run={run} />
            ) : lane ? (
              <Manage
                key={
                  lane.id +
                  ":" +
                  lane.batches.map((x) => x.id + batchState(x)).join()
                }
                l={lane}
                b={b}
                run={run}
              />
            ) : (
              <Bind b={b} run={run} />
            )}
          </fieldset>
        </Sheet>
      )}
    </main>
  );
}
