# 历史需求计划完成时间纳入测试与验收

日期：2026-12-10。用户明确确认：总单缺少计划时，计划完成时间的回退汇总要包含测试任务和验收总单，并授权修改后部署。此确认替代此前“只汇总核心专业子单，不含测试、验收”的规则。

## 实现与边界

- app/history.mjs：需求总单冻结的计划截止仍优先。缺少总单日期时，汇总核心专业子单、当前需求直属测试任务、直属验收总单的冻结计划截止，按北京时间日期取最晚值。
- 至少存在核心专业子单，且参与汇总的每张工单日期有效时才给出结果。任一日期缺失或无效时保持未知，不使用其他版本或当前实时数据补齐。
- 分类和直属关系复用 objectKind、parentSourceTaskId、sourceTaskId。不计入测试下缺陷、验收下优化子任务、辅助任务及其他需求的工单。
- 来源文案改为“由开发、测试及验收计划汇总（结束时冻结的最晚计划完成时间）”；缺失提示同步更新。
- 需求详情、版本需求列表、时间线计划完成标记及核心需求按时完成率沿用同一个 plannedDueAt，因此按时/延期判断会随新计划口径更新。实际完成事实、实际周期、开发与测试阶段周期、工单时间线行范围和历史明细集合不变。
- 不改写结束快照或数据库记录，仅改变冻结数据的只读汇总方式。

本轮同时部署上一轮已确认的截图文案：删除历史查询副标题和用途说明，需求副标题仅显示“数据截至 YYYY-MM-DD”，删除“实际起点”“验收另列”“（甘特）”，将“较基线”改成“较计划”。相关文件为 app/public/history-ui.js 和 app/public/shell.js。

## 验证

专项命令：

~~~powershell
$env:VIKINGPM_TEST_CONFIG='F:/VikingPM/security/integration-test.json'
node --import file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs --test tests/history.test.mjs tests/history-workitems.test.mjs tests/history-time.test.mjs
~~~

26/26 通过，无跳过。新增或调整测试覆盖总单优先、开发测试验收最晚日期、多测试及多验收、子缺陷和验收子任务与辅助工单排除、缺失或非法日期保持未知、北京时间跨日转换、按时指标更新、快照未变。语法检查和 git diff --check 通过。

隔离页面样本：总单计划为空，测试计划 2026-05-15，验收计划 2026-05-16。需求详情和版本需求行均显示计划 05-16，实际完成 05-16，结果按时，来源文案正确。1440、1100、390px 均无页面级横向溢出，浏览器错误 0。

证据目录：C:/Users/Administrator/Documents/Codex/2026-12-10/history-delivery-plan/。截图 plan-1440.jpg、plan-1100.jpg、plan-390.jpg，浏览器断言 browser-checks.json。以上均为隔离数据，不代表对真实版本逐项核验。

## 已授权部署

部署验证时间：2026-12-10T18:09:08.5143600+08:00。运行目录 C:/Users/Administrator/.codex/worktrees/p01-p02-foundation-auth/project-manager。

备份后部署三个运行文件：app/history.mjs、app/public/history-ui.js、app/public/shell.js。运行目录 shell.js 存在行动中心的独立改动，因此以运行目录原件为基础只替换历史查询 setTitle 的副标题，保留其余改动；没有用开发目录整份 shell.js 覆盖。

通过 Run-Local.ps1 停止并启动应用。停止后的第一次端口读取短暂仍显示监听，核对后确认端口已释放，再完成复制和启动。最终 healthz=ready，登录仍启用。两个前端资源 HTTP 200、Cache-Control=no-store，HTTP SHA256 与部署清单一致；三个运行文件哈希一致；其余 45 个应用文件哈希未变。

备份与回退清单：证据目录 deployment-backup/manifest.json、verification.json、unchanged-files.json，app/ 为三个旧文件，staged/ 为实际部署文件。回退时先确认运行文件仍匹配 newHash，再停止应用并恢复对应旧文件、启动、检查健康状态，避免覆盖后续修改。

没有接口或数据库结构变化，无迁移，无真实历史回填或版本生命周期操作。未提交、推送、合并。隔离预览已停止，测试 schema 已清理。

尚未执行项目全量回归或真实登录会话下逐需求验收。真实快照缺少相关计划日期时仍显示未知。
