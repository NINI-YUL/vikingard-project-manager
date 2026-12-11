# 原始工作单明细：直属范围与子单数量

日期：2026-12-10。范围仅为历史查询需求详情的原始工作单明细。本轮未部署、未重启、未提交、未推送、未合并，未操作真实历史数据。

## 基线与视觉依据

工作区 HEAD：23ee948909f76da153b4ec43889d58c9196c7b3b，分支 codex/history-query-20261207。保留工作区此前所有修改。

按用户指定提交 bb6dc40，用 git archive 将完整总原型 V2 导出到外部证据目录 baseline-bb6dc40，实际运行并进入需求历史详情。正式原型文件未修改。本次用户确认的直属统计口径优先于原型模拟脚本的后代统计。

## 本轮文件

- app/history-workitems.mjs：新增独立只读展示模型，统计直属子单、判定可信范围、筛选和排序直属明细。
- app/history.mjs：每个历史需求增加 workItemDetails；原完整 items 集合及所有原有计算保持不变。
- app/public/history-ui.js：标题、紧凑数量、直属表格、空状态及未知原因。
- app/public/history.css：仅历史明细模块的标题、摘要及窄屏样式。
- tests/history-workitems.test.mjs：新增七项专项测试。
- tests/history-fixtures.mjs：隔离样本补充冻结分类字段和成功同步状态。
- tests/history.test.mjs：隔离数据库读取及权限测试增加新返回字段断言。
- docs/development/history-workitems-20261210.md：本交付记录。

## 字段和只读契约

沿用 GET /api/history/versions/:versionId/requirements/:requirementId 及现有权限校验；未新增路由。历史需求增加兼容字段 workItemDetails：

```json
{
  "directIds": ["stable-work-item-id"],
  "directComplete": true,
  "directReasons": [],
  "acceptance": {"count": 2, "reasons": []},
  "defects": {"count": 3, "reasons": []}
}
```

冻结源字段为 id、source_task_id、parent_source_task_id、type_name、category、function_name、planned_start_at、visible_key、source_presence 和 manual_deletion。直接复用 objectKind 分类、function-catalog 的 functions 顺序、现有北京时间日期函数；不根据标题猜测。

先查核心需求直属验收总单与测试单，再分别统计总单直属子任务与直属缺陷。按稳定 ID 去重；所有完成状态均计数。同类总单汇总，不计孙级和更深层。

完整性依据为冻结 items 数组、version.last_status=succeeded、有效 last_success_at、根需求身份和来源范围，以及父子关系可达、无缺失和循环。相关来源不可读、分类依据缺失、标识冲突时，受影响的统计返回 count=null 并给出原因。两项独立判定。无法归属的孤儿或循环保守标为范围未知。只有完整确认没有匹配工单时返回 0。旧快照缺少这些依据时保持未知，不补写真实数据。

明细仅使用 parent_source_task_id 等于当前需求 source_task_id 的工单。分组为核心专业、辅助、测试、验收、其他。核心专业按现有职能目录；同职能及其他组按冻结计划开始的北京时间日期、编号数字排序、稳定 ID。无效和缺失日期放所属组末尾，未识别职能放核心专业组末尾。排序只处理新数组，不改变共享集合。

保留六列、原日期和时长展示、工单历史详情及键盘行为。没有数据库字段、迁移、回填或外部同步变化，无数据库回退步骤。代码回退应按本轮差异撤销，避免覆盖此前修改；外部 before 目录保存本轮修改前原件。

## 功能验证

```powershell
$env:VIKINGPM_TEST_CONFIG='F:/VikingPM/security/integration-test.json'
node --import file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs --test tests/history-workitems.test.mjs tests/history.test.mjs tests/history-time.test.mjs
```

结果：25/25 通过，无跳过。覆盖多总单、直属与深层、去重、不同状态、范围隔离、零和未知、独立未知、关系与标识异常、职能日期编号稳定排序、输入未变、只读权限和冻结结果保护。语法检查及 git diff --check 通过。

外部 regression-check.mjs 比较修改前后六个隔离版本：除新增 workItemDetails 外所有原字段一致，总览指标一致，快照输入未变。未运行全量项目测试。

## 浏览器和视觉验证

1440、1100、390px，100% 缩放，原型与隔离实现使用相应内容长度及 2 验收、3 缺陷、10 直属工单样本。

- 桌面数量标签 12px/#687185，数值 14px/600/#344054；390px 为 11px 和 13px，符合原型计算样式。
- 三视口均无页面级横向溢出；390px 数量换到标题下方，六列保留。
- 390px 表格自身滚动：可见宽 300px，内容宽 730px，键盘横移到 scrollLeft=120。
- Enter 打开工单历史详情，Escape 关闭并恢复原按钮焦点。
- 确认零、验收未知但缺陷仍为 3、空直属明细状态通过。未知原因可见。
- 浏览器 JavaScript 错误 0。

预期差异：明细按用户确认的现有职能目录排序；沿用正式项目现有日期及“延期 N”展示，不改成原型演示的“+N”。上方时间线和其既有颜色未调整。本轮不对整个需求详情与原型的既有差异做重新设计。

证据目录绝对路径：C:/Users/Administrator/Documents/Codex/2026-12-10/history-workitems/

| 视口 | 原型 | 实现 |
| --- | --- | --- |
| 1440 | prototype-1440.png | implementation-1440.png |
| 1100 | prototype-1100.png | implementation-1100.png |
| 390 | prototype-390.png | implementation-390.png |

其余证据：implementation-scroll-390.png、zero-390.png、unknown-390.png、empty-390.png、browser-checks.json、browser-state-checks.json、regression-checks.json。以上文件均在证据目录，未放入仓库。

## 清理与限制

已停止经进程命令行核对的本任务隔离预览服务，删除本任务测试数据库 schema；清理回执为“本任务隔离 schema 剩余：0；未操作业务库”。未停止真实 4310 服务。

无已知未完成的本轮功能。尚未部署，未在真实登录会话中逐需求验收，也未跑项目全量回归。历史快照缺少成功同步、类型或关系依据时仍显示未知；本轮不改变或修补真实历史事实。

## 已授权部署补记（2026-12-10 17:46，北京时间）

用户在隔离验收交付后明确同意部署。本节更新前文“尚未部署”的交付时状态。

运行目录：C:/Users/Administrator/.codex/worktrees/p01-p02-foundation-auth/project-manager。

部署前确认 history.mjs、history-ui.js、history.css 与本轮修改前原件哈希一致；新增 history-workitems.mjs 尚不存在。四个共享依赖仅换行符差异，规范化后内容一致。备份原件和缺省文件状态后，只部署上述四个运行文件。测试、截图、临时脚本、node_modules 均未带入运行目录。

通过运行目录 scripts/Run-Local.ps1 停止并启动应用。最初停止后的包装检查误读继承的 LASTEXITCODE，导致该步提前结束；随后核对 4310 已无监听，完成复制并启动。启动后短暂尚未监听，通过有限次健康检查确认 ready；当前服务正常。未重启数据库。

验证：

- /healthz 返回 ready，登录仍启用；入口 HTTP 200。
- history-ui.js、history.css 均 HTTP 200，Cache-Control=no-store，HTTP 内容 SHA256 与验收源码一致。
- 四个部署文件的运行目录 SHA256 均与验收源码一致。
- 另外 44 个应用文件与部署前哈希一致，保留运行目录已有及无关修改。
- git diff --check 通过。部署未改源码，无需重复此前已通过的 25 项专项测试。

备份、部署清单和验证结果：C:/Users/Administrator/Documents/Codex/2026-12-10/history-workitems/deployment-backup/，包括 manifest.json、verification.json、unchanged-files.json 和三个旧文件。

无需数据库迁移。未执行真实历史回填、版本生命周期操作，未提交、推送或合并。应用按既有配置启动，本轮没有手动触发同步、采集或通知。

如需回退：先确认运行文件仍匹配 manifest.json 的 newHash，避免覆盖后续改动；停止应用后恢复三个旧文件，移除本次新增且原先不存在的 app/history-workitems.mjs，再启动并验证健康状态。回退不涉及数据库。

部署后未在真实登录会话中逐需求验收。浏览器页面需刷新后获取新模块；历史快照缺少完整性依据时继续显示未知。
