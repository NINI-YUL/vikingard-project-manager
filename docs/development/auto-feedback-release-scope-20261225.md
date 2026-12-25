# 第二批提交文件范围

记录日期为 2026-12-25。开发分支为 codex/auto-feedback-20261221，整理前 HEAD 为 629db42。现有草稿 PR 为 #40，基线 origin/main 为 b1d35a3。已有第二批首个提交保留，本清单只列该提交之后的修改。用户已明确授权按本清单提交、推送和更新草稿 PR，未授权合并。

本清单包含 20 个已跟踪修改文件和 11 个新增文件。提交时使用明确路径逐项暂存，不使用整目录或全量暂存。正式运行目录和其他工作区的历史修改不纳入本清单。

## 已跟踪修改

- `CONTEXT.md`
- `app/collection-escalation.mjs`
- `app/collection-rounds.mjs`
- `app/collection-worker.mjs`
- `app/main.mjs`
- `app/manual-notifications.mjs`
- `app/notification-provider.mjs`
- `app/progress-feedback.mjs`
- `app/public/index.html`
- `app/public/questionnaire-ui.js`
- `app/public/shell.css`
- `app/public/shell.js`
- `app/server.mjs`
- `docs/development/auto-feedback-collection-20261221.md`
- `scripts/collection-demo.mjs`
- `scripts/manual-notifications-browser-check.cjs`
- `tests/anomalies.test.mjs`
- `tests/collection-worker.test.mjs`
- `tests/p03-function-migration.test.mjs`
- `tests/postgres.test.mjs`

## 新增文件

- `app/collection-report.mjs`
- `app/public/collection-ui.js`
- `app/public/collection.css`
- `docs/development/admin-summary-channel-preparation-20261223.md`
- `docs/development/auto-feedback-closeout-20261225.md`
- `docs/development/auto-feedback-release-scope-20261225.md`
- `migrations/019-escalation-review.sql`
- `scripts/admin-summary-readiness.mjs`
- `scripts/admin-summary-readiness.test.mjs`
- `tests/admin-summary-readiness.test.mjs`
- `tests/collection-report-fixture.mjs`

## 排除范围

- artifacts/ 下的截图、测试日志、只读运行快照和本地 PR 正文草稿。
- node_modules、数据库文件、备份、应用外部配置、凭据、令牌、运行日志和 trial 临时入口。
- 其他工作区的历史修改，以及本批未列出的文件。

管理员汇总接入准备脚本、对应测试和说明是本会话此前已完成的历史工作。保留并归档，不代表启用钉钉管理员专用渠道。网站待跟进是当前正式方案。

## 验证与部署

本地审核、325 项完整隔离回归、16 项定向模块导入检查、隔离浏览器回归及差异校验已完成。PR 正文使用本地 artifacts/final-closeout/pr-body.md 更新，不将运行产物纳入提交。

app/public/shell.js 的定时器环境判断已于 2026-12-25 10:26 定点部署。修改后的代码只在浏览器环境创建待跟进角标定时器。正式健康、登录保护、资源散列和恢复补读检查通过，全部 21 个本批应用及迁移文件与正式目录字节一致。

本次远端写入和部署依据用户随后单独给予的明确授权。合并 main 仍需要单独授权，不能把用户页面验收或本清单视作合并授权。
