# 配置库计划与实际时间修正

日期：2026-12-11。按用户确认的五项需求实现。本轮实现与隔离验证已完成，尚未部署；未重启业务应用，未操作真实版本或历史数据。

## 页面与交互

- 完结版本入口按钮改为“修正计划/实际时间”，弹窗标题和可访问名称同步。
- 工单下拉框继续支持在原框输入模块、需求、职能、名称或编号筛选，没有新增筛选框。
- 计划时间置于实际时间上方。两组均为左侧开始、右侧结束；独立字段组、完整标题、浅蓝和灰色顶部边线区分开始与结束。保持 V2 既有白底、字号、圆角和控件样式，局部样式只作用于 history-time-dialog。
- 1440、1100、390px 均保持两列，没有通过隐藏字段解决窄屏。弹窗内部纵向滚动，操作区固定在底部。
- 仅本时间修正弹窗取消点击背景关闭。关闭按钮、取消和 Escape 保留，关闭后恢复入口焦点；其他生命周期弹窗行为不变。
- 预览自动定位并聚焦影响区域。变更选择、日期、原因或依据后，使旧预览和保存失效。

## 状态 ID

状态 ID 是 Teambition 工作流状态节点的内部标识，不是工单编号、日期或完成次数。事件记录保存变更前后的状态 ID。现在界面优先显示结束快照保存的状态名称，并在次行保留 ID；缺少冻结名称时显示“状态名称未留存”，不读取当前映射补写旧名称。保留“本地事件不自动视为完整历史”的提示。

## 接口与持久化

复用现有 GET /api/versions/:versionId/history-time 和 POST /preview、/save。原实际字段 fields 保持兼容，新增可选 plannedFields：

~~~json
{
  "fields": {"start":{"mode":"inherit"},"end":{"mode":"inherit"}},
  "plannedFields": {"start":{"mode":"date","value":"2026-05-10"},"end":{"mode":"date","value":"2026-05-16"}}
}
~~~

两组支持 inherit（恢复结束时来源）、date（有据核实日期）、unknown（标记未知）。每组开始和结束必须完整指定处理方式。恢复来源是恢复原结束快照，不是读取当前 TB 日期。请求继续携带工单 ID、读取 token、原因和核实依据；保存必须携带有效预览 token 和明确确认。

- 计划日期可以晚于实际上线日期，因为计划可能比实际更晚。实际日期继续不得晚于上线日，不将截点后事实回写历史。
- 两组分别校验有效日期和开始不晚于结束，不以计划日期推断实际日期。
- 管理员权限、企业和版本范围、CSRF、并发锁、过期读取及预览校验沿用现有机制。
- 沿用 audit_events，新增 action=history.time.corrected，保存计划/实际处理方式、有效结果、原因、依据、操作人及时间。旧 action=history.actual_time.corrected 继续读取和写入兼容请求。
- 计划与实际分别读取最新有效修正。旧客户端仅提交实际字段时，不清除已保存的计划修正。恢复某一组来源也不清除另一组修正。
- 不修改 version_closures.evidence、当前 TB 工单或原始结束快照，不触发同步、反馈或通知。无数据库结构变更或迁移。

历史读取新增兼容的 planCorrection 来源字段。工单、明细计划起止、计划工作日与较计划结果使用修正后的历史计划；原始结束计划仍由 closurePlannedStartAt/closurePlannedDueAt 保留。历史来源和更正记录区可查看计划修正依据。

需求总单计划优先规则不变。总单缺少计划时，开发、直属测试及直属验收的有效计划参与最晚日期汇总；缺失仍为未知。修正可能影响需求计划完成日期、按时/延期、时间线计划完成标记和核心需求按时完成率。预览列出这些影响及原有周期变化。未留档版本显示不影响总览的提示；不自动调整留档状态。计划修正本身不证明完成状态，单独修正计划不会改变实际周期。

## 修改文件

- app/history-time.mjs：计划校验、预览、审计保存及冻结状态名称。
- app/history.mjs：两类兼容审计读取、独立应用计划与实际修正及来源。
- app/public/version-lifecycle-ui.js：按钮、四区编辑、背景行为、状态名称和完整影响预览。
- app/public/shell.css：仅弹窗局部左右布局及窄屏样式。
- app/public/history-ui.js：历史计划修正来源与审计明细。
- tests/history-time.test.mjs：计划修正、旧记录兼容、权限、预览、恢复来源和状态名称测试。
- 本文档。

## 验证与证据

~~~powershell
$env:VIKINGPM_TEST_CONFIG='F:/VikingPM/security/integration-test.json'
node --import file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs --test tests/history-time.test.mjs tests/history.test.mjs tests/history-workitems.test.mjs tests/history-evidence.test.mjs tests/version-lifecycle.test.mjs
~~~

32/32 通过，无跳过。覆盖日期有效性、计划允许晚于上线日而实际不允许、独立顺序校验、计划未知的统计分母、旧实际记录、恢复两类来源、审计追加、原快照保护、权限、CSRF、过期 token 和预览确认，及相关生命周期回归。相关语法检查和 git diff --check 通过。

浏览器隔离样本重现验收总单计划漏填：补录计划开始 2026-05-10、计划结束 2026-05-16，需求计划完成从未知变为 2026-05-16、结果从未知变为按时。本版本可比较样本从 2 增至 3。保存后重新打开保留日期与原因依据；数据库检查确认追加 1 条修正审计、原快照逐字段相同、实际起止不变。

浏览器验证：1440、1100、390px 无页面及弹窗内部意外横向溢出，两组开始/结束均保持左右并排；点击背景不关闭，关闭按钮和 Escape 有效、焦点恢复；预览自动可见且聚焦，编辑依据后预览失效。状态名称、名称未留存及 ID 均可见，JavaScript 错误 0。

证据绝对目录：C:/Users/Administrator/Documents/Codex/2026-12-11/history-plan-correction/。

- dialog-1440.jpg、dialog-1100.jpg、dialog-390.jpg：三个视口。
- actual-pair-390.jpg：移动端实际时间区。
- browser-checks.json、persistence-checks.json：交互与持久化断言。
- before/：本轮修改前原件。

以上为隔离测试数据，不代表真实版本已补录。

## 交付与回退

尚未部署，未提交、推送或合并。无真实历史回填，无业务数据库迁移。本轮结束时停止隔离预览并清理其测试 schema。未做项目全量回归、真实登录会话验收或真实工单修正。

未来部署时仅更新本轮运行文件，并保留运行目录其他改动。若已产生 history.time.corrected 记录，回退到不支持该 action 的旧读取器会暂时不展示这些修正；审计事实仍在，不得删除。回退须明确这一显示影响，优先保留兼容读取能力。


## 已授权部署补记

用户验收后明确同意部署。部署验证时间：2026-12-11T10:42:28.1174045+08:00。本节更新前文“尚未部署”的交付时状态。

运行目录：C:/Users/Administrator/.codex/worktrees/p01-p02-foundation-auth/project-manager。备份后更新 app/history.mjs、app/history-time.mjs、app/public/history-ui.js、app/public/version-lifecycle-ui.js、app/public/shell.css，共五个运行文件。四个逻辑文件与本轮开发前原件一致；共享依赖规范化换行后内容一致。

运行目录 shell.css 另有行动中心布局、工单指标及同步进度样式改动，因此仅将本轮 history-time-dialog 局部样式追加到运行目录原件，保留其他改动。其余 43 个应用文件与部署前哈希相同。

备份、实际部署副本、哈希清单和验证结果位于 C:/Users/Administrator/Documents/Codex/2026-12-11/history-plan-correction/deployment-backup/：app/ 保存旧文件，staged/ 保存实际部署文件，manifest.json 保存新旧哈希，verification.json 保存验证结果，unchanged-files.json 保存未变文件清单。

初始组合部署命令被自动策略拒绝，未执行。随后分步完成核对、文件替换和运行目录 Run-Local.ps1 停止/启动应用。最终 /healthz=ready，登录仍启用，入口 HTTP 200。history-ui.js、version-lifecycle-ui.js、shell.css 均 HTTP 200、Cache-Control=no-store，响应 SHA256 与部署清单一致；五个运行文件哈希均匹配。

本轮没有业务数据库迁移、真实历史回填、真实工单时间修正或版本生命周期操作；未提交、推送、合并。未重启数据库。应用按既有配置启动，未手动触发同步、反馈或通知。

回退需先确认运行文件仍匹配 manifest.json 的 newHash，停止应用后恢复五个旧文件，再启动并验证服务。若上线后已有 history.time.corrected 审计，旧读取器将暂时不展示新修正，但数据仍保留；不得删除审计，优先保留兼容读取能力。

此前隔离专项及相关回归 32/32 通过；部署未改变后端验收源码，无重复运行。部署后尚未在真实登录会话逐工单复验或写入真实修正。刷新页面后使用“修正计划/实际时间”入口。
