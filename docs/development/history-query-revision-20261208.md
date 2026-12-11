# 历史查询口径调整与已结束版本实际时间修正

日期：2026-12-08（北京时间）。基于同一独立Worktree，未提交、推送或合并。

## 本轮确认规则

本轮用户确认替代原首次计划要求：版本计划起止采用结束时冻结的TB迭代时间；版本实际开始按业务约定采用同一迭代开始日；实际上线采用配置库结束管理时确认的日期。工单计划使用结束快照中的最终计划，不再依赖plan_baselines。工单实际开始仍由事件或管理员核实，不能以版本计划填充。

实际上线日期按北京时间当天23:59:59.999为日期级截点。同一天事件不能推断与真实上线时分的先后。截点之后的完成或重开不回写上线结果。

历史需求时间线仅展示核心专业子单；原始明细及最终交付判断保留全部相关工单。

## 实现

- app/history.mjs：最终版本及工单计划、版本实际开始、日期级截点；合并明确人工修正的追加审计，保持冻结来源。日期修正不自动证明工单完成状态。
- app/history-time.mjs（新增）：管理员读取、预览与保存已上线结束版本工单实际日期。支持采用冻结来源、人工核实日期、未知。拒绝晚于上线日期的修正、逆序区间、核心需求汇总直改、跨企业访问、无权限和旧版本token。保存追加审计，保留原始version_closures.evidence。
- app/server.mjs：注册GET /api/versions/:id/history-time、POST /api/versions/:id/history-time/preview、POST /api/versions/:id/history-time/save。沿用CSRF与角色认证；这些接口直接返回结果，不调用异常刷新、同步、反馈或通知。
- app/public/version-lifecycle-ui.js：配置库→版本范围→完结版本→核对／修正实际时间；查看冻结事实和本地状态事件，填写原因和依据，预览周期影响，再确认保存。Escape关闭后恢复入口焦点。
- app/public/history-ui.js、app/public/shell.js、app/public/history.css：更新最终计划文字及时间线图例、人工修正来源、核心子单范围；历史页隐藏同步和反馈按钮。
- tests/history-time.test.mjs（新增）、tests/history.test.mjs、tests/history-fixtures.mjs：权限、原始快照保留、预览不写库、并发冲突、恢复来源、未知和截点边界。
- scripts/history-isolated-preview.mjs：最终计划样本与仅隔离环境的管理员登录。

## 持久化与回退

没有新增数据库迁移。复用audit_events追加history.actual_time.corrected事件，actor_id记录操作人，before_value保留原值，after_value记录版本、工单、各字段处理方式、有效日期和依据。原始结束证据、当前工单、状态事件均不覆盖。

撤回人工日期使用“采用结束时来源”，仍追加新审计。回退代码时旧版本忽略新增审计类型，无需删除任何历史事实。新增接口仅对管理员开放；历史查询仍只读。该功能不支持终止版本、版本实际上线日期修正或人工指定完成状态。

## 验证

完整回归：162项通过、0失败、0跳过。命令：

    $env:VIKINGPM_TEST_CONFIG='F:/VikingPM/security/integration-test.json'
    node --import file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs --test --test-concurrency=1 tests/*.test.mjs

隔离PostgreSQL证明：预览不写库，保存仅追加审计，冻结快照不变，查看者可读修正后的历史但不能写，跨企业和撤权被拒绝，旧token冲突，恢复来源不删除审计，CSRF校验生效。

浏览器以隔离持久化样本验证预览→保存→历史页周期变化；三层页面1440/1100/390px截图；修正弹窗1440/1100/390px；390px页面无横向溢出，甘特仅professional工单。Escape关闭恢复焦点。浏览器错误0。保存的工单属于隔离数据库，未保存真实工单修正。

原始证据目录：C:/Users/Administrator/Documents/Codex/2026-12-08/history-revision/。tests-full.txt、layout-checks.json、final-{overview,version,requirement}-{1440,1100,390}.png、correction-preview-1440.png、correction-preview-390.png、correction-1100.png。

## 修正版逐工单清单

recoverability-corrected.md及JSON包含全部32张工单及64条状态事件索引。181条本地动态中，正确的2026-12-04北京时间日终截点之后为0条。旧报告把截点提前一天，且错误换算了计划截止日期；旧报告已标记作废。

真实结束快照只读核查：测试2计划2026-11-26至2026-12-03、实际上线2026-12-04、自然日9、工作日7、晚于最终计划。缺少完整冻结状态事件的工单实际周期仍未知，未用现状或计划补算。

## 部署

沿用用户已明确授权的部署和重启。运行目录C:/Users/Administrator/.codex/worktrees/p01-p02-foundation-auth/project-manager，更新6个脚本文件并追加只读按钮隐藏CSS。原脚本逐文件备份与SHA-256见证据目录deployment-backup/manifest.json；CSS原文件另存history-before-readonly-controls.css。

应用重启后healthz=200/ready；静态模块200；历史查询及新修正接口匿名401。未迁移、未回填、未保存真实历史修正、未手动触发同步/反馈/通知。原有后台轮询按原配置运行。独立开发Worktree和正式运行目录均未提交。

回退：停止应用，将deployment-backup/app中的5个既有脚本覆盖回原位置，移除新增app/history-time.mjs（仅在确认路径后操作），将CSS备份还原为app/public/history.css，再启动应用。不删除audit_events或version_closures。

## 剩余限制

登录后的正式业务页面尚未浏览器复验，真实数据结果通过只读数据库与部署后模块计算核查；新修正流程只在隔离库保存验证。历史事件完整性缺口没有自动消除。管理员核实日期能修复可核实的时间字段和相应周期，但不能把未知状态自动改成完成，需求最终完成及按时率可能仍不可计算。
