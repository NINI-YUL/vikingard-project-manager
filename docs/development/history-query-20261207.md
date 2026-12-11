# 历史查询实现与隔离验收

日期：2026-12-07（北京时间）。

## 基线与执行边界

- 从最新 origin/main 创建独立 Worktree，实际基线为 23ee948909f76da153b4ec43889d58c9196c7b3b。
- Worktree：C:/Users/Administrator/.codex/worktrees/history-query/project-manager。
- 本地分支：codex/history-query-20261207。
- 原工作区存在未跟踪文件，本次未复用或复制这些文件。
- 使用 backend-system-generator；功能、结构、交互和视觉由已确认总原型 V2 决定。技能默认主题、渐变和模板不覆盖 V2。
- 只实现与隔离验证。未提交、推送、合并、部署或重启业务应用；未操作真实版本、TB、钉钉或通知；未执行真实数据回填。
- 未修改正式 V2、旧迁移、配置编辑或无关业务模块。

## 开发前盘点与实现映射

已读取 AGENTS.md、上级指令、RTK.md、CONTEXT.md、领域文档、四份产品基线、凭证处理要求，以及版本闭环、权限、数据库、来源事件、计划基线、实际时间和日历代码。正式 V2 的历史内容来自内嵌 gzip，已解压核对并实际运行三层页面，未以普通 HTML 搜索结果代替原型验证。

| 层级 | V2 内容与顺序 | 正式数据与实现 |
| --- | --- | --- |
| 版本历史数据 | 标题说明、上线年份、四项指标、版本列表 | GET /api/history；默认北京时间当前年份；URL 保存 year 与 sort |
| 版本列表六列 | 版本、周期（自然日 / 工作日）、核心需求（完成 / 总数）、首次计划上线、实际上线、结果 | 冻结版本身份、首次计划、实际上线日期与已识别需求；列顺序保留 |
| 版本详情 | 面包屑、版本来源、周期、计划开始、计划上线、实际上线、全部核心需求、说明 | GET /api/history/versions/:versionId；只读历史配置、结束依据和管理变化入口 |
| 需求历史详情 | 面包屑、需求周期、开发周期、测试周期、计划完成、实际完成、甘特图、原始工单、复盘与来源 | GET /api/history/versions/:versionId/requirements/:requirementId |
| 原始工单六列 | 环节、类型、计划起止、实际起止、实际时长、较计划 | 六列完整保留；点击历史明细查看结束快照状态、上线截点状态、完成事实及完整日期 |
| 历史配置 | 日历、规则、映射、职能豁免、实际时间修正与依据 | 全部从结束证据读取；没有当前配置写入口 |
| 下钻与返回 | 三个独立页面、面包屑、页面返回、浏览器返回、刷新 | #/history、#/history/:versionId、#/history/:versionId/:requirementId；URL 保留筛选与排序，sessionStorage 保留页面和区域滚动 |

总览仅保留年份筛选。排序由“实际上线”表头切换，默认按上线日期倒序。没有添加复杂筛选、恢复管理、结束管理或留档调整入口。

## 持久化契约与缺口

历史范围严格限定：version_closures.outcome = 'release'、actual_release_day IS NOT NULL、archive_selected = true。退出留档只改变范围，不删除结束证据、反馈、审计或工单事实。

| 页面事实 | 已核对的字段 |
| --- | --- |
| 版本名称、来源身份 | evidence.snapshot.version.display_name / project_name / source_version_id / teambition_project_id |
| 首次版本计划 | evidence.snapshot.version.source_metadata.firstConfirmedPlan.startDate / dueDate |
| 实际上线日期、结束时间 | version_closures.actual_release_day / closed_at |
| 结束截点 | 实际日期的北京时间 23:59:59.999；仅作为日期级划分，不描述为真实上线时分 |
| 工单与结构 | evidence.snapshot.items 的 source_task_id、parent_source_task_id、type_name、category、function_name、function_resolution、source_presence 等已核对字段 |
| 工单首次计划 | evidence.snapshot.baselines 的 work_item_id、planned_start_at、planned_due_at、evidence；缺失时不回退当前计划 |
| 日历 | evidence.calendar.days、standardIntervals；缺失或不兼容时工作日不可计算 |
| 状态语义 | evidence.snapshot.mappings；不查当前 status_mappings 重算 |
| 实际时间修正 | evidence.snapshot.actualCorrections；明确未知、冲突或待关联的修正不被来源完成日期覆盖 |
| 未完成工单、风险、异常、确认依据 | evidence.legacy / risks / anomalies / critical / reason |

旧闭环快照未保存完整状态事件及历史读取覆盖证明，无法可靠重建阶段边界、重开顺序和上线截点状态。新增结束记录以 evidence.historySchema = 1 标识，兼容追加以下字段：

- snapshot.statusEvents：仅该版本工作单的状态流转动态及修订，字段为 source_task_id、source_activity_id、raw_source；不复制无关评论。
- snapshot.statusNames：结束时状态名称。
- snapshot.historyCoverage：最近历史同步任务对每张工单的完成状态、读取开始/完成时间、当前清单读取状态及 expected_stamp 匹配结果。历史读取必须完整、与冻结工单匹配，且覆盖北京时间日期截点，否则相关实际事实保持未知。
- snapshot.lifecycleChanges：结束前已保存的版本管理变化、时间、原因及前后状态。
- snapshot.correctionHistory：实际时间修正的前后值、有效值、原因、核实依据和记录时间。

旧证据不回填、不覆盖。缺少工单范围时标注范围未知；缺少事件、日期、日历或可信计划时标注未知或不可计算。不存在独立已确认复盘原因的记录时显示“待登记”或“暂无已确认原因”，不自动归责。

开发阶段只取八类已确认核心专业子单的实际边界，采用首次开始到最后结束的包络；测试与验收分别读取。辅助、缺陷、验收不混入开发阶段。最终交付完成时间与开发阶段结束时间分开：核心需求使用上线截点内根单和全部后代工单的可信最终完成事实；辅助工单仍参与交付判断。终态数量只显示事实数量。完成事实与完成日期分开：状态已证明完成但日期缺失时，完成数保留事实，日期相关指标仍为未知；完成判断本身缺证据时，列表显示未知，不填零。

## 四项指标口径

| 指标 | 分子、分母与样本 |
| --- | --- |
| 已留档并上线版本 | 满足三项准入条件且在当前年份范围内的版本数 |
| 版本周期中位数 | 首次确认计划开始日到实际发布日期，首尾均计入；自然日与工作日分别取有效样本中位数。工作日只用冻结日历，日期反向或缺失不计样本 |
| 按时上线版本 | 分子为实际上线日不晚于首次计划上线日的版本；分母为两日期均可信的版本。延期工作日需要冻结日历，否则只显示延期事实及不可计算 |
| 核心需求按时完成率 | 分子为可信最终完成日期不晚于首次基线计划完成日期的核心需求；分母为范围已知、两日期均可信的核心需求。优化需求及非核心对象排除；未知样本及范围未知版本另列 |

接口返回工作日有效数量、自然日有效数量、按时上线可比较数量、核心需求可比较数量、未知数量及范围未知版本数。零只用于事实上的空集合，不用于数据缺失。

V2 演示把一项缺少完成时间的需求纳入分母，显示 7 / 11 ≈ 64%。本次用户明确要求未知不进入分母，因此相同测试内容显示 7 / 10 = 70%，另列未知 1。这是遵循本次明确规则的差异，不是引入新的绩效指标。

## 复用与只读约束

- 复用现有权限、企业范围、数据库事务、工作日/日期函数、objectKind、timing、correctTiming、计划与实际展示逻辑。
- 将已有甘特图抽出 renderWorkTimeline，当前需求页与历史页共用同一日期网格、计划/实际布局和工作日语义；当前需求页保留原有日期范围和任务详情行为。
- 历史工单入口打开只读冻结明细，不调用实时工单详情接口覆盖历史。没有日期时不画假时间条；未排期明确标注。
- 历史数据服务使用 REPEATABLE READ READ ONLY 事务，逐次核对有效查看角色，并按当前授权企业限定对象。
- 仅提供 GET 读取接口。不存在历史修改、同步、反馈采集、通知或版本恢复接口。
- 使用项目已有本地字体与应用外壳。历史模块样式限定在 history-page / history-route，保留 V2 的浅色卡片、表头、字号、颜色、间距及三层布局。

## 文件与迁移

新增：app/history.mjs、app/public/history-ui.js、app/public/history.css、tests/history-fixtures.mjs、tests/history.test.mjs、scripts/history-isolated-preview.mjs、本交付记录。

调整：app/server.mjs 注册三项只读接口和静态资源；app/version-lifecycle.mjs 兼容补充结束证据；app/public/shell.js 接入路由和共享时间线；app/public/index.html 加载模块样式；tests/version-lifecycle.test.mjs 校验实际结束快照生产。

没有新增数据库迁移。既有 001–016 仅在隔离测试 schema 中执行。业务库没有迁移、重启或回填。回退只需切回旧代码，已保存的新 JSON 键可保留，旧读取代码忽略这些兼容键；不得删除已有结束事实来回退界面。

## 验收结果与复现

完整测试命令（使用本机已有 pg 依赖，不复制 node_modules）：

~~~powershell
$env:VIKINGPM_TEST_CONFIG='F:/VikingPM/security/integration-test.json'
node --import 'file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs' --test --test-concurrency=1 tests/*.test.mjs
~~~

最终完整回归 158 项通过；历史专项 36 项通过。原始结果分别保存在仓库外 tests-final.txt 与 tests-focused-final.txt。补充的完成事实与日期区分断言通过专项复验。历史专项最终命令：node --import 'file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs' --test tests/history.test.mjs tests/version-lifecycle.test.mjs tests/p09-shell.test.mjs。专项结果为 36 项全部通过，见 tests-focused-final.txt。

测试覆盖历史读取覆盖证明、历史准入、冻结日历、首次计划、各指标样本、缺失与非法日期、未知工单范围、上线后完成/重开保护、修正优先级、阶段结束与交付完成的区分、只读接口、撤权、企业范围和新结束证据生产。

既有 TB 同步优先级测试在并行、串行运行中均出现过首个读取顺序断言波动。在实际基线提交 23ee948909f76da153b4ec43889d58c9196c7b3b 的独立导出目录中，第 2 次运行复现同一断言，因此不属于本次变更引入。该测试和同步路径没有修改。保留 tests-full.txt、baseline-tb-1.txt、baseline-tb-2.txt，完整记录通过与失败，最终结果见 tests-final.txt。

浏览器已实际运行正式 V2 与隔离实现，验证三个页面的 1440/1100/390px 视口、100% 缩放、三层下钻、直接刷新、排序、年份、浏览器返回、面包屑、页面/区域滚动恢复、键盘打开、Escape 和焦点恢复。九个视口页面组合没有页面级横向溢出。甘特日期轴和时间条的横坐标与宽度一致。四档字体 400/500/600/700 的 document.fonts.check 均通过，未记录 JavaScript 错误。

已保存加载、空、无结果、读取失败、对象不存在、旧快照不可计算、390px 时间线横向滚动及工单弹窗截图。部分截图保留浏览器截图接口对滚动条的裁切/等比输出尺寸；对应原型和实现尺寸一致，实际请求视口由 browser-validation-final.json 单独记录，没有通过改变页面缩放伪造响应式结果。

## 截图与证据的绝对路径

输出目录：C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/。

- 并排浏览索引：comparison.html。
- 桌面并排图：comparison-1440-overview.png、comparison-1440-version.png、comparison-1440-requirement.png。
- 中等宽度并排图：comparison-1100-overview.png；实现三个页面另有 implementation-1100-*.jpg。
- 移动端并排图：comparison-390-overview.png、comparison-390-version.png、comparison-390-requirement.png。
- 移动端滚动与弹窗：implementation-390-timeline-scroll.jpg、implementation-390-task-dialog.jpg。
- 状态图：implementation-loading.jpg、implementation-empty.jpg、implementation-no-result.jpg、implementation-error.jpg、implementation-not-found.jpg、implementation-uncomputable-overview.jpg、implementation-uncomputable-requirement.jpg。
- screenshot-manifest.json 列出全部原始截图的绝对路径与实际图像尺寸。
- browser-validation-final.json 保存视口、字体、对齐、溢出和交互实测；tests-final.txt 保存最终测试结果。

## 尚未验证与剩余限制

1. 隔离测试只证明本次代码和持久化契约。没有验证真实版本历史闭环、线上数据完整性或生产部署。
2. 旧快照缺少的事件、首次计划、日历、完整范围或原因不会自动补全。不能把这些空缺当作零或用当前数据重算。
3. 北京时间日期级截点不能区分真实上线当日的具体先后，页面已明确这一限制。
4. 历史只显示结束时冻结的信息。以后核实的修正需要另行授权的历史调整流程，本次没有加入该写入口。
5. 真实部署、业务应用重启、业务库操作或真实回填必须另行说明影响并取得明确授权。

隔离预览服务已关闭；本任务创建的隔离预览 schema 已清理。截图、日志和对比索引保存在仓库外；Git 工作区仅保留本次代码、测试和交付文档。
