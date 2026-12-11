# 核心需求进度反馈与风险未知下钻

基准：总原型 V2 `3dcf7a6`，2026-12-11。

## 范围

- 核心需求详情保留身份头卡和概览，新增“进度反馈”视图；范围切换不创建新路由。
- 默认显示需要采集的直属子工单；全部子单同时展示暂无法采集、无需采集及原因。
- 行动中心风险关注区新增中性小按钮，打开按需求分组的风险未知明细。
- 反馈记录只读抽屉区分当前有效值、最近提交、历史采用记录和未采用提交。
- 不修改风险阈值、反馈校验、自动提醒、人员、历史查询或版本生命周期规则。

## 数据契约

`GET /api/progress-feedback/:versionId`

返回 `items`、`unknownCount`、`calculatedAt`。每行包含版本、需求、工单身份，真实执行者及映射状态，采集状态及原因，最新有效反馈、最近提交、校验和处理状态，风险和未知主分类、其他原因、建议操作及真实处理地址。

`GET /api/progress-feedback/:versionId/items/:workItemId`

返回最新有效反馈、最近提交、历史有效反馈和未采用提交。读取现有记录和修订，不触发来源读取、反馈校验、通知、审计写入。不存在、跨企业、非活跃版本或跨版本工单不可查询。查看权限与现有 viewer 规则一致，并在事务内复核当前授权。

两个页面使用同一 `readProgressFeedback` / `feedbackRow` 投影。风险等级取现有 `managementResultsFromClient` / `feedbackRisk`，不因最近错误提交而改写已有风险结论。

采集资格复用从 `evaluateFeedback` 原样抽出的 `feedbackTaskIssues`。写入时继续使用原提交时间校验跟踪区间，读取采集资格时使用当前时间；不修改原校验条件和顺序。

主分类优先顺序为：配置或数据阻碍、提交需核对、需要推进反馈。每行只能有一个主分类，其他问题保留为附加原因。未参与风险计算的辅助子单明确显示“不适用”，不进入未知工单统计。

有效值由 `current_feedback.history_id` 关联不可变采用证据。最近提交按照原平台提交时间排列，并遵循 `feedback_records.latest_revision_id` 指向的当前修订。A-B-A 编辑不会错误采用 B 修订。缺失来源记录仍按真实校验状态展示，不假称已删除或没有提交。

接口只投影允许展示的原始填写字段、记录定位值和确认后的提交人。不会返回 unionId、凭证、通知表单地址或完整原始载荷。已废弃反馈沿用现有清理规则；本功能不会恢复这些记录。

## 交互

- 需求视图使用现有 `#/requirements` 的 `tab=feedback`；`scope=all` 控制全部子单。
- 未知抽屉将当前主分类保存在既有行动中心 URL 的 `unknown` 参数中。
- 下钻需求时携带 `focus` 工单 ID 和 `fromAction`。只接受返回行动中心的站内上下文。返回后恢复版本、职能、未知筛选和抽屉，关闭后移除抽屉状态并恢复焦点。
- 工单名称和“查看工作单”打开现有工作单详情，不复制详情结构。
- 人员和状态映射复用既有配置库入口；查看者看到联系管理员说明。核对提交进入现有异常与审计。
- 本系统没有计划时间编辑能力，入口明确禁用并说明需要在 Teambition 原工单补充后同步。
- 不提供反馈编辑、删除、人工改写或自动催办。

## 实现与验证

- 不新增依赖、数据库字段或迁移。不操作真实版本、不重启业务应用。
- 样式取已确认的 `progress-feedback.css`，改为组件自身控制可见性，不使用原型 DOM 补丁。
- 需求头卡和应用外壳保持现有正式实现。用正确的表格单元格排版保留九列；不复制原型中对 td 使用 block 布局造成的列错位。
- 桌面抽屉宽度 1140px / 690px，窄屏接近全宽。表格横向滚动，不删除字段。
- 隔离数据库检查读取无写入、有效值与错误提交分离、缺少计划仍保留有效值、A-B-A 修订、权限和对象范围。
- 浏览器覆盖后端 3/3/4 主分类、需要采集/全部范围、四段记录、工作单入口、返回上下文、焦点、Escape、错误重试、空状态、1440/1100/390 无页面溢出。

验证命令：

```powershell
$env:VIKINGPM_TEST_CONFIG = 'F:\VikingPM\security\integration-test.json'
node --test --test-concurrency=1 tests/*.test.mjs scripts/*.test.mjs
$env:PLAYWRIGHT_MODULE = 'C:\Users\Administrator\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules\playwright'
node scripts/progress-feedback-browser-check.cjs
node scripts/p09-shell-browser-check.cjs
node docs/prototypes/total-prototype-v2/verify-progress-feedback.cjs
```

截图与测试输出：`artifacts/progress-feedback/`。原型截图来自已运行的 `http://127.0.0.1:4210/?variant=A`。实现截图采用隔离数据，保留正式头卡和外壳，不冒充生产反馈结果。

## 文件清单与结果

新增：

- `app/progress-feedback.mjs`
- `app/public/progress-feedback-ui.js`
- `app/public/progress-feedback.css`
- `tests/progress-feedback.test.mjs`
- `tests/progress-feedback-fixture.mjs`
- `scripts/progress-feedback-browser-check.cjs`
- 本文档。

调整：

- `app/feedback-state.mjs`：原样提取共享资格条件，不改变写入时校验。
- `app/server.mjs`：只读接口和静态资源注册。
- `app/public/index.html`：加载模块局部样式。
- `app/public/shell.js`：两个页面的组件接入与未知入口说明。
- `tests/p06-feedback.test.mjs`：隔离数据库及 HTTP 回归。
- `scripts/p09-shell-browser-check.cjs`：为新只读接口提供隔离空数据，保留既有回归。

全量串行测试：190 通过，0 失败、0 跳过。最后补充的历史进度保留修正经针对性 26 项测试复验通过。新功能浏览器、既有 P09 浏览器和原型验证均通过。默认并行运行曾出现隔离数据库超时，串行复验通过；没有为此放宽超时、修改业务数据库或调整既有测试逻辑。

本批在 `codex/progress-feedback-drilldowns-20261211` 分支实现。没有提交、推送、合并、业务数据迁移、真实版本操作或业务应用重启。

## 本机部署验证

用户授权后，已将本次 7 个应用文件部署至原运行工作区，并通过 Run-Local.ps1 重启应用。部署使用三方合并，保留运行工作区已有历史查询、生命周期筛选和文案变更。原文件和部署哈希位于 artifacts/progress-feedback/deployment-20261211/。

- 本机入口：http://127.0.0.1:4310/。healthz 为 ready，登录保护启用。
- 新样式与脚本、shell.js、历史查询样式与脚本均 HTTP 200，服务返回内容与运行文件哈希相同。
- 新反馈 API 匿名请求返回 401。
- 使用现有有效查看权限进行业务库只读服务查询：两个活跃版本分别返回 35、30 条子单；风险未知分别 0、10 条。每个版本各抽查一条工单的反馈历史查询成功。
- 未执行数据库迁移、手动同步、反馈采集、通知发送或真实版本状态操作。既有后台调度维持原配置。
- 未提交、推送或合并代码。未在业务登录页面逐项点击验收；视觉和交互证据仍来自隔离浏览器验证。

## 计划尚未开始的反馈范围调整

用户确认后，新增独立 pending（待开始）风险状态。按北京时间的计划开始日期判断，状态须为已验证的 not_started，计划完整且可计算，当前来源与人员映射、采集来源和跟踪区间均正常，没有有效反馈、冲突或未采用提交。符合条件的工单在全部子单中显示“待开始”，退出“需要采集”和“风险未知”列表，不计入正常风险数量。到计划开始日期后重新按现有风险规则判断。

已提前执行、有效风险反馈、待核对提交、计划缺失或倒置、人员映射等异常仍保留原判断。有效反馈校验、自动通知时间配置和历史证据没有改写。共享风险引擎、版本及需求汇总、行动中心、反馈表格与任务详情使用一致状态。未来工单复用 feedbackTaskIssues 核对配置；只有存在未来核心专业子单时读取额外核对数据。

本次新增 tests/p09-risk-future-start.test.mjs，并扩充 P06 隔离数据库测试和浏览器验证。35 项针对性测试通过；P09 浏览器回归、新功能浏览器验证通过。1440、1100、390px 的待开始截图位于 artifacts/progress-feedback/implementation-future-start-*.png。git diff --check 通过。

已在原运行目录备份并部署 5 个应用文件，保留最新历史查询及时间线调整，重启后 healthz ready、登录启用、静态文件哈希匹配、匿名新接口 401。业务库仅只读核对：正式版本未知数 0 不变；调试版本未知数 10 降至 9，另 1 张待开始。部署备份：artifacts/progress-feedback/future-start-deployment-20261211/。未迁移业务库，未手动触发 TB 同步、采集或通知，未提交、推送或合并。业务登录后的逐项交互未人工验收。

## 下一次采集时间

用户确认在“需要采集”表格增加“下一次采集时间”，位于采集状态之后；“全部子单”仍为九列。按用户批注，显示格式为 2026-12-15 10:00（二），不在单元格重复显示“预计”“北京时间”。表头问号已按后续确认删除；点击时间仍可查看按规则预计、北京时间、规则来源和执行限制。

后端复用需求生效 schedules、工作日历、工作日及本地时间函数，新增 nextCollectionAt 纯函数。按系统、版本、需求继承后的最终规则，取当前时刻之后最近匹配的公司工作日时点；休息日跳过，不顺延补发；周末调休仍须匹配配置星期。无法确定则返回空时间和原因。只为当前需要采集的行提供派生 nextCollection 元数据；不写入通知、采集轮次或业务事实。没有新增接口、依赖、数据库表或迁移。

前端只进行时间格式化。打开采集页签时读取现有只读接口；可见且处于需要采集页签时，最多每分钟以及越过预计时点后刷新已有接口，工单集合不变时仅更新日期单元格，不重载表格或页面。资格变化时更新局部列表。错误时显示暂无法确定及重试，不把过期时间当作有效结果。离开页面、切换页签后停止请求，隐藏浏览器标签时跳过请求。

新增 tests/collection-time.test.mjs；扩充 P06 隔离数据库测试、反馈浏览器验证和隔离样例。49 项针对性测试通过，覆盖继承、节假日、周末调休、跨年、边界时刻、未知数据及只读保障。新功能浏览器验证和既有 P09 浏览器回归通过，含十/九列切换、精确文本、键盘与焦点恢复、仅更新单元格、失败重试及 1440/1100/390px。截图：artifacts/progress-feedback/implementation-next-collection-*.png，另有 390-detail.png 展示横向滚动后的新增列。

本字段表示规则预计时间；没有接入按时自动采集或自动发送提醒。读取业务库仅核对派生结果，不修改真实配置或反馈。

本机部署已完成：等待正在执行的历史动态同步结束后，备份并部署 management-engine.mjs、progress-feedback.mjs、progress-feedback-ui.js、progress-feedback.css，保留运行目录其他历史查询与时间线改动。备份与清单位于 artifacts/progress-feedback/next-collection-deployment-20261211/。重启后 healthz ready、登录启用，两个前端资源 HTTP 200 且哈希匹配，新接口匿名请求 401。业务库只读核对，10 条需采集工单均返回下一次采集时间，示例为 2026-12-15 10:00（二）。未执行数据库迁移、手动 TB 同步、表单采集、通知发送或真实版本状态操作；未提交、推送或合并。

## 通知接入时一并处理的待办

2026-12-11 用户确认延后单工单“推送反馈问卷”，在接通真实钉钉发送时一并实现，先验证真实发送与手动入口，再接入自动推送。完整需求及验收记录在 GitHub Issue #34：https://github.com/NINI-YUL/vikingard-project-manager/issues/34 。当前不增加空发送按钮、不执行真实推送。

本次独立完成“下一次采集时间”表头问号删除，保留点击时间查看规则和键盘操作；同步开发与本机运行文件，不需要重启服务。


## 提交前集成验证

2026-12-11 用户授权提交、推送并合并。集成 origin/main 的 4f311db 历史查询及完结记录分页后，保留进度反馈和历史查询各自的前端入口、后端路由。P09 浏览器用例补齐版本生命周期接口的空分页数据，未修改产品行为。

完整串行测试：`node --test --test-concurrency=1 tests/*.test.mjs scripts/*.test.mjs`，232 项通过，0 失败、0 跳过；使用隔离测试配置。`node scripts/progress-feedback-browser-check.cjs` 与 `node scripts/p09-shell-browser-check.cjs` 均通过，覆盖新功能及原有导航、权限、配置、任务详情与移动端回归。`git diff --check` 通过。

本次交付不包含截图、测试产物、部署备份；不执行数据库迁移、服务重启、真实 TB 同步、问卷发送或版本状态操作。手动推送反馈问卷继续由 Issue #34 跟踪，当前不关闭。
