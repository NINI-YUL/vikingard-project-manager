# 历史实际时间工单下拉筛选

2026-12-09。用户确认：在原“工单”下拉框内直接输入筛选，不另设筛选框。本记录以本节描述的最终实现为准。

## 最终改动

- `app/public/version-lifecycle-ui.js`：原工单选择位置改为可编辑组合框，移除独立搜索框。复用已有关键词匹配函数，匹配冻结工单的编号、来源 ID、标题、职能、类型及所属核心需求名称；多个关键词须全部匹配，忽略大小写。
- 选项中保留编号、标题及所属需求；匹配数和无结果提示放在下拉浮层内。输入中的候选文本不作为工单 ID，须点击或按 Enter 确认选项。
- 输入或切换工单立即使旧预览失效；未选择有效工单时禁用预览和保存。方向键连续移动选项，Enter 确认，Tab 关闭选项，Escape 先关闭选项、再次按下关闭弹窗并恢复入口焦点。使用文本输入避免浏览器搜索框把 Escape 作为清空操作。
- `app/public/shell.css`：仅增加配置库实际时间弹窗内的组合框样式，复用 V2 控件颜色、边界和圆角。
- 前一轮 `app/history-time.mjs` 已补充只读 `requirementTitle`，来源为冻结需求与子单关系。本轮没有后端或数据库契约变动。

## 验证

- `node --check app/public/version-lifecycle-ui.js` 和 `git diff --check` 通过。
- `VIKINGPM_TEST_CONFIG` 指向隔离测试配置，执行 `node --import file:///C:/Users/Administrator/Documents/Codex/2026-12-07/history-query/runtime.mjs --test tests/history-time.test.mjs`：3/3 通过，包括 PostgreSQL 权限、审计、预览及冻结事实保护集成测试。
- 隔离浏览器用实际 DOM 控件执行断言：单一输入字段、多关键词匹配、鼠标选项选择、连续上下键、Enter、下拉按钮重开、清空、无结果禁用、旧预览失效、Tab、Escape 和关闭后焦点恢复均通过。
- 1440、1100、390px 下拉完整可见，浮层未越出视口或弹窗；页面无意外横向溢出；浏览器 JavaScript 错误 0。
- 仅对隔离数据进行预览；没有点击保存修正。隔离预览已停止，所属测试 schema 已清理。

证据目录：`C:/Users/Administrator/Documents/Codex/2026-12-09/history-item-combobox/`。

- `browser-checks.json`：交互断言及三种视口的布局检查结果。
- `combobox-1440.png`、`combobox-1100.png`、`combobox-390.png`：对应视口截图。
- `combobox-no-result-390.png`：移动端无结果状态。

## 部署与回退

沿用本会话已获授权的部署范围，更新运行目录 `C:/Users/Administrator/.codex/worktrees/p01-p02-foundation-auth/project-manager`：

- 工单选择脚本在核对部署前 SHA256 与上轮部署清单一致后替换。
- 运行目录有其他同步进度样式修改。本次只插入组合框样式，已逐字节确认移除本次样式后与部署前 CSS 完全一致，保留所有无关修改。
- 两个静态资源 HTTP 200，响应 SHA256 与运行文件一致；`Cache-Control: no-store`；`/healthz` 返回 `ready`。
- 静态资源按请求读取，因此未重启服务。无需数据库迁移，也未执行真实日期修正、历史回填或版本生命周期操作。
- 部署前原件及 SHA256 清单位于证据目录的 `deployment-backup/`。本次 UI 回退可恢复原脚本；CSS 回退仅移除本次插入的 `lifecycle-combobox` 样式。如果运行文件之后又有变更，先核对，勿整文件覆盖。

未提交、推送或合并。未重复全量回归；正式登录身份下的页面交互尚未复验。隔离测试不代表真实历史数据完整性已验证。


## 预览影响自动定位

2026-12-09。用户验收反馈：点击预览后还需向下滚动才看到结果。

`app/public/version-lifecycle-ui.js` 在预览成功且响应仍对应当前修正草稿后，把焦点移至“修正影响预览”区域，并仅滚动弹窗的 `.lifecycle-scroll` 内容，使结果可见。不滚动背景页面，不触发保存。

隔离浏览器先复现旧问题：390px 下预览标题顶部 741.38px，内容可视区域下边界 741.40px，标题正文被裁切。修正后 1440、1100、390px 均断言标题完整位于内容可视区域、未被操作栏遮挡、结果区获得焦点、背景页面滚动位置保持不变。浏览器错误 0。专项 `tests/history-time.test.mjs` 3/3 通过，语法及差异检查通过。未新增低价值的实现镜像单元测试，也未重复全量回归。

证据：`C:/Users/Administrator/Documents/Codex/2026-12-09/history-preview-focus/`，包含 `browser-checks.json` 和 `preview-1440.png`、`preview-1100.png`、`preview-390.png`。隔离数据仅预览，没有保存修正；隔离服务与 schema 已清理。

运行脚本已在核对上一轮 SHA256 后更新，原件及新旧哈希保存在本次证据目录 `deployment-backup/`。HTTP 200，响应哈希与脚本一致，服务 `ready`。无需重启、迁移或真实数据操作。正式登录会话下未复验。未提交、推送或合并。
