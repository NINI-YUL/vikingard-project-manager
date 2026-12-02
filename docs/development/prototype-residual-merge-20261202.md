# 旧原型工作区剩余资料整合（2026-12-02）

用户授权将旧main工作区未提交的原型和文档改动整合至main。来源目录保持原样，不清理、不移动、不修改暂存状态；本批基于远端main建立独立分支。

## 三方核对结论

来源HEAD为78a6b2f，目标基线为a686df2。以来源HEAD、来源工作副本、最新main逐项三方比较：11个已跟踪修改中，总原型V2的index.html、requirements.css、README.md和saved-manifest.json与main一致；6份产品/领域文档和旧config-dashboard-prototype.html的有效修改已在main中。保留main后续增量后，三方结果与main完全一致，因此不重复覆盖或撤回后续规则。

旧未跟踪V2样式、脚本和主要验证程序在main中已有相同文本。旧表单链接脚本会撤回main的凭证读取安全修复，不合入。消息发送、Webhook实验脚本属于独立集成实验，不属于本批原型/文档整合；依赖、下载、日志和本地配置不纳入。

## 新增资料

- docs/prototypes/history-query-prototype.html
- docs/prototypes/requirement-detail-style-preview.html
- docs/prototypes/version-scope-prototype.html
- docs/prototypes/review-evidence-20261202/：9张历史截图、2份原始验证JSON、来源文件SHA256清单、索引及本次浏览器加载报告。

三份独立HTML及11份历史证据均按原始字节保存。历史资料不作为新的正式视觉/业务基准；正式入口和产品基线保持不变。

## 验证

- 三份HTML内联脚本语法通过；Chrome在1440/1100/390px加载，均有页面内容、无页面JS异常、无水平溢出。仅首页加载与布局检查，未逐一重验历史演示全部操作。
- 现有原型规则/状态/实际时间测试：21项通过，0失败。
- archive-manifest.json逐文件SHA256与来源副本一致；正式total-prototype-v2目录无工作树修改。
- 发现原有saved-manifest.json与当前正式V2部分文件的散列存在既有不一致，换行规范化也不能完全消除。本批未重写历史清单；以Git基线确认正式目录未改动，不宣称旧清单验证全绿。
- 未修改app、数据库、路由或正式产品规则，无需迁移或服务重启。

合并完成后，旧目录仍会显示历史差异：其HEAD和索引尚未同步，这不表示本批整合失败。本轮不在带有其他未提交实验文件的旧目录执行pull/reset/clean。

归档路径通过.gitattributes的-text保留源字节，避免Git换行转换导致归档SHA256校验失败；其他文件和现有迁移规则不变。
