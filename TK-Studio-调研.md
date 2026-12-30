# TK-Studio｜TikTok Shop 美国跨境自运营接入调研

2026-12-30 · 中国供货，计划通过货运公司履约，首店自用，后续多店。依据公开的官方文档、服务商资料和代码仓库。未登录店铺、申请权限、付费采购或实测下单。文中的“支持”表示有相应公开能力，实际开通情况以店铺授权、合同和真实订单为准。

## 1　先决定物流，再定可卖的商品

**建议立项，首版做自有店经营系统。** 最值得先验证的是一件商品从中国发出后，能否沿店铺允许的线路交货、取得有效扫描、核对实际账单并赚钱。这个验证直接决定选品范围、售价底线和货代接入方式。

[官方美国履约模式说明](https://seller.tiktokglobalshop.com/university/essay?from=policy&identity=1&knowledge_id=4940255381341969&role=1&shop_region=us)将跨境直邮和美国本地备货分开，后者包括自履约、TikTok Shipping 和 FBT。[美国保证金政策](https://seller.tiktokglobalshop.com/university/essay?default_language=zh-CN&knowledge_id=4145812335904529)规定，自 2026-12-23 起，已开通直邮的店铺基础保证金为 3,000 美元，未开通的为 1,500 美元。另核类目及风险保证金。保证金作为资金占用单列。缴纳保证金本身不能证明有直邮权限。

| 店铺和订单证据 | TK-Studio 如何处理 | 采购哪类服务 |
|---|---|---|
| 直邮已开、目标类目和中国仓可用，订单要求平台物流 | 获取平台包裹与面单，按指引预约揽收或送到指定仓，记录实际交接 | 只补齐国内取件、打包或送仓。国内快递单号单独存储 |
| 直邮已开，订单明确允许卖家自发货 | 用配送选项查可选承运商，核对具体线路和回传单号，货代下单后回传平台并核验首扫 | 测试可提供平台认可单号和全程轨迹的中国至美国服务 |
| 只有美国本地仓权限 | 国内集货后批量运到合规美国仓或 FBT，按入库可售数发布，美国境内履约 | 头程货代、清关、美国仓、退货处理。再按订单选平台或自发货 |
| 权限未知、订单要求与货代方案冲突、地址被遮蔽且无法履约 | 暂停自动发货并告警，可继续读数据、估价和做草稿 | 暂缓充值和批量采购 |

核验依据为[美国履约规则](https://seller.tiktokglobalshop.com/university/essay?from=policy&identity=1&knowledge_id=695578698893057&role=1)、[可用承运商接口](https://partner.tiktokshop.com/docv2/page/650aa48d4a0bb702c06d85cd?external_id=650aa48d4a0bb702c06d85cd)和[发货接口](https://partner.tiktokshop.com/docv2/page/650aa4f1defece02be6e7cb1?external_id=650aa4f1defece02be6e7cb1)。平台承运时查第三方承运商会报错。自发货回传 shipping_provider_id 和 tracking_number。不能凭货代支持美国推断平台接受该线路。按订单实际截止时间告警，区分生成面单、揽收扫描、运输中和送达。

**第一轮证据清单**　从 Seller Center 记录店铺主体、发货仓国家、直邮状态、可售类目、退货仓、可选物流及保证金通知。取一笔同模式历史单核对配送选项、面单来源、首扫地和结算费用。没有历史单则在开发店验证流程，正式订单到来后再验证承运与扣费。截图或导出时遮盖买家资料、令牌和完整单号。

## 2　官方接入与自研边界

美区跨境卖家开发者走 [Global Partner Center 入驻指引](https://partner.tiktokshop.com/docv2/page/6789f73f18828103147a8ca1)。用自有卖家身份走 Seller Developer + Custom App。仅自用通常免常规应用审核，仍要核实市场、应用类别、权限及合规检查。官方对美英合作伙伴提示合规审查可能需三周以上，不能据此承诺本店开通时间。[开发者类型](https://partner.tiktokshop.com/docv2/page/tts-developer-types) · [审核流程](https://partner.tiktokshop.com/docv2/page/app-review-process)

| 业务 | 公开能力和证据 | TK-Studio 实现与验收 |
|---|---|---|
| 授权、多店 | [卖家授权](https://partner.tiktokshop.com/docv2/page/678e3a362dccb8030ea6f98c)、[Get Authorized Shops](https://partner.tiktokshop.com/docv2/page/6507ead7b99d5302be949ba9) | 分开保存卖家授权和店铺映射，按 shop_id、shop_cipher 路由，令牌自动续期，撤权停任务。第二店需能在对应授权范围内验证 |
| 商品与库存 | [商品 API 指南](https://partner.tiktokshop.com/docv2/page/solution-guidance-product-api)、[创建商品](https://partner.tiktokshop.com/docv2/page/6502fc8da57708028b42b18a?external_id=6502fc8da57708028b42b18a) | 同步类目、必填属性、品牌、认证、图片、SKU、价格与库存。保留内部货号到各店商品和 SKU 的映射，按店重新校验 |
| 定时铺货 | 创建接口 POST /product/202309/products 有 scheduled_sale，市场、类目、商家适用性需验证 | 支持时提前送审并设置开售时间。否则按时提交，不能保证准点上线。按店铺时区处理夏令时，保存 UTC。区分草稿、已提交、审核中、驳回、待开售、在售 |
| 订单与售后 | [订单列表](https://partner.tiktokshop.com/docv2/page/get-order-list-202309)、[订单状态](https://partner.tiktokshop.com/docv2/page/order-api-overview)、[退货退款查询](https://partner.tiktokshop.com/docv2/page/search-returns-202610)、[Webhook](https://partner.tiktokshop.com/docv2/page/64f1997e93f5dc028e357341) | 验签后先入队，按事件去重，回查当前状态，增量拉取和每日补漏。待付款、冻结、取消、退款分别统计。退款执行单独授权 |
| 经营看板 | [Get Shop Performance](https://partner.tiktokshop.com/docv2/page/get-shop-performance-202609)、[商品表现](https://partner.tiktokshop.com/docv2/page/kpkfccsa) | 申请 data.shop_analytics.public.read。按日、店、SKU 展示 GMV、订单、件数、客单价、退款、渠道。无分析权限先从订单汇总，流量及转化率留空 |
| 财务 | [账单](https://partner.tiktokshop.com/docv2/page/650a676f0fcef602bf2b91f0)、[按订单取 SKU 流水](https://partner.tiktokshop.com/docv2/page/get-transactions-by-order) | 获取收入、佣金、费用、物流、税和退款。后一个接口注明美区跨境卖家无法获取 2025-04-30 以前数据，历史缺口单列或导入旧报表 |
| 广告费 | [TikTok API for Business 的 GMV Max 报告](https://business-api.tiktok.com/portal/docs/run-a-gmv-max-campaign-report/v2.0)及[指标](https://business-api.tiktok.com/portal/docs/metrics-in-gmv-max-campaign-reports/v2.0) | 另验广告账户授权、维度和消耗字段。首版可导入广告账单。不能准确归到 SKU 的按规则分摊并标估算，广告归因成交额不累加到店铺成交额 |
| 物流与个人信息 | [买家信息遮蔽规则](https://partner.tiktokshop.com/docv2/page/pgd9hfyy)、[包裹接口](https://partner.tiktokshop.com/docv2/page/create-packages-202512) | 应用类别及市场会影响姓名、电话、地址可见性。第三方下单前验证必要字段，必要时按官方流程申请。平台面单走受限文件流，日志不存明文 |
| AI 选品、利润、角色与密钥 | 自研，店铺 API 提供部分输入 | 自家店铺经营数据用于复盘。跨店市场趋势另找获许可的数据服务。利润由账本公式算，AI 解释结果 |

若将来服务其他卖家，另走 ISV 路径，应用类型、授权链接、数据隔离和审核都需重审。官方将 25 个及以上卖家授权列为 Custom App 审核触发条件之一，Connector 等可能更早触发。它和自营店铺数量是两个概念。[审核规则](https://partner.tiktokshop.com/docv2/page/app-review-process)

## 3　第三方采购顺序

### 美区选品数据

| 服务 | 查到的接口与收费方式 | 建议 |
|---|---|---|
| [FastMoss 商品搜索](https://developers.fastmoss.com/api/docs/product/v1/search) · [API 价目](https://developers.fastmoss.com/api/pricing) | 有 US 示例。商品搜索、热销榜、商品关联视频各 $0.01/请求，关联达人 $0.02/请求 | 第一家试接。价格透明，可以先做关键词、榜单和达人集中度验证 |
| [Kalodata 开放平台](https://www.kalodata.com/academy/zh/docs/oc-api) · [接口目录](https://www.kalodata.com/open-center/docs) | 类目、商品、店铺、达人、视频、直播六类榜单和详情，积分扣费。文档称多数接口 10 次/10 秒 | 同一批美国商品做对照，先确定各接口积分、美元成本和历史窗口 |
| [EchoTik](https://opendocs.echotik.live/en) | 商品列表、趋势快照、批量详情及类目，公开文档可查 | 需要批量时间序列时优先测，待核美区字段、报价、历史回溯 |
| [PiPiADS MCP](https://github.com/pipiads-dev/pipiads-mcp-server) | 广告、商品和竞品研究工具 | 投放素材研究可选，单独验证授权与额度。素材使用权另核 |

**试算**　每天 30 次搜索、10 次热销榜、20 次关联视频、10 次关联达人，按上表单价共 0.80 美元/天，30 天 24 美元。仅为请求量测算，未计翻页、重试、最低购买量、税费和其他服务。网页会员、MCP 额度和 API 合同要分别确认。

**七天比测**　两家各取同一美国类目 30 款商品，统一时区、币种和窗口。记录商品 ID 匹配率、缺失率、延迟、每日增量、排名稳定性、每个有效候选的成本。有自营同款时对照自店实数。新店缺少实数时只评一致性。要求书面确认缓存期限、内部 BI、模型推理、衍生评分和未来多租户展示权。第三方销量按估算展示，禁止进入财务账本。

### 货源与物流

| 服务 | 实际可用证据 | 首轮决策 |
|---|---|---|
| [1688 开放平台](https://open.1688.com/)及[阿里官方分销接口示例](https://developer.alibaba.com/docs/doc.htm?articleId=122128&docType=1&source=search&treeId=1) | 有分销商品查询及图搜场景。示例用于淘宝业务，未证实普通跨境卖家可批量搜全站、自动采购或复用图片 | 国内找厂和样品首选，首版导入获授权的供应商报价、规格、实拍与库存表。自动采购等具体应用审核后单独接 |
| [CJ 商品同步](https://developers.cjdropshipping.com/en/api/start/Products-Synchronization-Processing.html) · [物流试算](https://developers.cjdropshipping.com/en/api/api2/api/logistic.html) · [额度](https://developers.cjdropshipping.com/en/api/api2/standard/points.html) | 可测试产品同步和物流询价，存在调用积分规则 | 适合先做有文档的供应链验证。实测库位、变体、称重、备货天数、包装和平台面单支持 |
| [云途](https://www.yunexpress.com/our-solutions/b2c/apparel-dedicated-line) · [OMS 接口规范](https://yunexpress-fileupload.oss-cn-shenzhen.aliyuncs.com/%E4%BA%91%E9%80%94%E7%89%A9%E6%B5%81API%E6%8E%A5%E5%8F%91%E8%A7%84%E8%8C%83OMS20230706.pdf) | 有跨境专线和公开旧版规范，需索取现行文档、客户号、价卡及测试环境 | 自发货获准后询小包价，逐线路核实尾程单号和首扫时效。服装专线不能推及其他品类 |
| [递四方 4PX](https://www.4px.com/view/warehouse.html?pindex=1) · [开放平台](https://open.4px.com/apiInfo/introduce) · [接口目录](https://open.au.4px.com/apiInfo/api) | 有仓配及 WMS 入库、出库 API。目录示例属区域站 | 中国集货到美国仓的候选。按实际签约地区确认接口、仓号、贴标、退货、费用导出和美仓服务 |
| [顺丰开放平台](https://open.sf-express.com/) | 有对接测试环境、电子面单能力 | 仅在平台允许自行送仓时测国内段，核对指定仓、截单时间和交接凭证 |
| [17TRACK](https://plus.17track.net/docs/guides/quickstart) · [Webhook](https://plus.17track.net/docs/guides/webhooks) | 注册运单、轨迹推送 | 多承运商补充监控，无法替代货运下单、官方面单或平台履约判定 |
| [TikTok 合作仓](https://seller.tiktokglobalshop.com/university/essay?identity=1&knowledge_id=7936190292952848) / [FBT](https://seller.tiktokglobalshop.com/university/essay?from=policy&identity=1&knowledge_id=4940255381341969&role=1&shop_region=us) | 面向美国本地备货的仓配路径 | 无直邮权限或稳定爆款需要备货时再比较，实际仓名单和费率按后台确认 |

**给货代的询价模板**　请按中国实际揽收城市至美国东、中、西部代表邮编，对 100g、300g、500g、1kg 普货分别报价，附包装尺寸、体积重除数、进位规则、燃油与偏远附加费、旺季费、关税承担方、清关与退件费。请提供具体渠道、首个有效扫描地点、首扫及签收时长中位数与 P90、尾程承运商、匿名轨迹样本、是否接受平台面单、异常赔偿、测试账号及脱敏账单。海外仓另列头程、入库、仓租、拣配、退仓及销毁。未拿到具体地址、货型、尺寸和合同价前不做最低价承诺。

## 4　AI 选品与定时铺货

1. **先限定可卖范围。** 首轮建议从无品牌、轻小、非带电、非液体、非儿童用途的收纳或桌面整理用品中抽样。这些是待验证的筛选条件，尚无真实销量证明。类目权限、物流线路、知识产权、资质、素材使用权、库存或交期不合格时直接拦截。
2. **生成候选。** 每日拉美区热销榜与关键词，按商品 ID 和规格去重。记录来源、采样时间、价格区间、近 7 天与前 7 天销量、关联视频和达人、头部达人占比。只有累计销量时从连续快照计算增量，缺失数据保留未知。
3. **匹配供货。** 同款至少比较两家报价，确认材质、尺寸、件数、包装后重量、最低起订量、库存更新时间、退换和发货承诺。用实样检查描述。AI 只能提出匹配候选，规格冲突转人工。
4. **按保守利润排队。** 建议初始权重为贡献利润率 35%、需求增长 25%、履约可靠性 20%、竞争分散度 10%、退货风险反向分 10%。在同类目内归一化。模拟运费涨 20%、售价降 10% 和退款率上升，压力情形亏损先复核。权重和阈值均为试验参数。
5. **生成英文草稿。** 模型仅使用有证据的材质、用途、尺寸和包装清单。逐字段保存依据，清除无凭据功效、品牌、认证与虚构评论。不得照搬竞品图片。根据[美区重复刊登规则](https://seller-us.tiktok.com/university/essay?knowledge_id=4404650481682190)，用图片、标题、来源款号和变体组合查重，避免重复铺货。
6. **排期和恢复。** 首批人工批准，按店设每日上限、最低价和暂停开关。运行前再查成本、仓库、库存、授权、类目规则。以店铺、来源商品、发布版本做唯一键。超时先查询远端，避免重复创建。失败保留请求 ID，驳回原因进入修订队列。
7. **回看效果。** 按上架批次做 7/14/30 天观察，比较曝光、点击、成交、履约、退货和结算贡献。将样本不足的款单列。仅在供货稳定、规则通过、利润达标的白名单中逐步开启自动发布。

## 5　利润与销售口径

- **选品预测**用预计卖家收入减采购、包装、境内段、国际段、关税与清关、仓配、佣金、平台费、广告和预期售后损失。按线路报价，不重复计入已包税或包尾程的费用。
- **订单暂估**用真实订单价格和当时的成本快照，未结算费用标预估。人民币成本保留原币、汇率来源和日期。优先用实际换汇记录，缺失时用财务维护的当日汇率并标记。
- **结算贡献利润**用订单关联的结算净额合计减平台账外成本。平台已扣的物流、手续费、达人佣金、税或退款不再扣。广告若已从结算扣款也要去重。跨月退款沿原单追溯，同时保留当期入账视图。
- **经营净利**再扣人工、软件、固定仓租等期间费用。未分配的店铺级调整单独列出，保证各订单加未分配项可对齐账单。提现、结算、GMV 各自展示。

例：一单平台净结算 19.20 美元，已含平台扣费和尾程。采购 36 元、包装及国内段 7.20 元，假设 7.20 元兑 1 美元，合计 6 美元。另付头程及清关 3.40、广告 2.00、仓内操作 0.80 美元。贡献利润为 19.20 − 6 − 3.40 − 2 − 0.80 = **7 美元**。次月该单新增净扣款 4 美元且无其他变化，累计贡献变为 3 美元。示例不代表实际运价或汇率。

账本按店铺、订单、订单行、包裹、结算流水和币种关联。拆包按实际重量或约定规则分摊，合并发货保留原始账单。用定点金额，尾差归一行。每次导入先去重，缺成本时显示利润待核。看板至少列出未结算金额、缺成本订单、异常运费和退款回冲。

## 6　模型、权限与系统结构

建议首版用一个后端、PostgreSQL 和独立任务进程，分模块管理授权、商品、订单、履约、财务、选品和审计。定时任务、Webhook 和回查共用任务表，失败可重放。对象存储保存获授权的素材和受控文件。商品、库存、账单和导出均带组织及店铺范围。共享库存需要统一库存池、在途量和预留量，避免多店超卖。

- **模型接入**先选一个在实际部署地和主体可用的服务。可验证[阿里云百炼 OpenAI 兼容接口](https://help.aliyun.com/zh/model-studio/openai-compatible-agents-api-authentication)及[地域与端点](https://help.aliyun.com/zh/model-studio/base-url)。用自有样本验英文事实准确度、结构化输出、单品成本和延迟。多供应商时再评估 [LiteLLM 预算机制](https://github.com/BerriAI/litellm-docs/blob/main/docs/proxy/key_budgets.md)和[许可范围](https://github.com/BerriAI/litellm/blob/main/LICENSE)。
- **密钥**分开存储店铺应用密钥、卖家令牌、模型 Key、数据 API Key 和物流凭据。仅服务端读取，密钥管理服务加密，后台只展示尾号、供应商、可用模型、预算、有效状态和轮换记录。限制目标域名，按店、模型和任务记费用，超额暂停。参考 [API 密钥管理实践](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)。
- **数据边界**按适用的[Partner Center 条款](https://partner.tiktokshop.com/docv2/page/6506bbf2de672602b7bc0697)和各数据商合同逐项确认使用权。默认不向外部模型发送买家资料、订单原文、平台面单、密钥或未获许可的第三方数据。模型只输出建议，发布、改价、退款、采购和发货通过后端权限与规则校验。
- **角色**所有者管理授权、成员、预算及停机。选品员只能建候选。运营按授权店铺审批发布和限幅改价。仓配只看履约必要字段。财务看成本、账单与对账。只读成员只看分配店铺。导出、批量写入、退款、密钥变更单独授权并记审计。跨店限制在服务端、后台任务和文件下载层同时执行。

## 7　GitHub 可复用项目

| 项目 | 仓库声明 | 采用判断 |
|---|---|---|
| [VentaVerse/ventasync](https://github.com/VentaVerse/ventasync) | AGPL-3.0，PHP、MySQL，主商品库、多店、订单、履约、回款、用户组与定时任务 | 最接近目标。README 将采购、仓储、报表和 AI 助手列入 Pro。先在隔离环境评估美区接口版本、授权和对账，商用改造前核对许可证义务 |
| [tiktok/ttspc-server-sample](https://github.com/tiktok/ttspc-server-sample) | 官方 MIT 示例，Express 与 TypeScript 中间层 | 首选授权原型参考。按当前 API 重新核查签名、刷新与权限，勿直接当生产 ERP |
| [ipfans/tiktok](https://github.com/ipfans/tiktok) | MIT，Go 客户端 | Go 技术栈候选。逐项检查财务及分析新版本覆盖 |
| [laraditz/tiktok](https://github.com/laraditz/tiktok) | MIT，Laravel，多店、商品、订单和 Webhook | PHP 方案候选，先做多店令牌隔离和分页同步测试 |
| [启航跨境 ERP](https://github.com/zeasin/qihang-cb-erp) | Apache-2.0，中文跨境 ERP。README 把 TikTok Shop 列为计划支持 | 可参考商品、库存和订单模块，不能按已支持美区接入估工 |

以上为仓库说明和许可标记核查，未运行代码或完成依赖安全审计。建议自建核心账本和权限，参考官方示例接 API，以 VentaSync 作功能对照。若考虑直接二开，先证明其社区版能同步一店、拉取结算流水并处理退货。

## 8　首店验证与上线顺序

| 阶段 | 先做什么 | 通过条件 |
|---|---|---|
| 0　资格与线路 | 核对第一节证据，申请开发者、建立[开发测试店](https://partner.tiktokshop.com/docv2/page/64f199a2dc7f3e028d383538)，同步索取报价 | 有明确的仓库、类目、可用物流和回传方式。测试店不能替代真实揽收或结算 |
| 1　只读经营 | 一店授权、订单、退款、账单、成本表、广告导入 | 抽查 10 单或全部现有订单，逐笔解释差异。覆盖退款、缺成本和重复同步，撤权后停止任务 |
| 2　选品和草稿 | 一家数据源、两家供应报价、一个模型、30 款候选，选 3 款打样 | 每款能追溯来源、重量、毛利假设和具体拦截原因。无权限时仍能用授权表格演练 |
| 3　小批量发布 | 人工批准后测试原生定时与定时送审，回查审核和真实在售状态 | 同一任务重复执行不重复刊登，库存改变能阻断，失败可追踪 |
| 4　履约及利润闭环 | 只接实测通过的一条线路，从首笔真实订单追踪到结算 | 单号、首扫、签收、运费和退款均可追溯，账单差异能定位 |
| 5　多店扩展 | 第二店授权、跨店汇总、共享库存、预算及权限测试 | 店 A 成员不能读写店 B，单店撤权不影响其他店，跨店重复商品及库存有控制 |

**当前采购决策**　先验证店铺和直邮资格，按需试 FastMoss 与供应商样品。首版允许供应报价、广告和运费账单导入。待真实物流路径、数据授权和账单口径确认后，再签货代、采购长期 API 套餐或引入第二家数据平台。
