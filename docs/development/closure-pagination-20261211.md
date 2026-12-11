# 配置库完结版本分页与筛选

日期：2026-12-11。用户确认搜索 TB 版本名称和来源项目名称；按实际上线日期使用开始、结束日期范围，并以“全部时间”清除日期条件。实现仅调整配置库版本范围的完结版本模块。本轮尚未部署。

## 行为

- 标题行右侧增加版本/项目搜索框、实际上线开始与结束日期、“全部时间”按钮。窄屏自然换行，保留全部条件。
- 模块右下角显示总条数、当前页/总页数、每页20/50条选择，以及上一页/下一页。默认20条；首页、末页禁用对应按钮。
- 搜索与日期条件组合生效，条件变化回到第1页。每页条数变化也回到第1页，翻页保留搜索和日期。操作后的模块刷新保留本次页面状态；整页刷新重新使用默认值。
- 搜索去首尾空格、不区分大小写，匹配名称中的字面内容；百分号和下划线不作为通配符。版本列同时显示来源项目名称，便于理解项目搜索结果。
- 日期范围包含首尾两天，支持只填一端。不使用结束确认时间代替实际上线日期。未上线终止版本无实际上线日期，在有日期条件时不匹配，在全部时间下仍可展示。
- 沿用原有结束确认时间倒序，再按稳定版本ID倒序，确保相同确认时间的分页顺序稳定。请求页超过筛选后的末页时，服务端回到有效末页。
- 搜索250ms延迟提交，Enter可立即提交；保留中文输入组合过程。晚返回的旧请求不会覆盖新条件。
- 加载、无结果、读取失败与重试分别展示；错误不伪装为空数据。开始晚于结束时明确提示。
- 原五列表格、历史留档调整、修正计划/实际时间、活跃版本及停止纳入记录保持。翻页后表格获得可见键盘焦点，原弹窗关闭后焦点恢复正常。

## 接口与权限

复用 GET /api/version-lifecycle，新增查询参数：search（最长200字）、releaseFrom、releaseTo（YYYY-MM-DD）、page（正整数，最高1000000）、pageSize（20或50，默认20）。

返回保留 closures 和 events；closures 改为当前页，增加 project_name。新增分页信息示例：

~~~json
{"pagination":{"page":1,"pageSize":20,"total":63,"totalPages":4}}
~~~

计数和当前页读取在同一个 REPEATABLE READ READ ONLY 事务中执行，确保同次响应的总数与列表一致。SQL使用绑定参数，不拼接搜索或日期。HTTP企业范围固定来自应用授权配置，沿用当前查看权限校验；停止/恢复记录不受完结版本的搜索或日期条件裁剪。

无新增接口、数据库字段、迁移或回填。没有修改生命周期事实、结束快照、历史统计、审计或当前TB数据。前后端应一起部署：新版界面依赖 pagination 返回字段；接口不再返回无界的完结版本全集。

## 本轮文件

- app/version-lifecycle.mjs：参数校验、只读计数/分页、版本与项目字面搜索、实际日期筛选、企业范围。
- app/server.mjs：传入已授权企业及查询条件。
- app/public/version-lifecycle-ui.js：持久保留当前模块控件、局部加载、请求防过期、分页和原行操作。
- app/public/shell.css：仅 closure-browser 相关布局和窄屏样式，复用当前V2表格、按钮、输入框视觉。
- tests/closure-pagination.test.mjs：新增参数、PostgreSQL、HTTP和只读权限验证。
- 本记录。

已有和无关改动均保留，正式原型文件未修改。

## 验证

~~~powershell
$env:VIKINGPM_TEST_CONFIG='F:/VikingPM/security/integration-test.json'
node --import file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs --test tests/closure-pagination.test.mjs tests/version-lifecycle.test.mjs tests/history-time.test.mjs tests/history.test.mjs tests/history-workitems.test.mjs tests/history-evidence.test.mjs
~~~

34/34通过，无跳过。覆盖默认20条、50条、末页、页码回退、稳定顺序无重复、版本/项目大小写搜索、字面百分号/下划线、SQL特殊输入、包含首尾与单边日期、终止版本无日期、空结果、非法参数、企业隔离、权限撤销、HTTP参数映射、结束快照不变，及既有生命周期、历史和计划/实际时间修正回归。相关语法与 git diff --check 通过。

首次浏览器加载发现配置模块先在未挂载的容器渲染；已保留该初始化方式，仅以请求代次保护完整刷新，避免首次加载被错误跳过。

浏览器使用63条隔离记录，验证：20条/50条及跨页无重复；50条的末页13条；搜索和日期重置第1页；范围2026-11-30至2026-12-02准确返回3条；无结果和读取失败重试；迟到请求不覆盖新结果；修正入口Enter可开、关闭恢复焦点。浏览器JavaScript错误0。1440、1100、390px无页面横向溢出，窄屏表格在自身容器横向滚动。正常桌面筛选位于标题右侧，较窄宽度自然换行；分页右对齐。

证据绝对目录：C:/Users/Administrator/Documents/Codex/2026-12-11/closure-pagination/。

- filters-1440.jpg、filters-1100.jpg、filters-390.jpg：标题筛选。
- pagination-1440.jpg、pagination-1100.jpg、pagination-390.jpg：右下角分页。
- table-scroll-390.jpg、no-results-390.jpg：移动端滚动与无结果。
- browser-checks.json、data-protection-checks.json：浏览器与数据保护断言。
- before/：本轮修改前源文件。

截图使用隔离样本，不代表真实版本数据。验收后63条结束事实与读取前逐字段相同；已停止本任务预览、删除本任务隔离schema，未操作业务库。

## 状态与限制

功能与隔离验收完成，尚未部署或重启业务应用，未提交、推送或合并。未执行项目全量回归或真实登录会话验收。当前分页状态保存在本次配置页面会话内，整页刷新后恢复默认20条及全部条件。保留原停止/恢复记录的既有加载方式，本轮未为该独立模块增加分页。未来若数据达到需要全文检索或索引优化的量级，应依据实际查询耗时优化，当前没有新增无依据的数据库索引。


## 已授权部署补记

用户于2026-12-11明确授权部署。部署后验证时间：2026-12-11 13:37:10（北京时间）。

- 运行目录：C:/Users/Administrator/.codex/worktrees/p01-p02-foundation-auth/project-manager。
- 仅替换 app/version-lifecycle.mjs、app/server.mjs、app/public/version-lifecycle-ui.js、app/public/shell.css。前三项部署前与本轮开发前原件一致；CSS保留运行目录已有行动中心及同步进度改动，仅追加本轮完结版本分页样式。
- 使用运行目录 scripts/Run-Local.ps1 停止及启动应用。未重启数据库。
- /healthz HTTP 200且status=ready，首页HTTP 200；前端脚本及CSS的响应SHA256与部署副本相同，Cache-Control为no-store。匿名历史生命周期接口返回401。
- 四个运行文件哈希均匹配；其余44个app文件哈希保持。未迁移、回填或执行版本生命周期变更，未提交、推送或合并。
- 备份与部署副本：C:\Users\Administrator\Documents\Codex\2026-12-11\closure-pagination\deployment-backup。manifest.json记录部署前后哈希；verification.json记录部署验证；unchanged-files.json记录其余应用文件。
- 回退方式：先停止应用，按manifest.json将备份app/下四个文件一起恢复至运行目录，再启动应用，复查healthz及资源哈希。后端分页响应和前端分页界面必须一起回退；不需要数据库回退。恢复前先核对运行文件是否仍与本次afterSha256一致，保留部署后的其他改动。

部署前34/34专项及相关回归已通过，1440、1100、390px隔离界面已验证。本轮部署后没有用真实登录会话逐项操作筛选、分页或版本按钮；上线验证限于服务、资源、文件一致性和匿名权限边界。


## 完结版本编辑列调整（尚未部署）

用户于2026-12-11要求将修正时间入口移至独立“编辑”列。仅调整 app/public/version-lifecycle-ui.js 的完结版本表格：在原五列后新增“编辑”，移动既有“修正计划/实际时间”按钮；保留原可编辑权限及已上线条件，其余行显示“—”。原留存处理中的事实、原因与确认时间不变。

原因读取 version_closures.evidence.reason，来自结束管理提交的原因或确认依据；确认时间读取 version_closures.closed_at，由保存结束记录时的数据库时钟生成，页面按北京时间显示。该时间与单独填写的实际上线日期含义不同。

模块隔离浏览器验证：1440、1100、390px均无页面横向溢出，移动端表格在自身容器滚动；编辑按钮只在第六列，Enter可打开既有弹窗，关闭恢复焦点；只读模式无编辑按钮；空状态colspan=6；JavaScript错误0。使用隔离模拟返回，仅验证界面，不代表真实数据或后端权限重新验收。证据：C:/Users/Administrator/Documents/Codex/2026-12-11/closure-edit-column/。本次未修改接口、数据库或真实运行文件，未部署、重启或提交。

## 确认完结时间独立列（尚未部署）

同轮追加确认：将留存处理中的“确认时间”移为独立“确认完结时间”列，置于留存处理之后、编辑之前。沿用 version_closures.closed_at 和现有北京时间格式化函数；未修改数据含义、排序、接口或数据库。留存处理继续保留事项及原因。

当前七列为：TB 版本、结束结果、实际上线时间、历史统计、留存处理、确认完结时间、编辑。1440、1100、390px模块隔离浏览器验证通过：时间落在第六列、编辑入口位于第七列、留存处理中无重复时间、无页面横向溢出、空状态colspan=7、JavaScript错误0。证据：C:/Users/Administrator/Documents/Codex/2026-12-11/closure-confirmation-column/。本次为模拟返回的界面检查，未操作真实数据，尚未部署。


## 确认完结时间与编辑列已授权部署

验证时间：2026-12-11 14:43:15（北京时间）。用户明确授权后，仅部署 app/public/version-lifecycle-ui.js 并使用运行目录 Run-Local.ps1 重启应用。部署前逐项验证仅含已确认的两项列调整；其他47个app文件哈希未变。healthz为ready、首页及脚本HTTP 200，返回脚本哈希与部署副本一致，Cache-Control为no-store。未操作数据库、历史事实或版本生命周期，未提交或推送。

备份、部署副本、manifest.json及verification.json：C:/Users/Administrator/Documents/Codex/2026-12-11/closure-confirmation-column/deployment-2026-12-11T06-39-05-938Z。回退时先核对运行文件哈希仍等于manifest中的afterSha256，停止应用，将version-lifecycle-ui.before.js恢复到运行目录app/public/version-lifecycle-ui.js，再启动并检查healthz和脚本哈希。无需数据库回退。

部署前模块隔离验证覆盖1440、1100、390px、七列内容和空状态；部署后未使用真实登录会话逐项验收。
