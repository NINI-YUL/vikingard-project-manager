import {existsSync, writeFileSync, readdirSync, lstatSync, unlinkSync, readFileSync} from 'node:fs';
import {verifiedDump} from './scripts/backup-to-share.mjs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join, isAbsolute} from 'node:path';
import {hostname} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';

export function pruneScheduled(dir, current, now=Date.now()) {
  const cutoff=now-60*86400000;
  let removed=0;
  if (!isAbsolute(dir) || /^[\\/]{2}/.test(dir) || lstatSync(dir).isSymbolicLink()) throw Error();
  for (const name of readdirSync(dir)) {
    if (!/^vikingpm-\d{8}T\d{6}Z-[a-f0-9]{6}\.json$/.test(name)) continue;
    const file=join(dir,name);
    const meta=lstatSync(file);
    if (!meta.isFile() || meta.mtimeMs>=cutoff) continue;
    const bytes=readFileSync(file);
    const r=JSON.parse(bytes);
    if (r.scheduledInvocation!==true || r.backupFile===current || !(Date.parse(r.createdAt)<cutoff)) continue;
    const dump=file.slice(0,-5)+'.dump';
    const data=lstatSync(dump);
    if (!data.isFile() || data.mtimeMs>=cutoff) continue;
    verifiedDump(file,createHash('sha256').update(bytes).digest('hex'));
    unlinkSync(dump);
    unlinkSync(file);
    removed++;
  }
  return removed;
}

export function runNightly(home, target, machine, run = execFileSync, retentionDays) {
  if (!machine || machine.toLowerCase() !== hostname().toLowerCase() || !isAbsolute(home) || !isAbsolute(target)) throw Error();
  if (retentionDays!==undefined && retentionDays!==60) throw Error();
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
    let removed=0;
    if (retentionDays===60) {
      if (report.scheduledInvocation!==true || !/^vikingpm-\d{8}T\d{6}Z-[a-f0-9]{6}\.dump$/.test(report.backupFile)) throw Error();
      for (const dir of [join(home,'backup-staging'),target]) removed+=pruneScheduled(dir,report.backupFile);
    }
    status('success',{finishedAt:new Date().toISOString(),removed,backupFile:report.backupFile,
      sha256:report.sha256,bytes:report.bytes,tables:report.tablesVerified});
  } catch {
    status('failed',{finishedAt:new Date().toISOString()});
    throw Error('备份未完成，请检查任务状态');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length===2) {
      const home=fileURLToPath(new URL('../',import.meta.url));
      const options=JSON.parse(readFileSync(join(home,'security','nightly.json'),'utf8').replace(/^\uFEFF/,''));
      runNightly(home,options.target,options.machine,execFileSync,options.retentionDays);
    } else runNightly(...process.argv.slice(2,5));
  }
  catch { process.exitCode=1; }
}
