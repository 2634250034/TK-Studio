import { useState } from "react";
import { Sparkles, Plus, Trash2 } from "lucide-react";
import type { Draft, CatalogView } from "../../../packages/domain/listing";

export function VariantFields({ d }: { d: Draft }) {
  const [second, toggle] = useState(!!d.variants?.second);
  const [rows, set] = useState(
    (d.variants?.extra ?? []).map((x, i) => ({ ...x, key: String(i) })),
  );
  return (
    <section className="toolbox">
      <div className="between">
        <b>销售规格 · {1 + rows.length} SKU</b>
        <button
          type="button"
          className="btn"
          disabled={rows.length >= 49}
          onClick={() =>
            set([
              ...rows,
              {
                sku: "",
                value: "",
                quantity: d.offer.moq,
                price: d.price,
                key: crypto.randomUUID(),
              },
            ])
          }
        >
          <Plus size={14} />
          添加规格
        </button>
      </div>
      <small>
        共享采购成本、重量与仓库，合计库存上限 {d.offer.stock}{" "}
        件。批量改价和改量仅影响主规格。
      </small>
      <input type="hidden" name="_count" value={rows.length} />
      {!!rows.length && (
        <div className="grid grid-cols-2 gap-2">
          <label>
            平台属性 ID
            <input
              required
              name="_attr"
              pattern="[0-9]+"
              placeholder="如颜色属性 ID"
              defaultValue={d.variants?.attribute}
            />
          </label>
          <label>
            主规格值
            <input
              required
              name="_primary"
              placeholder="Black"
              defaultValue={d.variants?.primary}
            />
          </label>
        </div>
      )}
      {!!rows.length && (
        <>
          <button type="button" className="btn" onClick={() => toggle(!second)}>
            {second ? "移除第二属性" : "添加第二属性（如尺码）"}
          </button>
          {second && (
            <div className="grid grid-cols-2 gap-2">
              <label>
                第二属性 ID
                <input
                  required
                  name="_attr2"
                  pattern="[0-9]+"
                  defaultValue={d.variants?.second?.attribute}
                />
              </label>
              <label>
                主规格第二属性值
                <input
                  required
                  name="_primary2"
                  defaultValue={d.variants?.second?.primary}
                />
              </label>
            </div>
          )}
        </>
      )}
      {rows.map((r, i) => (
        <div key={r.key} className="grid grid-cols-2 gap-2">
          <label>
            规格值
            <input required name={"_v" + i} defaultValue={r.value} />
          </label>
          {second && (
            <label>
              第二属性值
              <input required name={"_b" + i} defaultValue={r.secondary} />
            </label>
          )}
          <label>
            商家 SKU
            <input required name={"_s" + i} defaultValue={r.sku} />
          </label>
          <label>
            售价 $
            <input
              type="number"
              min=".01"
              step=".01"
              required
              name={"_p" + i}
              defaultValue={r.price / 100}
            />
          </label>
          <label>
            数量
            <input
              type="number"
              min="1"
              required
              name={"_q" + i}
              defaultValue={r.quantity}
            />
          </label>
          <button
            type="button"
            className="btn"
            onClick={() => set(rows.filter((x) => x !== r))}
          >
            <Trash2 size={14} />
            移除规格
          </button>
        </div>
      ))}
    </section>
  );
}
export function variantPatch(f: FormData) {
  const n = Number(f.get("_count"));
  return n
    ? {
        attribute: f.get("_attr"),
        primary: f.get("_primary"),
        second: f.has("_attr2")
          ? { attribute: f.get("_attr2"), primary: f.get("_primary2") }
          : undefined,
        extra: Array.from({ length: n }, (_, i) => ({
          sku: f.get("_s" + i),
          value: f.get("_v" + i),
          secondary: f.get("_b" + i) ?? undefined,
          quantity: Number(f.get("_q" + i)),
          price: Math.round(Number(f.get("_p" + i)) * 100),
        })),
      }
    : null;
}
async function square(source: Blob, pad = false) {
  const bmp = await createImageBitmap(source);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1200;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 1200, 1200);
  const scale = (pad ? 1060 : 1200) / Math.max(bmp.width, bmp.height),
    w = bmp.width * scale,
    h = bmp.height * scale;
  ctx.drawImage(bmp, (1200 - w) / 2, (1200 - h) / 2, w, h);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.9);
}
export type PhotoApi = (a: object) => Promise<{ image: string; uri: string }>;
export function Photo({
  c,
  d,
  send,
}: {
  c: CatalogView;
  d: Draft;
  send: PhotoApi;
}) {
  const [source, set] = useState(""),
    [preview, show] = useState(""),
    [uri, apply] = useState(d.image),
    [busy, lock] = useState(false),
    [error, fail] = useState("");
  async function run(fn: () => Promise<void>) {
    lock(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <section className="toolbox">
      <b className="flex gap-2 items-center">
        <Sparkles size={16} />
        商品主图 · {c.live ? "AI 白底优化" : "本地预览"}
      </b>
      <small>
        {c.live
          ? "仅使用有授权的图片。优化会发送给百炼并消耗额度，请核对颜色、文字与配件后再上传。"
          : "演示仅在浏览器内居中留白，不调用 AI 或上传图片。"}
      </small>
      <input
        aria-label="选择主图"
        type="file"
        disabled={busy}
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          void run(async () => {
            set("");
            show("");
            if (file.size > 10000000) throw Error("图片请小于 10 MB");
            set(await square(file));
            if (!c.live) show(await square(file, true));
          });
        }}
      />
      {source && (
        <div className="grid grid-cols-2 gap-2">
          <figure>
            <img alt="原图" src={source} />
            原图
          </figure>
          {preview && (
            <figure>
              <img alt="预览" src={preview} />
              {c.live ? "AI 优化" : "本地留白"}
            </figure>
          )}
        </div>
      )}
      {source && c.live && (
        <button
          type="button"
          className="btn"
          disabled={busy || !c.ai || !c.target}
          onClick={() =>
            run(async () => {
              const r = await send({
                op: "optimize",
                target: c.target,
                image: source,
              });
              show(await square(await (await fetch(r.image)).blob()));
            })
          }
        >
          百炼 AI 优化
        </button>
      )}
      {preview && (
        <a className="btn" download="main.jpg" href={preview}>
          下载预览图
        </a>
      )}
      {source && c.live && c.owner && (
        <button
          type="button"
          className="btn"
          disabled={busy || !c.target}
          onClick={() =>
            run(async () =>
              apply(
                (
                  await send({
                    op: "upload",
                    target: c.target,
                    image: preview || source,
                  })
                ).uri,
              ),
            )
          }
        >
          确认并上传{preview ? "优化图" : "原图"}到 TikTok
        </button>
      )}
      {busy && <small>图片处理中…</small>}
      {error && <p className="amber">{error}</p>}
      {c.live && (
        <label>
          平台已上传主图 URI
          <input
            name="image"
            value={uri}
            onChange={(e) => apply(e.target.value)}
          />
        </label>
      )}
    </section>
  );
}
