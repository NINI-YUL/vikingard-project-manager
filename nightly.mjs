import {existsSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join, isAbsolute} from 'node:path';
import {hostname} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';

export function runNightly(home, target, machine, run = execFileSync) {
  if (!machine || machine !== hostname() || !isAbsolute(home) || !isAbsolute(target)) throw Error();
  if (!existsSync(join(home,'app','enabled'))) return;
  const startedAt = new Date().toISOString();
  const status = (state, extra={}) => writeFileSync(join(home,'logs','backup-status.json'),
    JSON.stringify({state, startedAt, ...extra}));
  try {
    status('running');
    const script = fileURLToPath(new URL('./scripts/backup-to-share.mjs',import.meta.url));
    const report = JSON.parse(run(process.execPath,[script],{
      env:{...process.env,VIKINGPM_HOME:home,VIKINGPM_BACKUP_DIR:target,VIKINGPM_SCHEDULED_BACKUP:'1'},
      windowsHide:true,stdio:['ignore','pipe','ignore'],encoding:'utf8'
    }));
    if (report.restoreVerified !== true || report.exactSnapshotRowsMatched !== true ||
        report.restoreDatabaseRetained !== false || !report.tables?.schema_migrations ||
        report.tablesVerified !== Object.keys(report.tables).length || !/^[a-f0-9]{64}$/.test(report.sha256) ||
        !Number.isSafeInteger(report.bytes) || report.bytes <= 0) throw Error();
    status('success',{finishedAt:new Date().toISOString(),backupFile:report.backupFile,
      sha256:report.sha256,bytes:report.bytes,tables:report.tablesVerified});
  } catch {
    status('failed',{finishedAt:new Date().toISOString()});
    throw Error('备份未完成，请检查任务状态');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { runNightly(...process.argv.slice(2,5)); }
  catch { process.exitCode=1; }
}
