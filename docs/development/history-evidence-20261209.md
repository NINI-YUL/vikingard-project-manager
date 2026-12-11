# 旧状态历史接入与结束管理闭环修复

日期：2026-12-09（北京时间）。用户授权先接入旧状态历史，并要求后续正常结束版本无需逐版兼容。

## 根因与处理

日常管理旧同步路径通过source-history.persistHistory保存source_activities并在work_items.history_status标记visible_read。旧版结束管理保留工单快照、映射和日历，但未把活动事件复制到version_closures.evidence；历史接口仅接受新版snapshot.statusEvents和tb_sync_jobs覆盖证明，因此忽略了旧路径已有证据。

此外，原历史接口要求历史读取开始时间晚于实际上线日23:59:59.999。这会排除上线当日就结束管理的正常记录。修复采用结束时冻结的最近事实观察和已读取标记，不伪称观察时间覆盖至当日日终。界面注明同日不能判断真实上线时分先后，并展示状态观察时间。

## 读取及冻结规则

- 新增app/history-evidence.mjs，结束保存与旧记录读取共用事件筛选。
- 旧格式没有historySchema时，按冻结source_project_id、工单ID读取本地留存事件。读取只发生在原有企业与权限校验之后。
- 事件必须在结束前入库，发生时间及来源修订时间均不得晚于对应工单冻结观察时间。历史任务可以在当前事实读取之后补读较早事件，只要结束前已保存；不能将结束后新增、补录或修订事件自动纳入原事实。
- PostgreSQL微秒按Node快照保存的毫秒精度比较，避免同一同步事务保存的事件被毫秒截断错误排除。
- 冻结的visible_read、source_presence、状态ID、观察时间必须匹配；事件链必须连续，最后状态必须与冻结快照一致。状态与完成日期无需借用当前数据。
- 新结束记录historySchema=2，自动冻结statusEvents和逐工单historyProofs。若存在新版同步任务覆盖记录，则同时要求任务完成、当前数据完成且stamp匹配；不允许失败或尚未读取任务冒充完整历史。
- 保留schema1读取兼容路径；旧证据JSON不回填、不改写、不删除。
- 复用timing与冻结状态映射、工作日历。缺少实际开始事件仍未知，不使用计划日期补造。
- app/history-time.mjs同时采用兼容读取，管理员预览和历史页计算保持一致。

## 用户可见结果

测试2通过已部署读取模块只读核查：核心需求完成情况由未知恢复为已完成；实际完成为北京时间2026-12-04 15:59:52.659。10张核心专业子单中8张有可还原实际开始、10张有实际结束。

仍缺：UI图标108006、美术108005实际开始；两张测试工单108013、108002实际开始；需求总单没有计划截止。需求周期当前采用全部后代工单包络，其他辅助、缺陷、验收中还有缺少开始的对象。页面“计划、更正与来源”列出具体缺失工单，接口返回unavailable字段。

这些是真实事实缺口，不能靠兼容读取补造。无需再进行数据库兼容操作；如需补充日期，沿用配置库的管理员核对／修正实际时间流程。

## 修改文件

- app/history-evidence.mjs（新增）：共用事件读取与旧证据适配。
- app/history.mjs：兼容事件、冻结观察证明、连续性校验、完成事实与周期、具体不可计算原因。
- app/version-lifecycle.mjs：schema2自动冻结及新旧同步路径兼容。
- app/history-time.mjs：修正预览使用相同历史读取。
- app/public/history-ui.js：事件来源、状态观察时间、具体缺失对象说明；既有布局保留。
- tests/history-evidence.test.mjs（新增）：真实隔离数据库的旧记录与正常结束闭环。
- tests/version-lifecycle.test.mjs：schema2与事件时间边界验证。

## 验证

完整测试命令：

    $env:VIKINGPM_TEST_CONFIG='F:/VikingPM/security/integration-test.json'
    node --import file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs --test --test-concurrency=1 tests/*.test.mjs

结果见C:/Users/Administrator/Documents/Codex/2026-12-09/history-evidence/tests-full.txt。

新增隔离集成覆盖：旧结束证据不变但可读；事件在当前快照后、结束前读取仍可用；结束后状态重开、同一事件修订、当前版本名称/日历更改均不改写结果；跨企业拒绝；日常全量同步→当天正常结束→历史查询无需人工注入事件或覆盖记录；新记录自动包含6条事件、3项证明，开发/测试周期可计算。单测覆盖状态链缺口、冻结身份不匹配、未来观察不可用。

浏览器隔离验证1440/1100/390px，需求证据说明与缺失对象可达，无页面级横向溢出，JavaScript错误0。截图为requirement-{1440,1100,390}.png，布局数据layouts.json，均位于证据目录。截图使用隔离样本，不是业务数据验收。

## 部署、回退与边界

沿用用户已授权部署和重启。运行目录C:/Users/Administrator/.codex/worktrees/p01-p02-foundation-auth/project-manager，5个运行文件原件备份于证据目录deployment-backup，manifest.json记录新旧SHA-256。

无需数据库迁移，未回填旧结束证据，未修改真实工单/状态/日历，未手工触发来源同步、反馈采集或通知；原有轮询随正常服务启动恢复。未提交、推送、合并。

回退：停止应用，按manifest还原4个原文件并仅移除新增app/history-evidence.mjs，再启动检查healthz。不得删除version_closures或source_activities。

## 后续验收标准

新版本不需要逐版做技术兼容：正常同步读取成功后，结束操作自动冻结事件与证明。若上游本身无开始事件、读取失败、映射未配置或需求没有计划，应列明具体缺口；这种业务事实缺失仍可能需要人工核实，不承诺所有指标必定有数值。

没有在真实版本执行结束操作来验证新格式；此闭环已在隔离数据库验证。正式登录后的浏览器页面尚未复验，真实结果通过只读数据模块核查。不能把结束时观察说成上线日结束之后的完整观察。
