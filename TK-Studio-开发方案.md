# TK-Studio 开发方案 v1.2

适用场景为 TikTok Shop 美区跨境自运营、中国供货、首店试运行、逐步接入多家自营店。本文是开发设计和验收基线。接口及服务商背景见[前期调研](./TK-Studio-调研.md)。尚未获得真实授权、协议、报价或样本的功能，在联调前保持关闭。

## 1. 交付目标与范围

**首个可用版本要回答三个问题。** 今天卖了多少、哪笔订单亏了、下一款商品在当前物流和采购条件下值不值得上。先验证账本，再开放会改变店铺状态的操作。

| 交付点 | 店主能做什么 | 对外操作 |
|---|---|---|
| 第 4 周，经营版 | 导入或同步订单与结算，查看销售、退款、缺成本和订单贡献利润 | 只读 |
| 第 7 周，选品版 | 每天筛选美区候选，比较供应商和运费，生成有依据的英文草稿 | 只读和模型调用 |
| 第 9 周，发布版 | 审批后按美区时间发布，查看驳回、延期和真实在售状态 | 首店少量白名单商品 |
| 第 12 周，试运营版 | 一条物流路径，按包裹追踪费用，多店看板和权限隔离 | 真实联调通过的动作按店开放 |

排期按两名全职工程师和一名兼职运营验收人员估算，外部审核、跨境运输及结算周期单列。缺 Key 时按同一接口契约使用模拟数据或授权文件。模拟通过只能交付演示，正式接入以第 11 节验收为准。

**暂缓范围**包括对外 SaaS 计费、无人审核自动付款或退款、全量自动改价、多平台同步、复杂海外仓 WMS、自训练模型和直播运营。首版保留采购单和退款记录，实际付款、退款由运营在原平台完成。

## 2. 技术选型

| 层次 | 首选 | 选择理由与边界 |
|---|---|---|
| 语言与仓库 | TypeScript 严格模式、Node.js LTS、pnpm workspace | 前后端共享契约、金额和状态定义。立项时固定兼容版本、锁文件和镜像摘要 |
| 管理后台 | React、Vite、shadcn/ui（Radix UI）、Tailwind CSS、TanStack Query | 按需引入组件源码，统一中文排版和交互，商品文案英文 |
| 商品与财务表格 | TanStack Table + shadcn/ui 表格组件 | 逻辑与样式分离，服务端筛选、排序、分页，支持列显隐和批量选择 |
| 微动效 | Motion、Magic UI、Aceternity UI | Motion 统一过渡，后两者按需引入单个效果 |
| 数据可视化 | shadcn Charts（Recharts）、Tremor、visx | 常规图表、经营指标、定制分析图分别选用，共享明暗主题 |
| Agent 对话 | assistant-ui、Shiki | 流式回答、可折叠执行摘要、工具卡片、代码高亮 |
| 工作流画布 | React Flow（@xyflow/react） | React + Tailwind 自定义节点与执行状态，Worker 负责运行 |
| 差异与日志 | CodeMirror 6、@codemirror/merge、xterm.js | 版本审查和只读任务回显，按路由加载 |
| API | NestJS、Fastify、REST、OpenAPI、Zod | 模块化单体。生成前端类型，外部响应和模型输出在边界验证 |
| 数据层 | PostgreSQL、Drizzle ORM、SQL 迁移、decimal.js | 事务覆盖库存和财务，SQL 处理复合约束、行安全、汇总及锁。金额禁用 JS 浮点计算 |
| 调度 | 独立 Worker + PostgreSQL 任务表、事务发件箱 | 早期无需单独引入消息中间件。任务延迟持续超标且优化索引和并发后仍无改善，再评估独立队列 |
| 文件与凭据 | 私有 S3 兼容存储、云密钥管理服务、Secrets Manager | 图片、导入文件、面单分区；数据库仅保存密钥引用或密文。生产与测试隔离 |
| 身份 | 托管 OIDC 登录、服务端会话、应用内 RBAC | 复用认证服务的多因素认证，组织、店铺和业务动作由本系统授权 |
| AI | 百炼通义千问兼容接口优先，封装 ModelProvider | 首版支持一个可用模型，按任务配置模型、预算、超时和备用模板。先确认部署地、数据使用条件及可用模型 |
| 工程与运维 | Docker Compose、GitHub Actions、Vitest、Playwright、OpenTelemetry、结构化日志 | 本地一键启动，CI 跑迁移、契约与端到端测试，生产按请求和任务追踪问题 |

首版用同一个仓库、一个数据库、两个独立后端进程。HTTP 请求和耗时任务可分别扩容。先避免拆成多个服务导致订单、库存和财务需要分布式事务。

### 2.1 前端组合与使用边界

[静态样稿](./TK-Studio-看板样稿.html) · [桌面截图](./TK-Studio-看板样稿.png)。现有 HTML 样稿只展示浅色经营看板，未集成下列 React 组件。正式开发先实现两套主题的指标栏、趋势图、商品行，再复用到业务页面。

| 场景 | 技术选择 | 实施约定 |
|---|---|---|
| 表单、菜单、抽屉和弹窗 | [shadcn/ui](https://ui.shadcn.com/blocks) + Tailwind CSS | [Radix UI 和 Base UI](https://ui.shadcn.com/docs/changelog/2026-01-base-ui) 选一套作为基础。首选 Radix UI，与 Tremor 的基础组件保持一致。Base UI 作为替代路径。同一页面避免重复引入同类弹层和焦点管理 |
| 商品与财务表格 | [TanStack Table 集成](https://ui.shadcn.com/docs/components/data-table) | 商品图、双行 SKU、金额与风险标记复用同一行模板。表格滚动与批量刷新期间禁用逐行入场动画 |
| 布局、提示与点缀 | [Motion](https://motion.dev/docs/react-accessibility)、[Magic UI Shine Border](https://magicui.design/docs/components/shine-border)、[Aceternity Moving Border](https://ui.aceternity.com/components/moving-border) | 列表与抽屉用 Motion。AI 运行入口可选一个流光边框，结束后停止。微磨砂限浮层，呼吸效果限运行指示。仅复制用到的组件并记录来源与许可 |
| 经营趋势、指标、复杂图形 | [shadcn Charts](https://ui.shadcn.com/docs/components/chart)、[Tremor](https://www.tremor.so/)、[visx](https://github.com/airbnb/visx) | 成交趋势和常规柱图统一 Recharts；Tremor 选用指标条、占比和迷你趋势组件；利润瀑布或专用交互无法用现有图表满足时再引入对应 visx 子包 |
| Agent 对话 | [assistant-ui LocalRuntime](https://www.assistant-ui.com/docs/runtimes/custom/local)、[工具卡片](https://www.assistant-ui.com/docs/ui/tool-fallback)、[Shiki](https://shiki.style/guide/) | 自定义适配器连接 NestJS 事件流。代码块完成后再高亮，只加载 JSON、SQL、TypeScript 等所需语法；普通商品文案用纯文本 |
| 编排、审查和回显 | [React Flow 自定义节点](https://reactflow.dev/learn/customization/custom-nodes)、[CodeMirror MergeView](https://github.com/codemirror/merge)、[xterm.js](https://xtermjs.org/docs/api/terminal/interfaces/iterminaloptions/) | 画布、差异编辑器、终端分别按需加载。普通运营只看结构化变更和任务时间线，技术详情可展开 |

### 2.2 页面规范与验收

- **视觉基调**。白色内容区，浅灰侧栏 #F7F8FB，深色文字 #172034，靛蓝 #354FEC 只强调主操作与当前数据。绿色和橙色表达业务含义，配合文字和方向符号，退款率下降标为改善。
- **版式**。桌面侧栏约 206px，内容间距 16–24px，主标题 24–26px，正文 14px，指标 28–32px。中文采用系统字体栈，数字等宽排列。容器用细边框，减少阴影和多层嵌套。
- **经营概览**。首屏显示筛选、数据时间、四项关键指标和成交走势。本期实线、上期虚线。成交来源使用共同比例尺的横条。悬停或键盘聚焦显示对应日期和原值，缺失值断线处理。
- **选品与财务**。商品行保留缩略图、双行名称、利润、库存和风险，右侧抽屉查看供应商及费用依据。财务金额按币种右对齐，负值带负号，预估与结算有明确文字标签。切回列表保留筛选与滚动位置。
- **验收**。以 1440、1280、768、390px 宽度测试。窄屏改抽屉导航，筛选折叠，表格允许局部横滚；全页无横向溢出。检查长中文商品名、大额负数、无权限、空数据、加载和失败状态，确认键盘焦点可见。Playwright 固定演示数据，截图对比关键页面。

### 2.3 明暗主题与动效验收

- 统一使用[语义化主题变量](https://ui.shadcn.com/docs/theming)。支持浅色、深色、跟随系统。深色起始色为背景 #10131A、面板 #181D27、正文 #EDF1FA、主色 #99A9FF。图例、坐标轴、悬浮提示、节点、代码区及终端读取同一套主题映射。图表配色在切换主题时同步刷新，保留缩放和选中项。
- 点击反馈 120–160ms，侧栏和抽屉 180–240ms。响应 prefers-reduced-motion，减少动态效果时关闭位移、循环动画和流光，以文字与静态图标反馈状态。金额、库存和报警不使用滚动数字。
- 两套主题分别截图验收。检查键盘操作、焦点返回、低对比度文字、图表缺失值、工具报错和 Diff 增删标记。以构建产物核验首屏不加载画布、编辑器、终端和代码高亮器。

## 3. 系统架构

```mermaid
flowchart TB
  U[运营 / 仓配 / 财务] --> UI[Web 管理后台]
  UI --> API[API 网关与业务模块]
  ID[OIDC 身份服务] --> API
  TK[TikTok Shop] -->|授权回调和事件| IN[验签与事件收件箱]
  IN --> DB[(PostgreSQL)]
  API --> DB
  API --> FS[私有文件存储]
  W[Worker 调度与任务执行] <--> DB
  W --> FS
  W --> C[服务商适配器]
  C --> TK
  C --> FM[FastMoss]
  C --> SUP[1688 / CJ]
  C --> LOG[物流商 / 17TRACK]
  C --> AI[模型服务]
  C --> AD[广告报表]
  K[密钥服务] --> C
  API --> OBS[审计 / 指标 / 告警]
  W --> OBS
```

### 3.1 代码与职责

```text
apps/web/             页面、表格、审批、任务中心
apps/api/             登录、权限、业务命令、查询、回调入口
apps/worker/          定时触发、同步、核对、重试、汇总
packages/domain/      领域规则、状态机、成本公式、选品评分
packages/contracts/   DTO、事件版本、统一错误码、OpenAPI 类型
packages/db/          表、迁移、行级策略、事务、演示数据
packages/connectors/  tiktok、fastmoss、1688、cj、carrier、model、ads
tests/fixtures/       合成数据、脱敏契约样本、对账预期
infra/                容器、部署、备份与回滚脚本
docs/                 接口矩阵、数据字典、运营与故障手册
```

领域层只接收标准化数据。每个适配器提供能力清单、连接测试、限流配置、字段转换与错误分类。外部 ID 保留为字符串。上游字段变化只改映射与契约测试。

### 3.2 三条关键链路

1. **读数据。** 首次按时间窗分页回补。Webhook 使用原始请求体验签，持久化成功再响应。Worker 去重后回查订单或商品当前状态。增量任务按更新时间重叠拉取，事务提交后推进游标。每天用账单和订单补漏。
2. **写店铺。** 审批指定版本，事务内保存命令及 outbox。投递器按事件 ID 创建唯一任务。执行前重新校验授权、版本、库存、利润和暂停开关。外部请求在数据库事务外执行。成功后记录外部 ID，再通过回调或查询确认最终结果。
3. **算利润。** 导入原始行，按币种、订单行和包裹匹配，生成不可覆盖的流水与分摊。按受影响的订单和日期重算汇总，页面从利润数字下钻至费用、原始来源及分摊规则。

### 3.3 调度和失败恢复

初始建议值均可按店调整，实际请求速率服从供应商额度。每分钟扫描到期任务，订单和退款每 15 分钟补拉并向前重叠 30 分钟，每天补查近 7 天异常及更早未完结单，财务每日按新增结算流水补拉。美区店铺时区由后台核实，禁止固定 UTC 偏移。夏令时缺失时间要求重选，重复时间需指定偏移。

- 用短事务和 [SKIP LOCKED](https://www.postgresql.org/docs/current/sql-select.html) 领取任务，登记 lease_until 和执行代次。长任务续租，过期后旧代次不能覆盖新结果。
- 读取遇限流按 Retry-After 或退避加抖动，暂时失败最多重试 5 次。授权失效仅串行刷新一次，失败暂停相应授权。业务驳回交运营处理。
- 创建商品、下运单等写请求一旦超时或执行进程失联，进入 UNKNOWN，先根据业务标识查远端。无法确认时人工处理，禁止盲重发。撤权时阻止新写入，已发送的请求继续登记待核结果。
- 站内消息首发。授权过期、利润跌破底线、首扫临期、连续失败和预算耗尽进入待办。任务页可查看原因、暂停、核对、授权重试和审计记录。

## 4. 第三方接入与申请清单

| 优先级与服务 | 申请及验证内容 | 未开通时的交付 |
|---|---|---|
| P0 [TikTok Shop Global](https://partner.tiktokshop.com/docv2/page/6789f73f18828103147a8ca1) | 自营 Seller Developer、Custom App、App Key/Secret、HTTPS 回调、开发店、授权店铺、订单、售后、财务、分析、商品读写、仓库及履约权限。核对当前应用类别和买家字段遮蔽 | 脱敏订单、账单、退货报表导入及模拟回调 |
| P0 [FastMoss](https://developers.fastmoss.com/api/docs/product/v1/search) | 开发者 API 凭据、US 区商品搜索与榜单、关联达人及视频，确认价格、分页、留存和模型使用许可 | 授权榜单 CSV 或合成快照，停用线上计费 |
| P0 [1688](https://open.1688.com/) | 接入应用、场景审核、授权账号。逐项核验搜索、详情、变体、阶梯价、库存、图片权利、采购订单范围。普通账号能否获批尚待验证 | 供应商报价表、采购链接和人工核价；[CJ](https://developers.cjdropshipping.com/en/api/start/Products-Synchronization-Processing.html) 为备选 |
| P0 [百炼](https://help.aliyun.com/zh/model-studio/base-url) | 地域、端点、模型名、Key、限额与数据处理约定。先用无敏感字段的测试商品验证 | 固定模板、人工编辑，选品计算继续运行 |
| P1 [云途](https://www.yunexpress.com/) / [4PX](https://open.4px.com/apiInfo/introduce) | 先确认店铺路径。自发货获准再验云途，备货美仓优先验 4PX。取得客户号、价卡、测试环境、运单查询及取消能力、对账样本 | 导入价卡、手工登记费用与轨迹。平台物流订单优先走官方履约 |
| P1 [17TRACK](https://plus.17track.net/docs/guides/quickstart) | 轨迹订阅、回调验签、承运商映射和额度 | 使用平台或承运商轨迹 |
| P1 [广告 API](https://business-api.tiktok.com/portal/docs/run-a-gmv-max-campaign-report/v2.0) | 单独授权广告账户，确认消耗、币种、时区、店铺和商品维度 | 导入每日广告费用和可追溯的分摊表 |

建议前两周并行办理前三项，模型服务可在第 5 周前完成。物流先索取匿名轨迹与报价，确认线路后再签接入。Kalodata 和 EchoTik 仅作为数据质量不达标时的第二来源。

**凭据交接**只在部署后的密钥服务或受控后台录入。申请进度表只记录服务商、负责人、环境、权限、有效期、状态和验证时间。禁止将真实密钥写入 Markdown、Git、聊天或测试快照。

## 5. 数据库设计

### 5.1 数据边界与约束

- 主键 id 用 UUID，平台 ID 和 SKU 编码用 text。时间点用 timestamptz，业务日期用 date，额外记录店铺 IANA 时区。表默认带 created_at，可修改表带 updated_at 和 version。
- 以下 O 表示组织级表带 org_id，S 表示店铺级表带 org_id、shop_id。表内唯一键默认包含所属范围。所有 S 表通过复合外键引用对应组织的店铺，订单行等子表用同范围复合外键防止串店。组织共享货品与店铺刊登分离。
- 金额 numeric(20,6)，汇率 numeric(24,12)，币种 char(3)，重量用克、尺寸用毫米、库存用整数。原始币种及换算快照同时保存。JSONB 用于可变属性和已脱敏扩展字段。删除店铺不级联删除财务流水，按适用留存政策归档和清理。
- API 与 Worker 在事务内设置可信组织和店铺上下文。业务数据库角色无表所有权、无 BYPASSRLS，启用并强制执行[行级安全策略](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)。跨店报表只汇总已授权店铺。队列领取账号只读任务路由元数据，业务执行重新建立上下文。

### 5.2 主要关系

```mermaid
erDiagram
    ORGANIZATION ||--o{ MEMBERSHIP : has
    ORGANIZATION ||--o{ SHOP : owns
    SHOP ||--o{ LISTING : publishes
    PRODUCT ||--|{ SKU : contains
    SKU ||--o{ SUPPLIER_OFFER : sourced
    LISTING ||--o{ LISTING_SKU : maps
    SKU ||--o{ LISTING_SKU : maps
    SHOP ||--o{ SALES_ORDER : receives
    SALES_ORDER ||--|{ ORDER_LINE : includes
    ORDER_LINE ||--o{ PACKAGE_LINE : allocated
    PACKAGE ||--|{ PACKAGE_LINE : contains
    ORDER_LINE ||--o{ ALLOCATION : receives
    LEDGER_ENTRY ||--o{ ALLOCATION : distributes
    STATEMENT ||--o{ LEDGER_ENTRY : includes
    LISTING ||--o{ LISTING_VERSION : revisions
    LISTING_VERSION ||--o{ PUBLISH_JOB : schedules
```

### 5.3 逻辑表与关键字段

以下为首版迁移清单。括号内为关键业务字段，外部数据中没有稳定行 ID 时须定义供应商专属去重规则，保留原始批次以便复核。

| 范围 | 表和字段 | 约束与用途 |
|---|---|---|
| 全局 / O | organizations(name, base_currency)、users(issuer, subject)、memberships(user_id, status) | 身份按 issuer + subject 唯一，组织内成员唯一 |
| O / S | roles(name)、role_permissions(role_id, action)、member_shop_roles(member_id, role_id) | 成员、角色、店铺联合唯一。组织管理权限另存 member_org_roles |
| O / S | seller_grants(seller_ref, secret_ref, scopes, expires_at, status)、shops(platform, external_id, market, timezone, grant_id, cipher_ref) | 一次授权可对应多个店，店铺在组织内按平台和外部 ID 唯一 |
| O / S | integrations(provider, environment, secret_ref, state)、shop_capabilities(feature, state, evidence_at, expires_at) | 环境和凭据隔离，权限状态为未知、已验证、已拒绝、已过期 |
| O | products(title, brand, category)、skus(product_id, code, specs, weight_g, dimensions_mm)、assets(object_key, rights, expires_at) | 货号唯一，未确认图片使用权时禁止发布 |
| O | suppliers(source, external_id)、supplier_offers(supplier_id, variant_id, sku_id, moq, price, currency, lead_days, stock, captured_at) | 按变体、阶梯数量及时间留历史；未确认匹配前 sku_id 可空 |
| O | market_snapshots(provider, market, external_id, as_of, window, units, gmv, currency)、selection_runs(rule_version, inputs_ref, run_at) | 来源、市场、商品、时间窗和采样时点唯一 |
| S | candidates(run_id, market_ref, offer_id, score, components, blockers, status)、profit_quotes(candidate_id, route_id, cost_snapshot, price, margin) | 保存评分参数、成本和压力测试结果，支持复盘 |
| S | listings(product_id, external_id, status, audit_status)、listing_skus(listing_id, sku_id, external_sku_id, price) | 外部 ID 非空时店内唯一，保留独立平台审核状态 |
| S | listing_versions(listing_id, revision, payload, evidence, approved_by, approved_at)、publish_jobs(version_id, desired_at, mode, state, request_id) | 版本唯一，批准后不可编辑；同一版本仅允许一个有效发布任务 |
| O / S | warehouses(code, country)、shop_warehouses(warehouse_id, external_id, mode)、inventory(warehouse_id, sku_id, on_hand, reserved, safety, version)、stock_allocations(warehouse_id, sku_id, quota) | 仓库与 SKU 唯一库存记录，跨店配额之和受库存池限制 |
| S | sales_orders(external_id, status, paid_at, updated_remote_at, currency, paid_amount)、order_lines(order_id, external_line_id, sku_id, qty, snapshot) | 订单号店内唯一，订单内行号唯一。未知货号进入待匹配 |
| S | stock_reservations(order_line_id, warehouse_id, qty, state)、returns(external_id, order_id, status, amount)、return_lines(return_id, order_line_id, qty) | 同一订单行同仓只保留一个有效预留，退货与退款到账分开 |
| O / S | purchase_orders(supplier_id, status, currency)、purchase_lines(purchase_id, sku_id, qty, unit_cost)、purchase_links(purchase_line_id, order_line_id, qty) | 支持合并采购和部分到货，保留实际采购价 |
| O / S | shipping_rates(provider, zone, basis, rules, valid_from, valid_to)、packages(external_id, mode, carrier, tracking_no, deadline, status)、package_lines(package_id, order_line_id, qty)、tracking_events(package_id, event_ref, occurred_at, state) | 包裹与订单行多对多，事件去重；境内段与国际段在 shipment_legs 中分开 |
| S | statements(external_id, settled_at, currency, net)、ledger_entries(statement_id, source, source_key, kind, signed_amount, currency, booked_at, reversal_of) | 外部费用允许无账单。来源和来源键唯一，更正追加冲销行 |
| S / O | allocations(entry_id, order_line_id, amount, rule_version)、fx_rates(base, quote, rate_date, rate, source)、daily_metrics(business_date, basis, currency, metrics) | 分摊与未分摊合计等于原流水，汇总按日期、口径、币种唯一 |
| O / S | model_profiles(provider, model, secret_ref, budget)、model_calls(profile_id, task, prompt_version, tokens, cost, state)、automation_rules(trigger, conditions, action, enabled) | 调用明细不保存敏感提示词，预算按组织和店铺两级控制 |
| O / S | imports(file_digest, schema_version, state)、sync_cursors(resource, window_end, cursor)、inbox(provider, event_key, state)、outbox(event_key, topic, payload) | 相同文件和同一事件幂等处理；导入失败行保留原因 |
| O / S | jobs(kind, dedupe_key, run_at, lease_until, generation, attempts, state)、audit_logs(actor, action, target, result, trace_id)、alerts(severity, reason, resolved_at) | 组织任务和店铺任务按范围分别建唯一索引，审计只追加 |

### 5.4 辅助表和查询

| 范围 | 辅助表 | 设计要点 |
|---|---|---|
| O | member_org_roles(member_id, role_id)、sessions(user_id, expires_at, revoked_at) | 会话可撤销，组织角色不自动授予敏感字段权限 |
| S | shipment_legs(package_id, sequence, carrier, tracking_no, cost_ref)、ad_spend(account_id, campaign_id, report_date, currency, spend) | 同包裹分段唯一，广告按来源和报表维度去重后记账 |
| S / O | order_profit(order_id, basis, currency, as_of, contribution, completeness)、inventory_events(warehouse_id, sku_id, reason, delta, source_key) | 利润汇总可重建，库存变动按来源幂等 |
| O / S | import_rows(import_id, row_no, source_key, error_code)、command_keys(action, idem_key, payload_hash, job_id)、budget_usage(provider, period, reserved, spent) | 文件行号唯一，同键校验请求摘要，付费调用前原子占用额度 |

### 5.4.1 Agent 与工作流扩展表

以下均为店铺级 S 表，沿用组织与店铺复合外键。切换店铺时关闭原事件流，禁止跨店合并会话。只保存允许展示的摘要与必要业务引用。

| 表和关键字段 | 约束 |
|---|---|
| agent_threads(owner_id, title, archived_at)、agent_messages(thread_id, seq, role, parts, created_at) | 默认仅本人可见，会话内 seq 唯一；工具详情按查看者权限裁剪 |
| workflows(name, state)、workflow_versions(workflow_id, revision, graph_json, published_by) | 流程与版本联合唯一，已发布版本只读。布局坐标与执行参数分开保存 |
| agent_runs(thread_id, workflow_version_id, actor_id, status, budget_limit, trace_id)、run_events(run_id, seq, kind, safe_payload, expires_at) | 对话或定时触发至少关联一项来源。运行内序号唯一，支持断线续传；日志限期清理 |
| tool_calls(run_id, call_id, node_id, tool_name, args_digest, state, command_key, result_ref)、tool_approvals(call_id, actor_id, version_ref, decision, expires_at) | 调用 ID 店内唯一。审批绑定参数摘要与版本，过期、变更或撤权后失效；写操作共用原 command_keys |

### 5.5 物理约束示例

以下 SQL 为迁移设计片段，依赖前置表和复合唯一键。正式迁移同时添加外键、行安全、权限和回滚测试。

```sql
CREATE UNIQUE INDEX uq_order_remote
  ON sales_orders (org_id, shop_id, external_id);
CREATE INDEX ix_order_paid
  ON sales_orders (org_id, shop_id, paid_at DESC, id);
CREATE UNIQUE INDEX uq_entry_origin
  ON ledger_entries (org_id, shop_id, source, source_key);
CREATE UNIQUE INDEX uq_live_publish
  ON publish_jobs (org_id, shop_id, version_id)
  WHERE state IN ('QUEUED','SENDING','UNKNOWN','REVIEWING','SCHEDULED');
CREATE INDEX ix_job_ready ON jobs (run_at, id)
  WHERE state IN ('READY','RETRY');
CREATE INDEX ix_job_expired ON jobs (lease_until)
  WHERE state = 'RUNNING';
ALTER TABLE inventory ADD CONSTRAINT ck_inventory_nonnegative
  CHECK (on_hand >= 0 AND reserved >= 0 AND safety >= 0);
```

库存预留按仓和 SKU 原子条件更新，要求入参数量大于零、可用量充足且版本匹配。预留、订单落库及 outbox 在同一事务内完成。重复订单事件不得再次扣减。实盘短缺时允许账面预留超过现货，可售量归零并告警。

## 6. 功能模块与业务规则

### 6.1 工作台和经营分析

顶部提供组织、店铺、多店、日期和币种筛选，显示数据截至时间、来源、授权状态和待核金额。按店铺当地日统计，可切换到组织统一时区。多币种未折算时分栏展示。

| 页面 | 主指标与操作 | 异常处理 |
|---|---|---|
| 经营总览 | 平台 GMV、支付订单数、售出件数、退款、广告费、暂估贡献、已结算贡献，支持同周期比较 | 平台分析未授权时标明“按订单汇总”，不推算曝光或点击 |
| 商品分析 | SKU 销量、退货、单位贡献、库存天数、近 7/14/30 天表现 | 新品样本不足单列，分母为零显示不可计算 |
| 财务核对 | 平台账单净额、分配差异、缺成本订单、异常运费 | 点击任意贡献数字查看原始费用、币种、来源和分摊 |
| 今日待办 | 审核驳回、缺货、临期未揽收、授权过期、任务失败 | 记录负责人、处理结果和关闭时间 |

### 6.2 选品中心和供应链

每日按美国市场、类目、价格带和关键词生成采集任务。先取榜单和搜索，对入围款再取关联达人和视频，避免全量付费查询。跨来源同款保留各自证据，第三方销量一律按市场估算展示。

**先过滤再评分。** 类目和直邮资格未知、素材未授权、带电等物流限制、证据不足、库存过期、利润不达标的款可研究，但不能自动进入发布队列。供应商页比较规格、起订量、阶梯价、交期、实重、体积重、退换及报价日期。至少两家报价作为初期运营目标。

| 评分项 | 权重 | 计算依据 |
|---|---:|---|
| 预计贡献利润率 | 35% | 采用当前所选报价、路线和保守售价 |
| 需求增长 | 25% | 近 7 天与前 7 天销量差除以前期销量，前期为零单列新品 |
| 履约可靠性 | 20% | 真实备货及时率、揽收及时率和可用库存覆盖 |
| 竞争分散度 | 10% | 1 减头部达人贡献占比，集中度高时提示依赖风险 |
| 售后风险 | 10% | 同类目历史退货率反向排序，区分商品实绩和类目参考值 |

售价底线按当前价卡逐档试算，求满足目标贡献率的最低美分售价，再复核该价位对应的佣金与运费档位。无可行价格时阻断发布。

同类目、同时间窗内各项转成 0–100 百分位后加权。缺关键成本、前期数据或样本不足时显示覆盖率和待补字段，暂不进入自动排名。首版试验参数为评分 ≥ 75、预测贡献率 ≥ 20%、压力场景贡献 > 0，达标仅生成待审任务。分别模拟运费涨 20%、售价降 10% 及两者同时发生。每两周以成熟批次实际贡献和退货表现复核参数。

### 6.3 商品、AI 与定时铺货

- 主商品库管理商品、变体、图片权属和证据。每店分别读取类目和必填属性。AI 输出英文标题、卖点、描述、属性建议、证据引用和待确认项。禁止补造材质、规格、品牌、认证和功效。
- 结构验证通过后对照原始规格，拒绝无证据的关键属性。按来源款号、图片相似性、变体组合检查[重复刊登](https://seller-us.tiktok.com/university/essay?knowledge_id=4404650481682190)。展示前后差异。改价格、图片、物流、文案或 SKU 后生成新版本并重审。
- 根据[官方商品指南](https://partner.tiktokshop.com/docv2/page/solution-guidance-product-api)，通过实际测试确认 scheduled_sale。支持时提前提交并等待平台审核和定时开售；不支持时仅按时送审。界面分别展示目标开售时间、实际提交时间和真实在售时间。
- 首店默认每天最多 3 款，批量发布需预览。临发前复核资格、类目、成本、配额及库存。超过容许延迟、审核未完成、利润跌破阈值或撤权时暂停并告警。已在平台排期的商品单独核查远端状态，本地停机无法保证远端取消。

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> APPROVED : 人工批准
    APPROVED --> QUEUED : 排期
    QUEUED --> BLOCKED : 复核失败
    BLOCKED --> DRAFT : 修改重审
    QUEUED --> SENDING : 复核通过
    SENDING --> UNKNOWN : 请求结果不明
    UNKNOWN --> REVIEWING : 远端确认已创建
    UNKNOWN --> BLOCKED : 人工核实未创建
    SENDING --> REVIEWING : 已受理
    SENDING --> BLOCKED : 明确拒绝
    REVIEWING --> REJECTED : 审核驳回
    REJECTED --> DRAFT : 新版本
    REVIEWING --> SCHEDULED : 等待开售
    REVIEWING --> LIVE : 查询确认在售
    SCHEDULED --> LIVE : 查询确认在售
```

### 6.4 订单、库存、采购与售后

采用[订单 API](https://partner.tiktokshop.com/docv2/page/order-api-overview)和[售后查询](https://partner.tiktokshop.com/docv2/page/search-returns-202610)。保留平台原始状态和内部处理状态。仅满足履约条件的订单转拣货，付款未确认、冻结或取消订单不得发运。

1. 订单行匹配内部 SKU，未知货号进人工队列。库存池可分配量取 max(现货 − 预留 − 安全库存, 0)。首版按店分配限额，共享池禁止向每家店同时推送全部存量。
2. 缺货生成采购建议，经运营确认供应商、数量和报价后登记采购单。收到货后按批次和实际费用入库。1688 未授权自动采购时可导出采购清单。
3. 取消未出库订单释放预留，已发货则创建异常处理。部分退货按订单行数量登记，验货合格后才入可售库存。退款到账单独入账。
4. 把本系统和其他 ERP 的库存写入责任配置到店铺级。首次接入仅对比差异，确认唯一写入方后才开启自动推送。

### 6.5 物流中心

**首条线路按真实订单选。** 根据[配送选项与承运商](https://partner.tiktokshop.com/docv2/page/650aa48d4a0bb702c06d85cd?external_id=650aa48d4a0bb702c06d85cd)和[包裹发货规则](https://partner.tiktokshop.com/docv2/page/650aa4f1defece02be6e7cb1?external_id=650aa4f1defece02be6e7cb1)执行。

| 条件 | 执行动作 | 禁止操作 |
|---|---|---|
| 平台承运 | 获取平台面单、安排揽收或交仓、核对首扫 | 不用国内送仓单号覆盖平台单号 |
| 自发货获准 | 校验配送选项、可用承运商、地址权限和时效，询价并人工确认首单，回传认可单号 | 下单结果不明时禁止重复购买运单 |
| 仅美国本地备货 | 头程按批次登记，到仓后分配可售量，末端按订单要求处理 | 未入仓库存不得按美国现货出售 |
| 资格不明或地址遮蔽影响交货 | 暂停自动化，提示核实权限和仓库 | 禁止猜测收件信息或替换履约路径 |

运费试算按价卡生效日、分区、重量、尺寸和货型匹配，使用服务商约定的体积除数和进位方式。运费明细区分国内段、头程、尾程、附加费和已含费用。计划与实际差异超阈值生成复核任务。17TRACK 仅用于补充监控，平台订单状态单独保留。

### 6.6 财务与利润

| 口径 | 公式与用途 |
|---|---|
| 预测贡献 | 预计卖家收入 − 采购 − 包装 − 全链路运费及税费 − 平台及达人费 − 广告 − 预计售后损失 |
| 暂估贡献 | 用订单实际价格和下单时成本快照替换预测值，缺少实际账单的费用仍标估算 |
| 结算贡献 | [订单结算流水](https://partner.tiktokshop.com/docv2/page/get-transactions-by-order)净额合计 − 平台账外实际净成本。已在平台扣除的费用禁止重复扣除 |
| 期间经营净利 | 期间贡献加未分配的带符号调整，减人工、软件、固定仓租等未入账的期间成本 |

按原始币种保存有符号流水，收入为正、支出为负。汇率优先采用实际换汇记录，再用财务导入的日汇率，缺失则暂停跨币种合计。贡献率分母统一使用同口径可确认的卖家销售收入，分母缺失或非正时留空。退款按订单归属和实际记账日期提供两个视图。

**验收算例**　平台结算净额 19.20 美元，已含尾程和平台费用。采购及国内段 43.20 元，按 7.20 人民币兑 1 美元折算为 6 美元。账外头程 3.40、广告 2.00、仓内操作 0.80 美元，则结算贡献为 7.00 美元。次月新增净退款 4.00 美元，累计贡献为 3.00 美元。重复导入后保持 3.00 美元。

账单对账先按币种核对[平台账单](https://partner.tiktokshop.com/docv2/page/650a676f0fcef602bf2b91f0)与流水，再处理包裹按重量分摊、广告按可归属销售额分摊和尾差。无可靠分摊依据时进未分配项并标记。缺成本不可按零计入完整利润。结算贡献、广告归因成交额、GMV 和银行回款分栏显示。

### 6.7 账号、模型与自动化管理

| 角色 | 默认可执行动作 | 默认限制 |
|---|---|---|
| 所有者 | 管理组织、店铺授权、预算、成员、轮换及紧急停机 | 高风险变更重新认证，不能回显原 Key |
| 选品员 | 市场分析、报价、创建草稿 | 无发布、买家资料或账单权限 |
| 运营 | 指定店铺审批、排期、限价内修改、处理异常 | 超限改价或批量写入需额外授权 |
| 仓配 | 拣货、必要面单、轨迹与交接 | 不看利润和模型凭据 |
| 财务 | 成本、汇率、对账、经授权的财务导出 | 不改商品与库存 |
| 只读 | 被分配店铺的概要看板 | 无导出和写权限 |

首店单人运营可由所有者审批自己的草稿并二次确认，团队模式允许启用制单与审批分离。权限按组织、店铺、动作、字段四层检查，下载文件和任务执行时再次校验。

模型页按供应商维护密钥别名、端点白名单、模型、可用范围、限额、超时、轮换时间和测试结果。调用前预留估计预算，完成后按实际用量结算，超额转模板。模型只接收获许可的必要字段。供应商和竞品文本视为外部输入，模型无权直接执行采购、发布或发货。密钥管理参考 [OWASP 指南](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)。

规则页提供触发器、条件、动作、店铺、最大执行次数、费用上限和试运行。首版提供每日选品、审核后发布、低库存提醒、利润预警和履约临期提醒。保存前展示最近数据的模拟命中清单；每次执行保留规则版本和拦截原因。

### 6.8 Agent 工作台与执行链路

**示例任务**　从近 7 天美区候选中选出 3 个可盈利商品并生成待审草稿。右侧对话区展示结论和依据，左侧保留候选、报价或订单上下文。店铺、币种、数据时间和额度始终可见。

1. assistant-ui 接收流式文本与结构化事件。折叠区展示已执行步骤、使用的数据、规则命中、耗时和失败原因。只呈现可核验的执行摘要，不采集或展示模型私有推理。
2. 服务端注册允许调用的工具，首批开放商品搜索、报价比较、利润试算和生成草稿。工具卡展示来源、数量、费用、状态和结果链接。前端只渲染已注册卡片，未知工具显示脱敏摘要。
3. 写入前展示变更差异、影响店铺、目标数量及预估费用。用户确认后按原业务权限与审批流程执行。批准生成草稿不自动批准发布。取消运行只阻止后续动作，已经发出的请求按原流程核对。
4. React Flow 节点依次表示定时触发、FastMoss 搜索、货源匹配、利润过滤、生成草稿、人工审核。首版展示只读执行图，再开放拖拽编排。保存和发布时服务端校验无环、端口类型、节点白名单、权限及费用上限。执行时固定流程版本，暂停审批后从已完成节点继续。
5. 商品标题和价格提供业务字段对照，规则 JSON、提示模板和配置版本用 CodeMirror 6 查看左右差异。Shiki 用于对话中的静态代码片段。xterm.js 仅回显服务端脱敏日志，禁用输入，过滤控制序列和外部链接，不提供系统命令执行通道。

## 7. 内部 API 与外部契约

内部前缀 /api/v1。以下 S 代表 /orgs/{orgId}/shops/{shopId}，O 代表 /orgs/{orgId}。URL 中的组织和店铺必须经服务端校验。列表用游标翻页，长任务返回 HTTP 202 和 jobId。

| 方法与路径 | 用途 | 必要校验 |
|---|---|---|
| POST O/grants/tiktok/start、GET /callbacks/tiktok | 发起和完成授权 | 登录态、一次性 state、回调地址、授权店铺归属 |
| POST /webhooks/tiktok | 事件收件 | 官方验签、去重、按已知授权路由 |
| POST S/sync-runs、GET S/jobs/{id} | 补拉与任务追踪 | 资源、时间窗和权限 |
| POST S/imports、POST S/imports/{id}/commit | 文件预览和提交 | 文件哈希、字段、币种、错误行确认 |
| GET S/dashboard、GET S/orders、GET S/orders/{id}/profit | 看板、订单与流水 | 时间口径、字段权限 |
| POST S/selection-runs、POST S/candidates/{id}/quote | 选品和测算 | 额度、来源授权、成本有效期 |
| POST S/listings/{id}/versions、POST S/versions/{id}/approve | 创建及批准版本 | 权属、证据、版本冲突 |
| POST S/publish-jobs、POST S/publish-jobs/{id}/cancel | 发布和取消 | 幂等键、版本、远端状态、时间偏移 |
| POST S/packages/{id}/ship、GET S/packages/{id}/events | 发货与轨迹 | 订单状态、物流模式、承运商 |
| POST O/integrations/{id}/rotate、PUT O/members/{id}/roles | 轮换和授权 | 重新认证、禁止越权和移除最后一名所有者 |
| POST S/automations/{id}/simulate、POST S/automations/pause | 模拟与停机 | 暂停优先级高于排期和自动重试 |

**Agent 扩展接口**沿用 S 前缀与现有权限。POST S/agent/runs 创建运行，GET S/agent/runs/{id}/events 通过 SSE 返回 text.delta、step.updated、tool.requested、approval.required、tool.finished、run.finished 或 run.failed。每条事件携带运行 ID 和递增序号，按 Last-Event-ID 恢复，事件过期后重新拉取运行快照。重连不创建新任务。

POST S/tool-calls/{id}/decision 接受批准或拒绝并检查动作、版本和时效。POST S/agent/runs/{id}/cancel 请求停止。POST S/workflows/{id}/versions 保存新版本，POST S/workflows/{id}/simulate 仅模拟命中和费用，禁止实际发布、发货或采购。

**排期请求示例**。写入命令带 Idempotency-Key，相同组织、店铺、动作及键重复提交返回原任务，同键不同内容返回 409。时间戳与时区不符时返回 422。

```json
{
  "listingVersionId": "f67d7221-d2da-4464-bc7f-190321c8c4e0",
  "mode": "SUBMIT_AT",
  "scheduledAt": "2027-03-18T10:00:00-07:00",
  "timeZone": "America/Los_Angeles",
  "expectedRevision": 3
}
```

SUBMIT_AT 表示定时提交，NATIVE_SALE 表示平台定时开售。未验证原生能力时返回 CAPABILITY_UNVERIFIED，不得静默切换模式。错误体包含 code、message、traceId、retryable 和脱敏详情。

### 无 Key 时的导入格式

首版接受 UTF-8 CSV，模板带版本。外部编号按文本读取，金额用十进制，时间含偏移，导入目标店铺由登录上下文确定。预览时展示新增、冲突、重复、未知 SKU 和合计金额。默认整批校验后入账。

| 文件 | 最少字段 |
|---|---|
| orders.csv | order_id, line_id, seller_sku, quantity, status, paid_at, line_paid, currency |
| statements.csv | statement_id, transaction_id, order_id, line_id, kind, signed_amount, currency, booked_at |
| offers.csv | supplier, variant_id, sku, moq, unit_cost, currency, weight_g, stock, lead_days, quoted_at |
| expenses.csv | expense_id, kind, order_id, package_id, amount, currency, incurred_at, included_in_settlement |
| market.csv | source, market, product_id, category, window_start, window_end, units_sold, price, currency, captured_at |

店铺级费用允许订单号为空。导入记录保留来源和版本；后续 API 接入按稳定外部标识匹配，冲突需人工确认，禁止同时计入两次。

## 8. 部署、安全与运行指标

开发环境用 Compose 启动 PostgreSQL、私有对象存储模拟服务、API、Worker 和 Web。预发布使用独立测试店、测试凭据和域名。生产采用 HTTPS 反向代理、静态 Web、独立 API 与 Worker、托管 PostgreSQL、私有存储和密钥服务。部署区域需结合账号条款、数据存放要求和接口可达性决定，初期只部署一个获准区域。

| 项目 | 首版建议目标 | 验证手段 |
|---|---|---|
| 性能 | 10 万订单行、10 个并发用户下，常用列表 P95 < 800ms，30 日汇总 P95 < 2s | 合成数据压测，排除外部平台耗时，查看慢查询和执行计划 |
| 调度 | 正常负载下 99% 到期任务 60 秒内开始处理 | 记录应执行、实际领取、平台受理和最终生效四个时间 |
| 同步 | 订单游标滞后 30 分钟告警，财务超过预定更新窗口 24 小时告警 | 监控最后成功时间、限流率、积压和失败原因 |
| 费用 | 第三方和模型日预算使用 80% 时通知，100% 暂停新付费调用 | 模拟并发额度预留、结算和预算重置 |
| 恢复 | 目标 RPO 15 分钟、RTO 4 小时 | 开启连续归档及每日快照，每月恢复到隔离库，核对账目与未决任务 |

以上为设计目标，待压测和恢复演练验证。生产容量按事件量、文件量与数据库增长测量调整。月成本拆为计算与数据库、对象存储、数据接口、模型、轨迹查询及监控。按调用次数或用量乘合同价统计，最低套餐另列。广告、采购和物流计经营成本，避免在软件预算重复统计。

**数据保护**遵循[平台数据使用条款](https://partner.tiktokshop.com/docv2/page/6506bbf2de672602b7bc0697)和[买家信息规则](https://partner.tiktokshop.com/docv2/page/pgd9hfyy)。默认不存买家明文，履约确需时加密隔离并配置到期清理，面单下载短时授权。日志、告警和 AI 请求不记录买家信息或密钥。账号撤权后停用凭据和任务，按适用合同清理或归档数据。

**发布与回滚**依次执行类型检查、测试、迁移预演、镜像构建、预发布验收、单店灰度。迁移先加字段、回填、切读写，再在后续版本清理旧字段。故障时先停外部写入和任务领取，切回上一镜像，核对平台已执行动作后恢复。数据库恢复后禁止自动重放未决发货和发布任务。

## 9. 12 周开发计划

工程师 A 主负责平台、授权、同步和任务。工程师 B 主负责前端、业务规则及供应链。两人交叉评审金额、权限和外部写入。运营每周提供业务样本并验收。单人开发可按相同顺序串行，建议预留 20–24 周后再按实际进度修订。

| 周次 | A 的交付 | B 的交付 | 当周演示及退出条件 |
|---|---|---|---|
| W1 | 仓库、CI、数据库迁移、组织与行安全 | 后台骨架、登录、双店演示数据 | 一条命令启动，普通成员无法读取另一店 |
| W2 | TikTok 授权、刷新、撤权、凭据托管 | 店铺设置、权限矩阵、导入预览与错误行 | 模拟过期及撤权；有 Key 时列出真实授权店 |
| W3 | 订单、售后、回调收件箱、定时补拉 | 订单列表、详情、SKU 匹配、成本导入 | 重复、乱序和缺失回调后能恢复正确订单 |
| W4 | 结算流水、汇率、冲销与分摊 | 利润看板、账单核对、异常下钻 | 复现 7 美元和 3 美元算例，演示只读经营版 |
| W5 | FastMoss 搜索、榜单、缓存与限额 | 选品池、增长曲线、过滤与评分 | 30 款样本可追溯，缺数据不自动放行 |
| W6 | 1688 适配或报价导入、费率与仓库 | 供应商比较、利润预测和压力测试 | 同款两份报价，切换线路重新计算售价底线 |
| W7 | 模型适配、用量、凭据轮换 | 英文草稿、证据核对、图片授权与版本比较 | 无 Key 走模板，有 Key 时结构化输出通过校验 |
| W8 | 商品类目、库存、发布命令与幂等 | 审批、排期日历、试运行、批量预览 | 过期报价、库存不足和重复任务均被拦截 |
| W9 | 平台发布、回查、未知结果恢复 | 审核跟踪、驳回修订、紧急暂停 | 开发店验证后，获准首店小批量试发，核对在售 |
| W10 | 一条实际物流路径、包裹与运单查询 | 采购、拣货、面单、物流轨迹和临期提醒 | 验证分包、缺地址和下单超时，不重复出单 |
| W11 | 共享库存、第二店隔离、运费核对 | 多店看板、广告费用、自动化日志 | 撤销 A 店授权不影响 B 店，最后一件库存仅分配一次 |
| W12 | 压测、备份恢复、回滚演练 | 全链路验收、运营手册、问题修复 | 对照第 11 节逐项签收，明确仍关闭的能力 |

若第 2 周仍未获得 TikTok 授权，保留导入版并继续开发，授权到账后优先验证读权限。若 1688 仅批准商品详情，首版支持人工选链接后同步，不承诺自动搜全站。若直邮不可用，W10 改为美国仓入库及相应末端流程。真实结算尚未完成时，财务标为试算，继续跟踪至首笔闭环。

### Agent 扩展排期

基础 12 周内完成两套主题、Motion 和常规经营图表，W7 的草稿仍可通过表单使用。完整 Agent 工作台另估 3 周，沿用两名工程师，按以下顺序交付。若首版需要全量交付，整体按约 15 周规划，模型服务联调另计。

| 周次 | 工作项 | 验收 |
|---|---|---|
| W13 | assistant-ui、事件流、Shiki、工具卡和执行摘要 | 断线续传不重复调用，撤权后停止访问，失败与超额有明确提示 |
| W14 | React Flow 运行轨迹、可视化编排、流程校验与审批恢复 | 选品到草稿流程可模拟，非法环路被拦截，重复批准只生成一次命令 |
| W15 | CodeMirror Diff、xterm.js 日志、明暗主题与性能回归 | 篡改版本使审批失效，敏感字段不回显，日志不可执行命令，经营首页无重型依赖 |

### 首周可直接创建的任务

| 编号 | 任务 | 依赖 | 完成证据 |
|---|---|---|---|
| TK-001 | 初始化 workspace、固定工具链、CI 与分支检查 | 无 | 全新环境安装、构建和测试通过 |
| TK-002 | 本地 Compose、配置校验及不含凭据的示例环境 | TK-001 | 无第三方 Key 可启动演示模式 |
| TK-003 | 组织、成员、授权、店铺、审计迁移及两组织三店种子 | TK-002 | 空库迁移和重复初始化通过 |
| TK-004 | OIDC 会话、店铺上下文、权限守卫与 RLS | TK-003 | 跨店、跨组织、无上下文请求均拒绝 |
| TK-005 | 中文后台、店铺切换、数据来源标签、指标栏与趋势图及商品行样例 | TK-001 | 店铺缓存隔离，完成明暗主题及四种宽度的视觉基线 |
| TK-006 | 标准订单、退款、账单、报价样本及期望值 | 无 | 运营核对字段、金额与异常用例 |
| TK-007 | 建立接口权限登记表、物流路径决策记录 | 无 | 每项有负责人、可用范围、测试状态和替代流程 |

## 10. 测试策略与风险控制

| 场景 | 测试动作 | 预期结果 |
|---|---|---|
| 授权隔离 | 更换 URL 店铺 ID、导出链接、后台任务参数 | 无越权数据，审计可定位 |
| 事件可靠性 | 重复事件 10 次、先收到取消再收到创建、模拟漏推 | 单笔订单只处理一次，最终以官方回查为准 |
| 财务一致性 | 部分退款、合单拆包、跨月冲销、同笔费用从 CSV 和 API 到达 | 无重复费用，每个差异可定位到来源或未分配项 |
| 库存并发 | 两店同时争抢最后 1 件，重复发送释放请求 | 仅一个预留成功，重复释放不增加库存 |
| AI 可靠性 | 供应商文本含虚构指令、缺尺寸、模型超时或超预算 | 关键属性不编造，回到人工编辑，无外部写入 |
| 排期 | 夏令时跳变、重复时段、审批后改价、撤权、Worker 重启 | 不静默改时、不发布旧版、未决请求先核对 |
| 物流 | 平台承运误选自发货、运单购买已成功但响应丢失 | 阻止错误路径，查询已购运单，禁止重复计费 |
| 容灾 | 恢复备份后存在待发运历史任务 | 先与远端比对再人工恢复队列，审计保留 |

CI 每次提交运行单元、契约和真实 PostgreSQL 集成测试。合并前跑 Playwright 核心流程。每次供应商版本变化重放脱敏样本，在预发布小范围联调。生产读写凭据从不进入 CI。真实发货、费用和结算只能用获准业务订单验收。

## 11. 上线验收与交付物

每项记录环境、店铺、证据、验收人和日期。按模块放行，未通过项保留关闭原因，不影响已经验证的只读功能。

- [ ] 授权与隔离。真实首店授权、续期、撤权通过；多店数据隔离测试通过；真实第二店未取得时明确标记。
- [ ] 经营账本。抽查至少 10 单或全部已有订单。按币种对账差额为零或有逐笔可解释记录，缺成本未误记为盈利。
- [ ] 选品。至少 30 个候选、3 个打样建议，能回查数据来源、报价、重量、贡献利润假设、拦截原因和 API 消耗。
- [ ] 发布。先验证定时送审，实际支持时另验原生开售。核对至少一个真实商品的远端 ID、审核结果与最终状态。
- [ ] 履约。至少一条获准线路完成真实交接、首扫、签收及费用核对。实际到账前保持未结算状态。
- [ ] 安全与运维。密钥轮换、越权、脱敏、备份恢复、停机和回滚演练通过，明确故障处理人。
- [ ] 工程交付。源码与锁文件、数据库迁移及字典、OpenAPI、导入模板、测试样本、部署及恢复手册、接口权限清单、验收记录完整。

- [ ] Agent 扩展。通过流式恢复、工具权限、审批防重、流程版本回放、差异审查、日志脱敏与键盘可访问性测试。

**实施起点**为 TK-001、TK-006 和 TK-007。先用合成数据做出双店演示和一笔订单的利润明细，同时推进 TikTok Shop、FastMoss、1688 的申请。首次真实授权后先校对只读数据，再逐项开放写入。
