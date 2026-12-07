# 配置库功能对齐 · D 版独立预览

本次先核对最新总原型 v1 功能，再将配置库及必要关联功能增量合入当前总原型 v2 的副本。差异、冲突处理和验证见 DIFFERENCES.md；来源指纹及合并范围见 merge-report.json。

启动：`node docs/previews/config-aligned-d-20261102/serve.cjs`。

- 配置库：http://127.0.0.1:4218/?page=config
- 规则页：http://127.0.0.1:4218/?page=rules
- 工作单实际时间：http://127.0.0.1:4218/?page=workitem

验证：

```
node --test docs/previews/config-aligned-d-20261102/rules-config-prototype.test.mjs docs/previews/config-aligned-d-20261102/status-mapping-prototype.test.mjs docs/previews/config-aligned-d-20261102/workitem-time-prototype.test.mjs
node docs/previews/config-aligned-d-20261102/verify.cjs
```

新样式位于 config.css 与 aligned.css；config.js 只在配置库处理视觉类和表格滚动包装。功能来自最新 v1，在 index.html 内按增量整合。保留 v2 既有共享样式与脚本，不覆盖此前确认的界面。source-v1.html / source-v2.html 是验证用快照，不是新主入口。

本次仅独立预览，未修改任何总原型、正式产品基线或原测试文件；未提交、未推送。请使用 4218 评审，本目录取代 4217 作为配置库本次评审版本。它不改变尚未确认同步的人力参与度与历史查询预览。
