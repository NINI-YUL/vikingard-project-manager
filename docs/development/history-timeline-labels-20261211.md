# 历史需求工单时间线标签

2026-12-11，按用户截图要求局部调整，尚未部署。

- app/public/history-ui.js：需求详情模块标题改为“计划 vs 实际 · 工单时间线”。
- app/public/shell.js：历史模式左上角改为“工单”；复用现有估算文案函数和时间线组件。timelineActualText增加可选historical参数，默认行为不变；历史实际行和实际条悬浮说明仅包含冻结实际起止日期及接口已计算的工作日周期，不显示完成或进行状态。部分日期缺失时明确未知，周期缺失为不可计算，不以计划、当前日期或0替代。
- app/public/history.css：恢复历史工单名下原有估／实标签，复用日常需求详情字号、颜色、18px行高和4px间距；固定名称列扩至248px，行最小高度76px，保留原时间条、节假日配色及横向滚动。
- tests/p09-shell.test.mjs：增加历史文本完整日期、北京跨日、单边缺失、全部未知、可信0值及默认实时文案回归。

未变更工单范围、排序、周期计算、计划完成取值、业务权限、接口、数据库或历史事实。原始工作单明细表头不在本次时间线文案调整内。

验证命令：

~~~powershell
node --import file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs --test tests/p09-shell.test.mjs tests/actual-time-engine.test.mjs
~~~

36/36通过，无跳过；两项脚本语法及git diff --check通过。

1440、1100、390px模块隔离浏览器使用真实renderHistoryPage与renderWorkTimeline，冻结接口样本，不调用真实接口；仅在隔离服务返回脚本中关闭自动应用启动。与同页日常需求详情组件计算样式比较，估／实字号、行高、颜色、间距相同。三种宽度无页面横溢出，日期格和计划条起点及宽度对齐；移动端时间线可键盘横向滚动。缺实际开始、缺实际结束、未排期保持可见，不绘制虚假条。Enter打开详情、关闭恢复焦点通过。JavaScript错误0。

证据目录：C:/Users/Administrator/Documents/Codex/2026-12-11/history-timeline-labels/。timeline-1440.png、timeline-1100.png、timeline-390.png、timeline-scroll-390.png、browser-checks.json、interaction-checks.json。时间线截图展示隔离样本，不代表真实历史数据完整性验收。已关闭隔离服务与浏览器。

本次未部署或重启，未提交、推送或合并。未进行真实登录验收或全项目回归。

## 已授权部署

验证时间：2026-12-11 18:50:01（北京时间）。用户明确授权后部署三个前端文件并用运行目录Run-Local.ps1重启应用。运行shell.js已有独立进度反馈功能改动，本次仅替换五处时间线相关片段，并验证反向替换可逐字恢复原运行脚本，保留其他行为。history-ui.js和history.css部署前与开发前原件一致。其余48个app文件哈希不变。

healthz为ready，首页及三个资源HTTP 200；返回资源及运行文件SHA256与部署副本一致，Cache-Control为no-store。无数据库迁移、历史回填、版本生命周期操作、提交或推送。

备份、部署副本、manifest.json、verification.json：C:\Users\Administrator\Documents\Codex\2026-12-11\history-timeline-labels\deployment-2026-12-11T10-48-55-128Z。回退前核对运行文件仍匹配afterSha256，停止应用，将before/下三个文件共同恢复至运行目录，再启动并核验服务及资源。无需数据库回退。部署后未使用真实登录会话逐项验收。
