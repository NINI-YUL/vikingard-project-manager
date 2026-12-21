# 继续第一批验收，再进入第二批

**2026-12-21 更新**：下文为历史记录。当前状态以开发记录首节为准。已恢复常规服务，273 项隔离测试通过，用户已确认超时未知与查看者权限。通知表有一名继承编辑权限的协作者尚未认定为可信维护人，保持发送关闭。仅授权提交、推送本批开发分支并创建草稿 PR，未授权合并、部署、修改钉钉权限或再次试发。

**2026-12-16 17:00 更新**：Viking-107940 本人单条试发、钉钉收件、自动回写及页面更新验收通过，见开发记录首节。已恢复常规 4310，发送和轮询关闭。两次单条授权均已用完。禁止重发或发布缺少回写节点的版本 5 草稿。旧 Viking-107931 仍待核对。

**2026-12-16 更新**：自动对账代码已部署并启动常规 4310，无需重复部署。正式发送和轮询仍关闭。详见开发记录 12 月 16 日首节。未授权再次试发，也未核实真实回写。

**2026-12-15 晚更新**：已获授权并完成钉钉工作流备份、字段新增和回写节点发布，勿重复发布。应用自动对账代码与隔离验证完成，尚未部署本次变更。以同目录 manual-feedback-notifications-20261214.md 首节为准。未授权新试发，不得重发旧通知。

**2026-12-15 17:57 补充，以此为准。** 经授权由用户在 4310 向本人试发 Viking-107931 一条。17:51:47 登记，17:51:49 接口受理。只读回查中转记录唯一且内容一致。同版本工作流在请求前 1 分钟至后 3 分钟内只有一次成功执行，列表未返回通知或中转记录标识，不能仅按时间关联。本地仍为 accepted，禁止重发。用户反馈完成收件及预填检查步骤。待核对原始发送节点日志，未登记 sent，未验证自动回执或已读。已停用临时入口，4310 恢复常规 main.mjs，发送关闭，健康检查通过。运行目录 app/trial-107931-*.mjs 为本机临时文件，不纳入交付，不再启动。此前 16:13 数据库收到停机请求，已恢复，原因未确定。

请继续 `NINI-YUL/vikingard-project-manager` 剩余工作。先完成第一批人工验收与真实链路授权核对，不把它写成已验收，再按依赖开展第二批“自动推送、自动读取反馈、提醒与恢复对账”。

工作区：C:\Users\Administrator\.codex\worktrees\manual-feedback-notifications\project-manager
分支：codex/manual-feedback-notifications-20261213
本轮核对的 origin/main 与 HEAD：b682b97a977bd2f27ce71597a649ad6b51eac870。
没有新提交、推送、合并；开始先重新核对 main 和 git status，保留全部本批未提交文件。

先读 AGENTS.md、docs/security/credential-handling.md、CONTEXT.md、开发计划第9节、Issue #34 最新正文与讨论，以及：
- docs/development/manual-feedback-notifications-20261214.md
- docs/development/manual-feedback-notifications-handoff-20261214.md
- docs/development/p07-notification-jobs-20261119.md
- docs/development/progress-feedback-drilldowns-20261211.md
视觉继续使用 backend-system-generator，以总原型V2及正式页面为准。

已开发并通过隔离技术验证：Notable 1.0 正式写表适配、单工单确认弹窗、管理员/所有者权限、现有采集资格复用、10分钟确认快照、持久发送声明、重复点击及并发防重、超时未知、中转查重及人工平台结果核对、异常审计、原有效反馈保留。生产配置默认未启用。不得把 accepted 写成 sent，不得自动重发 unknown。

特别限制：尚未确认应用令牌可调用的自动化执行历史API。当前中转表由程序查询；平台结果由管理员查看原始日志后登记，页面明确标记人工核对。自动平台结果读取、真实写表投递和收件人收到均未试发验证。资格复核基于最近成功同步的本地事实，未新增点击即全量TB读取。

未提交修改文件：
app/anomalies.mjs、app/main.mjs、app/notifications.mjs、app/progress-feedback.mjs、app/public/progress-feedback-ui.js、app/public/progress-feedback.css、app/server.mjs；
tests/anomalies.test.mjs、tests/p03-function-migration.test.mjs、tests/postgres.test.mjs。
新增文件：
app/manual-notifications.mjs、app/notification-provider.mjs、app/public/questionnaire-ui.js、migrations/017-manual-notifications.sql、scripts/manual-notifications-browser-check.cjs、tests/manual-notifications-fixture.mjs、tests/manual-notifications.test.mjs、tests/notification-provider.test.mjs，以及上述两份 manual-feedback-notifications 开发/交接文档。
本地未提交产物为 artifacts/manual-notifications/、artifacts/progress-feedback/；日志匹配 *.log 忽略规则，node_modules 为既有依赖 Junction。不全量暂存。

验证：VIKINGPM_TEST_CONFIG 指向 F:\VikingPM\security\integration-test.json，完整串行266项通过，0失败、0跳过；通知浏览器、既有进度反馈浏览器、P09 shell浏览器均通过。新通知检查使用真实隔离PostgreSQL+HTTP与模拟外部渠道，1440/768/390px截图在 artifacts/manual-notifications/。曾有既有TB历史优先级用例偶发失败，单测及最终完整回归通过，未修改其代码。

2026-12-15 已按授权完成本机备份、隔离恢复比对（39 表）、迁移 017、12 个文件定点部署和 4310 重启。另有未提交修改 scripts/application.mjs，初始化与迁移都为确认表授予 SELECT/INSERT/UPDATE，业务账号无 DELETE。保留运行目录原有路由顺序。备份目录 F:\VikingPM\backup-staging\manual-017-20261215。42 项针对性测试通过。http://127.0.0.1:4310/ 健康正常，登录开，未登录查询返回 401。当前反馈 1279 条指纹未变，原计划 2 planned、2 cancelled，手动确认 0。配置未启用通知，发送适配器拒绝 503。未验证登录后真实投递。
只读核对：推送钉钉收集表单 RUNNING，表有六个业务字段和创建时间。DWS workflow get 可读，版本匹配，发送人显示名未独立核实。history 可读，但所查列表没有中转记录 ID 或通知标识，不能用时间推断投递成功。未写真实表、未改自动化。
隔离验收入口 http://127.0.0.1:4321/demo：2026-12-14已核实200，只用虚构数据与模拟渠道，进程当时为114416。开始时重新核对状态。管理员、查看者、超时入口和停止清理按钮均在该页；停止只清理随机测试schema并关闭4321。不可把模拟结果当真实平台成功。
业务运行目录：C:\Users\Administrator\.codex\worktrees\p01-p02-foundation-auth\project-manager
旧开发目录：C:\Users\Administrator\.codex\worktrees\tb-sync-compact\project-manager
这些旧目录有历史修改，不得覆盖、重置或清理。

用户人工验收尚未确认。先按开发文档中的明确工单、账号和操作验收；失败继续修复。第二批调度须复用本批发送声明和防重；先明确自动平台回执契约，不能把人工核对模式写成自动回执已完成。

本次授权的备份、017 迁移、部署和重启已完成，禁止重复执行。继续只读检查与隔离验证。新部署、重启、外部写入、启用发送或修改钉钉自动化另获授权。真实试发先列发送人、接收人、版本、需求、工单、完整正文和数量。不得自动提交、推送或合并；不恢复“测试2”日期核查，不结束真实版本，不修改风险、采集时间和生命周期规则。
