## 上下文压缩

压缩或交接上下文时，保留以下信息：

1. 当前任务目标和完成标准；
2. 已确认的架构、设计决策及取舍；
3. 已修改文件和关键变化；
4. 当前进度和验证状态；
5. 未完成事项、已知风险和已排除的错误路径。

## 批次交付与交接

每批任务交付或交接前，必须读取 `docs/product/first-release-data-access-and-development-plan-20261112.md` 第 9 节，并在交付回复中主动提供下一批可直接复制的新会话交接提示词。

## 软件版本与发布

新会话先读根目录 HANDOFF.md，核对最新发布记录、标签、候选版本和实际部署状态。软件版本独立于业务迭代。主动维护交接记录，无需用户重复指定编号。

按 V主版本.次版本.修订号 编号。缺陷修复递增修订号，新增功能或优化递增次版本并清零修订号，重大功能或架构升级递增主版本并清零其余两位。同一批使用一个候选号，混合变更按最高级别，发布前核对编号冲突。已发布编号不得复用。

从最新 main 创建独立分支，隔离测试、预览验收、审查后按授权提交。推送、合并和正式部署分别处理。只有明确授权上线后才可备份、部署、验证。记录发布日期、实际提交、差异、验证和回滚依据。失败或回滚时保留原记录并注明实际版本。公开记录须脱敏。

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default mattpocock/skills triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Use the single-context domain documentation layout. See `docs/agents/domain.md`.

## 凭证安全

读取凭证、执行鉴权、处理授权回调或排查相关异常前，必须阅读 `docs/security/credential-handling.md`。先确认函数参数约定；不得输出凭证内容、完整异常或未筛选的鉴权响应。
