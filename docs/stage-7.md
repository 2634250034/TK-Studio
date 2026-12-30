# 第七阶段 · 美国仓与 FBT

适用美区跨境自运营店从中国批量备货到美国仓。先确认店铺和商品的履约权限，再采购发运。首批建议选一个稳定出单的普通单规格 SKU，在一个仓完成小批量验收。两个渠道同时启用前，明确各渠道可售库存归属，避免同一批货重复承诺。

## 渠道选择与接入范围

| 渠道 | 适用条件 | TK Studio 当前能力 |
| --- | --- | --- |
| [TikTok FBT](https://seller-us.tiktok.com/university/essay?knowledge_id=8644984183162670) | 本店已开通，商品可绑定。优先用于 TikTok 专供库存 | 关联平台入库单、查询收货差异和仓库库存、跟随平台订单同步。平台负责拣配发运 |
| [ShipBob 美国仓](https://www.shipbob.com/shipbob-locations/usa/) | 已签约，店铺订单允许 [美国境内 Seller Shipping](https://seller-us.tiktok.com/university/essay?knowledge_id=8308896260065025)，需要独立第三方仓 | 创建或关联 WRO 入库预报、查询收货和可售、提交美国本地出库单、查询运单。由 ShipBob 按渠道配置分仓 |
| [递四方头程](https://www.4px.com/view/receive.html) 和 [海外仓](https://www.4px.com/view/warehouse.html) | 作为国内集运和中美运输询价候选 | 可登记实际承运商、提单和预计到仓日。未接入其订舱或仓储 API，先取得路线、预约、清关和签收回单的书面确认 |

[ShipBob Freight 服务范围](https://support.shipbob.com/s/article/Freight-FAQs)不能用于推定中国到美国已开通。向货代确认起运城市、箱规、计费重、美国目的仓邮编、进口责任、税费、末端预约和拒收重派费用。向仓方索取收货、仓储、拣配、包装、尾程分区、退件和最低消费报价，参考 [ShipBob 询价入口](https://www.shipbob.com/pricing/)。比较同一商品同一销量下的成本，头程分摊用整批集运、运输、清关和送仓成本除以实际合格件数。系统本阶段没有把这些实付费用自动摊入利润。

## 首次配置

1. 以店主身份授权美国店铺，同步商品及订单，打开「美国仓与 FBT」。演示模式使用模拟数据。生产环境沿用项目的身份验证、密钥加密和店铺授权配置。通过 API Key 管理录入服务商凭据。
2. **FBT** 在 [美国 FBT 后台](https://scm-us.tiktok.com/home) 完成准入和商品绑定。检查应用的 seller.fbt.info 权限并在变更权限后重新授权。按[仓库列表](https://partner.tiktokshop.com/docv2/page/670d588b192d3d0308430d56)核对仓号，手工绑定 FBT 仓号与 Goods ID。按 [IBR 指南](https://seller-us.tiktok.com/university/essay?knowledge_id=6355939885090574)在平台创建入库单、取得箱唛和预约要求，按指定 Hub 或履约中心发货。录入纯数字入库单号。中转仓签收不能直接计为可售。
3. **ShipBob** 依据[开发者指南](https://developer.shipbob.com/quickstart)取得私有访问令牌与渠道 ID，确认商品、库存、收货和订单权限。在美国仓页面填写渠道、履约中心、[商品](https://developer.shipbob.com/api/products/get-product)与库存 ID。仅支持 SKU 一致的单变体商品。确保渠道 Standard 配送服务和美国仓路由正确。若已有原生渠道自动导单，先排除重复下单风险。
4. **采购与物流** 在 1688 申请交易权限，配置采购凭据和 TK_1688_WAREHOUSE 国内收货信息。头程查件需 Shippo 凭据及支持的承运商代码。海运提单等无法查询时，按货代回单和仓方收货结果核对。
5. **生产开关** TK_ENABLE_PURCHASE 控制真实采购，TK_ENABLE_US_WAREHOUSE 控制 ShipBob 创建预报与出库，TK_ENABLE_LIVE_SHIP 控制原有发货回传。均默认关闭。先验证只读数据，再按需逐项开启并重启服务。

## 从采购到美国本地履约

1. 绑定店铺 SKU 和货源，设起订量、补货点和目标量。同步库存后，查看「批次管理」。可以手建补货计划，也可以开启自动规划。
2. 提交 1688 采购或登记外部采购单。付款仍由人工完成。国内仓点货后登记采购单、国内单号、唯一箱号和实收件数。当前按单 SKU、单箱、独立运单处理，不支持混装或共用提单的拆分核销。
3. 先按仓方要求完成预报和贴标。登记运输方式、承运商、运单、预计到仓日和入库单。ShipBob 的普通单箱货可在取得运单后通过系统创建 [WRO](https://developer.shipbob.com/guides/receiving)。发货前在仓方后台核实预报成功并取得标签。订舱、清关、打印入仓标签及预约送仓在外部完成。
4. 同步收货与库存。FBT 按[入库详情](https://partner.tiktokshop.com/docv2/page/get-fbt-inbound-order-details-202602)累计合格与不良件数，短收且未齐的批次继续保留在途，需人工向平台核实。ShipBob 待 Completed 后按已上架数记合格，已收未上架部分单列核查。数量回退、超收或仓货不符会拒绝更新。异常时暂停自动采购，核对箱号、照片、签收回单及仓方记录。
5. FBT 读取[库存查询字段](https://ttspa.docs.isaackogan.com/openapi/reference/operations/searchfbtinventory/)，ShipBob 读取[分仓库存](https://developer.shipbob.com/api/inventory/get-all-inventory-levels-grouped-by-fulfillment-center)。两者均从仓方同步到工作台。此版本未将第三方仓可售推回 TikTok，需安排店铺库存维护。[TikTok 普通库存更新接口](https://partner.tiktokshop.com/docv2/page/update-inventory)排除 FBT。
6. 按 [TikTok 订单履约类型](https://partner.tiktokshop.com/docv2/page/order-api-overview)分流。真实 FBT 订单由平台发货。符合条件的单 SKU 美国卖家配送订单可手动提交 [ShipBob 出库](https://developer.shipbob.com/guides/orders)，提交前核对店铺、仓库、近期库存、商品及收件地址。取得[追踪号](https://developer.shipbob.com/2026-07/guides/tracking)后，到订单履约核实平台承运商并完成回传，最后在 TikTok 核对签收状态。

## 补货与运行检查

预计库存 = 仓方可售 + 计划及采购待到 + 国内实收待发 + 尚未收货的在途件数。占用库存单列。预计库存不高于补货点时，建议量取起订量与目标缺口的较大值。例如可售 6 件、在途 4 件、补货点 10、目标 40、起订量 5，则建议补 30 件。

开启订单定时同步后，每五分钟轮询，订单翻页结束后每轮最多处理五条仓库映射，每条最多刷新三笔待跟踪出库单。大量 SKU 需预留轮询延迟。自动规划和采购提交分开控制。店主可按映射授权指定 1688 规格，七天内按件数累计限额，包含授权前尚未采购的自动计划。授权前先检查积压计划和价格，件数上限无法限制采购金额。变更规则或停用同步后重新检查授权。

采购、预报或出库返回不确定时保留锁定记录。先在供应商或仓方后台按采购单、运单或订单引用核查，禁止盲目重发。当前没有自动解锁和远端撤单，需人工对账处理。

## 上线验收

- 执行 `node --import tsx --test tests/*.test.ts` 和 `pnpm build`。演示环境可在批次管理模拟部分收货、差异入库和出库查询。
- 用一个真实 SKU 核对平台仓号、库存 ID、可售和占用。对照一张已有入库单检查收货明细，连续同步两次确认无重复。
- 选择小额实单，核对采购数量、国内实收、头程签收、仓方上架和可售变化。确认出库仅发生一次，承运商和追踪号能在 TikTok 查到，随后再启用自动采购。
- 本次仅完成本地及模拟验证，没有使用商家生产凭据，也没有发起真实交易。
