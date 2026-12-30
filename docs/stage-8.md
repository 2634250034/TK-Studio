# 第八阶段 · 中国集运仓到美国海外仓

入口在「美国仓与 FBT → 批次管理」。确认国内集运后展开「4PX 头程与入仓」。演示环境用本地数据，生产写入需独立配置。沿用单 SKU、单箱、单运单批次。首批建议选无批号和效期要求的普货。

## 调研与选线

[递四方 B2B 服务](https://www.4px.com/view/b2b.html)列有空运、海运头程及到门业务。页面上的部分备货时效仅针对 4PX 自营仓。发往 FBT 或 ShipBob 时，先向业务经理取得具体目的仓的报价和预约承诺。[开放平台](https://open.4px.com/apiInfo/introduce)介绍了物流 API，[公开区域接口目录](https://open.eu.4px.com/apiInfo/apiDetail?itemId=1&mainId=27)中的 WMS 入库创建用途是仓储预报。未能从公开资料核实中国到美国第三方仓的订舱、申报与预约方法名、版本和报文。

目前提供 TK Studio 合同网关客户端、合同价试算、申报资料导出及人工回执。**未交付递四方原生协议转换服务**。没有网关时，即使拿到 4PX App Key 也不能直接提交头程业务。请向递四方申请下列资料，凭据只放在受控服务端。

- 中国起运地、美国目的仓完整地址和仓号、渠道产品代码、交货方式、禁限运、计费重、最低消费及超长、偏远、预约、重派附加费。分清到港、到门、送仓并取得签收证明的责任范围。
- B2B 合同账号及 API 产品权限、测试环境、签名和授权规范、报价有效期、订舱确认与撤销、客户参考号查单、出口申报、进口放行、预约、异常及 POD 样例。
- 确认报关行、进口主体、税费承担方、商业发票和授权文件的提交方式。系统仅校验数值和格式，不判断税则归类、申报真实性或准入资格。

[FBT 入库指南](https://seller-us.tiktok.com/university/essay?knowledge_id=6355939885090574)与[卡车预约说明](https://seller-us.tiktok.com/university/essay?knowledge_id=6355939885418254&lang=en)区分包裹和卡车送仓。按最终一程选择配送方式，LTL、FTL 需提前预约，官方指南要求至少提前四个工作日。页面仅校验申请时间在未来，实际时段和节假日由仓方确认。入库计划的到仓周与卡车预约号分别管理。

## 操作与验收

1. 店主在已绑定的美区仓库选择采购批次，登记实装、国内运单和箱号。录入收发仓地址、箱规、到仓日期、末端方式、进口商、品名、材质、用途、产地、HTS 和单价。示例值只用于模拟。CSV 供货代核对，商业发票、正式申报和放行由有权限的主体办理。
2. 填写合同价。材积重用长宽高厘米乘积除以合同系数。取毛重和材积重的较大值，向上进位至 0.5 kg。试算价为最低运费与计费重乘公斤价的较大值加附加费。仅适合这类公斤价合同，整柜、按方或阶梯价应另行核价。网关报价独立显示金额、报价号及到期时间。
3. FBT 先在[官方合作伙伴中心](https://partner.tiktokshop.com/docv2/page/create-or-update-inbound-plan-202602)确认应用和美国店铺入库写入权限并重新授权。TK_ENABLE_FBT_INBOUND=true 开启建单、确认和装箱。按下表顺序操作。默认关闭时使用已有 IBR。ShipBob 使用第七阶段 WRO。
4. 核对目的仓及可能产生的费用，确认方案后创建入库单。确认箱规和配送方式，再提交 FBT 装箱。取得官方 ZIP 后解压打印原始箱唛，核对仓号、IBR、箱号和可扫描性。禁止使用演示箱唛发运。平台的装箱提交和实际头程交货分开记录。
5. 获取有效报价后，由店主确认金额触发订舱。提交报关委托后核对出口单和进口放行回执。到仓预约需要入库单号，时间用目的仓当地时间及其 UTC 偏移。网关返回申请号后，还要等预约号和确认时间。未配网关时可在外部办理并逐项登记回执。
6. 交货后填写真实运单和对应承运商，登记发运。沿用第七阶段查件和收货同步。启用订单定时同步后，每轮对选中仓库映射中最久未查的一笔未结批网关订舱查询缺失回执。也可以主动同步。异常时先核对服务商记录，不要重新订舱。承运商不受 Shippo 支持时使用[递四方查件](https://track.4px.com/)或业务回单。
7. 填写人民币实际账单，包括运输、清关服务、关税、派送、其他费用。每批只入账一次。按合格入库数分摊，先整除到分，再把余数逐件补一分。例，150.01 元分给 40 件，其中一件 3.76 元，其余 39 件 3.75 元。未结批或合格数为零时保留待分摊金额。跨批合并账单须先拆分。未接入逐销售订单批号追溯和美元利润自动回写。

## FBT 实现范围

使用现有 TikTok 店铺签名和授权。公开官方文档页面在调研环境仅返回脚本外壳，具体字段依据下列第三方 API 索引实现。生产前在 [Partner Center](https://partner.tiktokshop.com/docv2/page/confirm-inbound-method-202603) 逐个核对区域权限和真实报文。

| 接口 | 处理 |
| --- | --- |
| [创建计划](https://ttspa.docs.isaackogan.com/openapi/reference/operations/createorupdateinboundplan/) | POST /fbt/202602/create_update_inbound_plan，使用批次幂等键和 cartons |
| [可选方式](https://ttspa.docs.isaackogan.com/openapi/reference/operations/listavailableinboundmethods/) | 选取包含预计到仓日的 D2FC 完整时间窗。改期清除旧方案和报价 |
| [分仓详情](https://ttspa.docs.isaackogan.com/openapi/reference/operations/getinboundmethoddetail/) | Executing 时稍后刷新。仅接受匹配仓号、单箱、货号、数量及配送类型的成功方案 |
| [确认方案](https://ttspa.docs.isaackogan.com/openapi/reference/operations/confirminboundmethod/) | POST /fbt/202603/confirm_inbound_method，校验有效期，预期只返回一个子单 |
| [提交装箱](https://ttspa.docs.isaackogan.com/openapi/reference/operations/shipinboundorder/) | POST /fbt/202603/ship_inbound_order，回执须匹配入库单号 |
| [获取箱唛](https://ttspa.docs.isaackogan.com/openapi/reference/operations/printinboundorderlabels/) | POST /fbt/202602/inbound_orders/label_print，保持参数一致，每 4 秒重查，单次操作最多追加三次，仍在生成可再次查询。HTTPS 临时下载链接不持久化 |

## 合同网关协议

此协议为 TK Studio 自定义。需由部署方按实际 4PX 合同实现转换，禁止把官方路由器 URL 或 App Secret 直接填入。将 TK_4PX_GATEWAY 配成受信任的自建 HTTPS 端点，重启后到 API Key 管理保存该店铺的网关 Bearer 令牌。外部服务须按令牌区分客户及权限。网关会接收货值、进出口主体、地址和合同价等商业信息。

统一 POST JSON，超时 15 秒，禁止重定向。写入请求的 Idempotency-Key 为批次 UUID、短横线及 action，读操作附加版本。网关必须去重并按参考号保存服务商原始回执。公共请求字段为 action、batch、sku、carton、quantity、warehouse、kind、form，已有 inbound、booking、tracking、declaration、request 时一并附上。form 结构见 [领域定义](../packages/domain/freight.ts)，usd 为美分，rate、minimum、extra 和 cny 为人民币分。

| action | 附加请求 | 成功响应示例 |
| --- | --- | --- |
| quote | 无 | `{"id":"Q1","cny":35000,"expires":1893456000000}`，绝对毫秒时间戳 |
| book | quote 原报价，须验证客户、货物、目的仓、金额及有效期 | `{"booking":"B1"}`，仅已确认受理的订舱号 |
| declare | 订舱记录及申报资料 | `{"declaration":"D1"}`，委托受理号 |
| slot | time 含时差的 ISO 时间及入库单号 | `{"request":"R1"}`，预约申请号 |
| status | 按订舱号查回执 | `{"booking":"B1","export":"E1","release":"C1","appointment":"A1","time":"2027-05-10T10:00:00-07:00"}`，未取得的字段省略 |

外部写入前保存待核实标记。网络中断、响应格式错误或返回多个入库单时保留锁定，先查平台流水再由维护人员核账。当前没有远端撤单和自动解锁能力。严禁使用演示回执替代生产确认。

## 验证

运行 `pnpm build` 和 `node --import tsx --test tests/*.test.ts`。已使用隔离数据库和 Chrome 模拟国内集运至差异分摊的操作。未使用生产令牌，未发送真实订舱、申报、预约或收费请求。
