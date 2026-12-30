import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {supervise,record,retryDelay} from '../scripts/host.mjs';
import {checksum,verifiedDump,checkCluster,verifyMigrations} from '../scripts/backup-to-share.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

function sandbox(t){
  const dir=mkdtempSync(join(tmpdir(),'p12-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('恢复时要求迁移名称和内容与项目一致',async()=>{
  const dir=fileURLToPath(new URL('../migrations/',import.meta.url));
  const rows=readdirSync(dir).filter(n=>/^\d{3}-[a-z-]+\.sql$/.test(n)).sort()
    .map(name=>({name,checksum:checksum(join(dir,name))}));
  const pool={query:async()=>({rows})};
  await verifyMigrations(pool);
  rows[0].checksum='wrong';
  await assert.rejects(verifyMigrations(pool),/迁移历史/);
  rows.pop();
  await assert.rejects(verifyMigrations(pool),/迁移历史/);
});
test('配置路径出错时两个命令都不输出敏感内容或堆栈',t=>{
  const dir=sandbox(t);
  const env={...process.env,VIKINGPM_HOME:join(dir,'fake-private-value'),VIKINGPM_BACKUP_DIR:dir};
  for(const [file,...args] of [['application.mjs','provision'],['backup-to-share.mjs']]){
    const script=fileURLToPath(new URL('../scripts/'+file,import.meta.url));
    const result=spawnSync(process.execPath,[script,...args],{encoding:'utf8',env,windowsHide:true});
    assert.equal(result.status,1);
    assert.match(result.stderr,/未完成/);
    assert.doesNotMatch(result.stdout+result.stderr,/fake-private-value|ENOENT|Error:|\bat +\S+/);
  }
});
test('维护期间不读取应用配置或启动进程，重试次数有上限',async t=>{
  const dir=sandbox(t);
  await supervise(dir);
  assert.deepEqual(readdirSync(dir),[]);
  assert.deepEqual([1,2,3,4,5].map(retryDelay),[60000,120000,300000,null,null]);
});
test('运行日志保留当前文件和最近五份',t=>{
  const dir=sandbox(t),file=join(dir,'host.log');
  for(let i=0;i<10;i++)record(file,'event '+i,1);
  assert.equal(readdirSync(dir).length,6);
  assert.match(readFileSync(file+'.5','utf8'),/event 4/);
  assert.match(readFileSync(file,'utf8'),/event 9/);
});
test('恢复拒绝清单被替换、文件损坏、未完成的备份和错误集群',async t=>{
  const dir=sandbox(t),base='vikingpm-20261230T010000Z-112233';
  const dump=join(dir,base+'.dump'),manifest=join(dir,base+'.json');
  writeFileSync(dump,'fixture');
  const report={sourceDatabase:'vikingpm',restoreDatabaseRetained:false,restoreVerified:true,
    exactSnapshotRowsMatched:true,tables:{schema_migrations:{}},bytes:7,sha256:checksum(dump),backupFile:base+'.dump'};
  writeFileSync(manifest,JSON.stringify(report));
  const hash=checksum(manifest);
  assert.equal(verifiedDump(manifest,hash).dump,dump);
  writeFileSync(dump,'changed');
  assert.throws(()=>verifiedDump(manifest,hash),/备份校验失败/);
  writeFileSync(manifest,JSON.stringify({...report,restoreDatabaseRetained:true}));
  assert.throws(()=>verifiedDump(manifest,hash),/清单未验证/);
  assert.throws(()=>verifiedDump(manifest,checksum(manifest)),/无效的迁移清单/);
  await assert.rejects(checkCluster({query:async()=>({rows:[{data_directory:dir}]})}),/数据库目录不匹配/);
});
