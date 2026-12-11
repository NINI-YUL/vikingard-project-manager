# 历史查询交付核对与待提交范围

核对日期：2026-12-11（北京时间）。当前权威收尾记录；早期开发文档中的“尚未部署”等描述是当时状态，后续部署补记与本记录更新交付状态。

## 结论

用户已在本会话确认完成真实页面只读验收。历史查询本轮功能及已确认的配置库配套调整可以收尾。真实版本正常结束后的自动留档验证，按用户明确要求留待有合适版本时进行，本轮不执行任何真实结束或恢复操作。

本轮仅核对、测试和生成可审核交付材料，没有修改产品代码，没有暂存、提交、推送、合并、部署、重启或操作业务数据。

## 工作区与提交基线

- 开发目录：C:/Users/Administrator/.codex/worktrees/history-query/project-manager
- 运行目录：C:/Users/Administrator/.codex/worktrees/p01-p02-foundation-auth/project-manager
- 两个目录HEAD均为：23ee948909f76da153b4ec43889d58c9196c7b3b
- 本机已知origin/main：3dcf7a6f2d9f89cbd38e9ca5c59c0872a26ee3fc，比当前HEAD多5个提交；当前HEAD是其祖先。本轮未fetch，不将该引用称为远端最新状态。
- 两个工作区均含未提交修改。后续集成必须以届时核实的主线为底稿，合入本候选改动并保留其他模块；本轮没有执行rebase或merge。

## 源码与运行版本核对

共核对12个应用文件，8个逐字节一致。4个共享文件存在已识别的其他模块差异：

| 共享文件 | 运行目录额外内容 | 本轮处理 |
| --- | --- | --- |
| app/public/index.html | 加载progress-feedback.css | 保留，不纳入历史候选范围 |
| app/public/shell.js | 进度反馈接入、行动中心工单指标、待开始风险文案及页面文案 | 保留，不从运行目录整份覆盖开发目录 |
| app/public/shell.css | 行动中心栅格与指标布局、同步进度折叠控件样式 | 保留，不纳入历史候选范围 |
| app/server.mjs | 进度反馈只读接口及资源注册 | 保留，不纳入历史候选范围 |

共享脚本的timelineActualText、renderWorkTimeline、parseHash、route、renderRoute、renderHistory函数内容一致；服务脚本17行历史及版本生命周期相关代码逐行匹配。共享差异中未发现缺失的本轮历史实现。详细哈希和差异补丁位于外部证据目录。

运行目录另有反馈状态、风险、管理聚合、同步控件、产品文档和截图等其他模块改动；本交付不认领这些改动，不将运行目录完整快照当作历史模块候选提交。

## 待提交应用文件（12个）

| 文件 | 内容 |
| --- | --- |
| app/history.mjs | 历史范围、冻结事实、周期与总览指标 |
| app/history-evidence.mjs | 旧记录兼容读取与新结束记录事件证明 |
| app/history-time.mjs | 工单计划及实际时间核对、预览和追加审计 |
| app/history-workitems.mjs | 直属工单明细、子任务计数与稳定排序 |
| app/public/history-ui.js | 历史三层页面、详情、返回、文案与来源模块 |
| app/public/history.css | V2历史模块样式、时间线标签和来源区滚动 |
| app/public/version-lifecycle-ui.js | 修正时间弹窗、完结版本筛选分页及独立列 |
| app/version-lifecycle.mjs | 冻结事件写入与完结版本只读分页查询 |
| app/server.mjs | 历史读取、修正接口和前端资源注册 |
| app/public/index.html | 加载历史页面样式 |
| app/public/shell.js | 历史路由、状态恢复与共用时间线历史模式 |
| app/public/shell.css | 配置库弹窗及完结版本分页局部样式 |

## 待提交测试文件（8个）

- tests/history.test.mjs
- tests/history-time.test.mjs
- tests/history-workitems.test.mjs
- tests/history-evidence.test.mjs
- tests/history-fixtures.mjs
- tests/closure-pagination.test.mjs
- tests/version-lifecycle.test.mjs
- tests/p09-shell.test.mjs

actual-time-engine.test.mjs作为已有回归一起执行，但文件未修改，不列入候选提交。

## 待提交文档

以下14份已有开发记录及本收尾记录，共15份：

- docs/development/closure-pagination-20261211.md
- docs/development/history-copy-20261210.md
- docs/development/history-copy-cleanup-20261211.md
- docs/development/history-cycle-timeline-20261210.md
- docs/development/history-delivery-plan-20261210.md
- docs/development/history-evidence-20261209.md
- docs/development/history-item-filter-20261209.md
- docs/development/history-plan-correction-20261211.md
- docs/development/history-plan-fallback-20261210.md
- docs/development/history-query-20261207.md
- docs/development/history-query-revision-20261208.md
- docs/development/history-source-panel-20261211.md
- docs/development/history-timeline-labels-20261211.md
- docs/development/history-workitems-20261210.md
- docs/development/history-delivery-review-20261211.md

应用12项、测试8项、文档15项，共35个候选文件。清单及源码快照由candidate-files.json和source/保存；history-candidate.patch相对当前HEAD生成，仅作审核与后续移植材料。本轮没有执行git add。

## 明确排除的内容

- scripts/history-isolated-preview.mjs：隔离预览辅助脚本，保留在原处，本轮不列入正式交付候选；没有删除。
- 所有临时截图、日志、浏览器数据、备份、node_modules及外部配置、凭证文件。
- 运行目录进度反馈、行动中心、同步进度的独立修改及其图片和产品文档。
- 正式原型V2文件、产品基线及现有迁移文件均不在本候选补丁中。主线上已有的原型更新由主线保留。

## 接口、数据与迁移

- 只读：GET /api/history、GET /api/history/versions/:versionId、GET /api/history/versions/:versionId/requirements/:requirementId。
- 配置库修正：GET /api/versions/:versionId/history-time，POST同路径/preview及/save；仅保存经管理员明确提交的追加修正审计，不改原结束证据。历史页无修正入口。
- GET /api/version-lifecycle兼容增加search、releaseFrom、releaseTo、page、pageSize及pagination；closures为当前页，默认20、可选50。
- 复用现有version_closures、source_activities、audit_events等表；结束证据增加historySchema=2及事件/读取证明，保留旧格式兼容读取。
- 本交付无新增SQL迁移，不修改migrations/015-version-lifecycle.sql，无需业务库迁移或历史回填。

## 本轮验证

执行命令（测试配置只传路径）：

~~~powershell
$env:VIKINGPM_TEST_CONFIG='F:/VikingPM/security/integration-test.json'
node --import file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs --test tests/history.test.mjs tests/history-time.test.mjs tests/history-workitems.test.mjs tests/history-evidence.test.mjs tests/closure-pagination.test.mjs tests/version-lifecycle.test.mjs tests/p09-shell.test.mjs tests/actual-time-engine.test.mjs
~~~

70/70通过，0失败、0跳过；包含隔离PostgreSQL中的冻结规则、旧记录兼容、修正预览、权限、核心/直属范围、分页和既有时间计算回归。未使用业务库执行测试。9个候选JS/MJS应用文件语法检查通过，git diff --check通过。

2026-12-11 19:29:04只读检查：healthz为ready；首页和6项历史相关前端资源HTTP 200且响应哈希与运行文件一致；匿名/api/history返回401。本轮没有创建真实登录会话，也没有重启应用。

最近已完成1440、1100、390px隔离视觉检查，证据路径见下；本轮复用这些结果，不把模拟接口截图当作真实数据完整性证明。用户的真实页面只读验收由本会话确认，本轮未独立重复该验收。

## 证据与回退索引

外部收尾材料：C:/Users/Administrator/Documents/Codex/2026-12-11/history-handoff/。

- source-runtime-comparison.json：12个应用文件的开发和运行哈希。
- shared-history-proof.json：共享历史代码一致性与本机基线信息。
- *.runtime-diff.patch：4个共享文件开发/运行差异；不直接应用。
- focused-tests.txt、syntax-checks.json、diff-check.txt：当前验证结果。
- runtime-verification.json：本轮只读服务及资源检查。
- candidate-files.json、history-candidate.patch、source/：候选范围、可审核补丁及源码快照。
- development-status-before.txt、runtime-status.txt：收尾前状态；git索引状态另外保存并核对未变。

近期视觉与部署记录：

- C:/Users/Administrator/Documents/Codex/2026-12-11/history-timeline-labels/：工单时间线标签截图及部署备份。
- C:/Users/Administrator/Documents/Codex/2026-12-11/history-source-panel/：来源模块滚动截图及部署备份。
- C:/Users/Administrator/Documents/Codex/2026-12-11/history-copy-cleanup/：总览/版本详情文案截图及部署备份。
- C:/Users/Administrator/Documents/Codex/2026-12-11/closure-pagination/：完结版本分页与筛选截图、部署备份。
- C:/Users/Administrator/Documents/Codex/2026-12-11/closure-confirmation-column/：独立确认完结时间列截图及部署备份。

回退按对应部署manifest核对运行文件是否仍匹配afterSha256，再恢复该次备份；有后续修改时需按差异回退，不能按早期备份整份覆盖。共享脚本需要保留其他模块的改动。未经额外授权，本轮不执行回退。

## 待验事项与交付风险

1. 下一个真实版本按正常业务结束时，检查自动留档、计划/实际时间和冻结证据完整性；目前只有隔离闭环证据，已按用户要求延期，不视为本轮只读验收失败。
2. “测试2”计划上线日期原始记录核查未完成，按用户要求暂不继续；不修改显示日期或历史事实。
3. 旧快照缺少日期、事件或关系完整性依据时仍保留未知/不可计算，不能因本轮验收通过而声称所有历史事实已恢复。
4. 本轮未做全项目回归或浏览器重跑；执行了70项相关回归，用户已确认真实页面只读验收。
5. 当前候选补丁基于23ee948，主线已知有5个后续提交；正式提交到集成分支前需核对主线并处理共享文件，不得直接把开发或运行目录覆盖主线。
6. 运行目录其他模块仍有未提交改动，必须由其所属交付单独保存；本候选不包含这些修改。

以上材料准备完成不等于获得提交、推送或合并授权。本轮保留所有产品源码和git暂存状态，不自动进入下一次交付动作。

## 用户授权后的主线集成验证

用户已明确授权提交、推送及合并。本次从实际fetch后的origin/main（3dcf7a6f2d9f89cbd38e9ca5c59c0872a26ee3fc）创建独立集成工作区和codex/history-query-delivery-20261211分支。35个候选文件通过三方补丁合入；shell.css尾部追加冲突保留主线同步进度/行动中心样式及本次配置库样式，解决后与运行目录样式一致。正式V2、产品基线和迁移未改。原开发和运行工作区均保留。

npm ci --ignore-scripts --no-audit --no-fund完成。VIKINGPM_TEST_CONFIG指向隔离测试库，执行npm test：216/216通过，0失败、0跳过。全量测试记录保存在外部history-handoff/integration-full-tests.txt。候选路径集合仍为35个，git diff --cached --check通过。

本节更新前述“尚未授权”“仅70项回归”和“待集成主线”的阶段状态。提交、PR、远端合并及最终主线SHA以本次外部发布回执与GitHub PR结果为准；本节不预先声称已经合并。真实正常结束版本留档验证继续按用户要求延期，本次不部署或重启应用。
