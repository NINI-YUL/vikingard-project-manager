# P12 共用电脑迁移与值守

## 2026-12-30 隔离演练

基线 77afc0c，分支 codex/p12-ops-20261229，未提交。原工作树执行 Node 全套测试 347 项通过，无跳过。两套本机临时 PostgreSQL 数据目录模拟迁移，副本使用 56530 和 43197 端口，全新空业务库完成备份、恢复和逐表核对，第二次恢复被拒绝。未迁移真实业务数据。两个任务均只做了 -WhatIf 预演。

首次发现 Windows 后台数据库持有管道造成约 70 秒等待，调整后冷启动至 ready 约 3.5 秒。向临时副本注入一次退出码 19，最终复测从退出至新进程 ready 用时 62.9 秒，健康检查 200。维护停机实测应用退出码 0。未实际重启电脑，连续三轮退避时间只验证了策略函数。服务账户、共享盘权限、非空跨机迁移与回滚、HTTPS 和长期资源仍需目标机验收。

只交付受版本控制的代码，在目标主机重新安装依赖。不要复制测试目录、原始数据库目录或运行日志。

本步骤供获授权的运维人员执行。只允许一台电脑采集和通知。正式部署、停机、任务安装以及网络变更分别核实授权。先读 docs/security/credential-handling.md。不得复制原始错误、整个配置或密钥。禁止复用 trial、重跑旧库迁移 020 或在恢复库执行 provision。

## 准备

审查后全套测试共 349 项通过。恢复时先校验受保护的本地副本，再比对项目迁移文件和恢复库的迁移记录。所有检查通过后才生成应用配置。Status 以 Ready、Recovering、Paused 和 ManualCheck 表示就绪、恢复中、暂停和需要人工核查。端口冲突按限次策略重试，不结束占用端口的进程。

- 当前旧机继续使用原 Run-Local.ps1 和备份计划。共用电脑不要运行旧 Run-Local.ps1 或 Install-BackupTask.ps1。它们绑定原路径和交互用户。
- 目标 Windows 主机需核实休眠、时区、磁盘、系统更新、共享访问、受信脚本执行与账户权限。项目目录固定到只允许管理员维护的本地位置。用系统级 Node 24、PowerShell 7、兼容源库的 PostgreSQL Windows 工具和项目锁文件安装的依赖。先确认端口 55432 和 4310 空闲。
- 在受限本地数据根目录准备 app、logs、backup-staging、security、runtime/pgsql/bin 和 data/postgres。用新随机管理员口令及 SCRAM 初始化空集群，管理员 vikingpm_admin。只监听 127.0.0.1:55432。将口令文件安全存放于 security/postgres-admin.password。避免在命令、日志和屏幕展示口令。
- 服务账户须可作为批处理作业登录，读取程序、应用配置和必要凭证，写入应用日志、数据库数据和数据库日志。禁止普通用户修改脚本、运行时、启动标志和配置。为备份账户单独授予必要的数据库管理员口令文件读取、备份暂存、状态日志写入及共享盘访问权限，不给服务账户共享盘密码。应用和数据库目前由同一 Windows 账户运行，具备数据目录访问权，须限制该账户交互登录。
- 以下命令从项目根目录执行。示例变量须由运维人员按新机实际情况设置。HomeDir 为本地数据根目录，Account 和 BackupAccount 为专用账户，Share 为受限共享目录 UNC 路径。用 -WhatIf 先预演，再去掉该参数安装。安装不启动应用。备份账户密码仅通过系统凭据窗口交给计划任务。

```powershell
$manage = './scripts/Manage-Host.ps1'
& $manage Install -HomeDir $HomeDir -Account $Account -WhatIf
& $manage InstallBackup -HomeDir $HomeDir -Account $BackupAccount -BackupDir $Share -WhatIf
```

## 备份与切换

1. 在维护窗口暂停用户写入，检查在途同步、通知及备份。经授权停止旧机应用，保留数据库运行。暂缓旧机自启和备份任务。确认旧应用没有监听和后台进程。在旧机用本次更新后的备份工具制作最终备份。旧清单缺少逐表摘要，无法用于 restore-new。
2. 源机设置 VIKINGPM_HOME 和 VIKINGPM_BACKUP_DIR 为已核实的源机数据根目录和共享目录，运行 `node scripts/backup-to-share.mjs`，输出只重定向至受限文件。检查退出码、恢复验证、逐表一致、临时库清理成功。取本地 backup-staging 完成清单的 SHA-256 小写值，经可信途径交给新机。不要从待验副本重新生成信任值。
3. 复制同名 JSON 和 dump 到新机受限目录。启动新机空集群，核对数据目录、端口、角色以及管理员权限。不得存在 vikingpm 库、两个业务角色或应用配置。确认 app/enabled 不存在。Manifest 是完整本地清单路径，TrustedHash 是第 2 步取得的摘要。

```powershell
$env:VIKINGPM_HOME = $HomeDir
node scripts/application.mjs restore-new $Manifest $TrustedHash
```

4. 退出码必须为 0。工具生成新角色和口令，在新库内单事务恢复，逐表比对，检查无登录会话和 OAuth 请求，再开放应用账号连接。失败时保留现场，可能已生成角色、文件或数据库。禁止直接覆盖或删除旧库。核对版本数、工单数、迁移记录、同步游标、业务权限和未决通知。恢复不复制钉钉、TB、证书和外部文件，须独立安全配置。初始登录关闭，配置应用前核实所有外部路径。
5. 保持旧机停写。先在禁用外部集成的配置下验证本机。Start 的 SourceStopped 是人工确认，工具无法跨机探测旧服务。启动标志也会允许备份任务运行。不得在两台机器上同时启用。切换真实配置前先 Stop，再经授权启用，按原规则保留业务角色通知暂停。

```powershell
& $manage Start -HomeDir $HomeDir -SourceStopped
& $manage Status -HomeDir $HomeDir
```

6. 本机访问 http://127.0.0.1:4310/healthz 应为 200 和 ready。匿名访问 /api/versions 应为 401。核查最新成功同步、积压、反馈资格和未知发送。确认新机重新开机无人登录可持续运行，并在北京时间 21:00 实测备份和恢复。当前管理器只接受回环 HTTP。上线内网前须单独完成 HTTPS 与应用 origin、回调、证书、访问控制的适配和跨机验收。
7. 若未产生新业务写入，暂停新机并确认所有写入进程已停，核对通知平台后再恢复旧机。若新机已有写入，先冻结两端、保存最新备份、核对数据差异和已发通知，明确唯一可信数据源后再恢复，避免丢失新数据或重复发送。

## 维护

- Status 报告启用标志、计划任务状态及上次结果。另查健康接口和 logs/host.log。任务运行中不能代表应用就绪。守护程序检查数据库目录中的 PID 文件及回环监听配置。应用异常退出后依次等待 1、2、5 分钟，连续三次健康通过后重置计数。超过上限暂停重试，人工核实后 Stop 再 Start。端口被占用时不终止未知进程。
- host.log 按 1 MiB 轮换，保留五份历史。数据库原生日志应在目标机启用 PostgreSQL 日志收集、轮换和保留策略。备份状态查看 logs/backup-status.json。暂停时定时任务会跳过，必须核对实际成功时间。
- Stop 通过撤销启用标志请求应用退出，保留数据库。等待任务退出并确认应用端口释放。停库前单独检查备份和连接，再经授权对已核对的目标目录执行 pg_ctl fast 停库。卸载任务保留数据库、配置和备份。以下操作按需分别使用。

```powershell
& $manage Stop -HomeDir $HomeDir
& $manage UninstallBackup -HomeDir $HomeDir
& $manage Uninstall -HomeDir $HomeDir
```
