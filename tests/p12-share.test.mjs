import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir,hostname} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {readJson,validateConfig} from '../app/config.mjs';
import {createApplication} from '../app/server.mjs';
import {ready} from '../scripts/host.mjs';
import {runNightly,pruneScheduled} from '../nightly.mjs';
import {existsSync,utimesSync} from 'node:fs';
import {checksum} from '../scripts/backup-to-share.mjs';

const sample=readJson(fileURLToPath(new URL('../app/config.example.json',import.meta.url)));
const config={...sample,host:'192.168.71.3',port:4510,origin:'http://192.168.71.3:4510',
  lan:{sameSubnet24:true,allowHttp:true}};

test('内网限制需显式启用，明文另行选择，监听地址与端口必须匹配',()=>{
  const server=createApplication({},validateConfig(config));
  for(const patch of [{lan:undefined},{lan:{sameSubnet24:true}},{lan:{sameSubnet24:true,allowHttp:'true'}},
    {host:'0.0.0.0'},{port:4511},{host:'192.168.71.4'},{host:'203.0.113.1',origin:'http://203.0.113.1:4510'}]){
    assert.throws(()=>validateConfig({...config,...patch}));
  }
  for(const remoteAddress of ['192.168.71.7','192.168.710.9','192.168.70.1',undefined]){
    let denied=false;
    server.listeners('connection')[0]({remoteAddress,destroy(){denied=true;}});
    assert.equal(denied,remoteAddress!=='192.168.71.7');
  }
});

test('健康检查要求 ready 且拒绝重定向',async t=>{
  let code=200;
  const s=createServer((req,res)=>res.writeHead(code,{Location:'/'}).end('{"status":"ready"}'));
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  t.after(()=>s.close());
  const local={origin:'http://127.0.0.1:'+s.address().port};
  assert.ok(await ready(local));
  code=503;
  assert.equal(await ready(local),false);
  code=302;
  await assert.rejects(ready(local));
});

test('定时备份检查主机、维护标志和恢复报告，失败不回显异常',t=>{
  const dir=mkdtempSync(join(tmpdir(),'p12-night-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const machine=hostname();
  const state=()=>readJson(join(dir,'logs','backup-status.json')).state;
  assert.throws(()=>runNightly(dir,dir,machine+'-other'));
  runNightly(dir,dir,machine,()=>assert.fail());
  for(const name of ['app','logs']) mkdirSync(join(dir,name));
  writeFileSync(join(dir,'app','enabled'),'');
  const report={restoreVerified:true,exactSnapshotRowsMatched:true,restoreDatabaseRetained:false,
    tables:{schema_migrations:{}},tablesVerified:1,bytes:42,sha256:'a'.repeat(64),backupFile:'sample.dump'};
  runNightly(dir,dir,machine.toUpperCase(),()=>JSON.stringify(report));
  assert.equal(state(),'success');
  for(const run of [()=>JSON.stringify({...report,restoreDatabaseRetained:true}),()=>{throw Error('private');}]){
    assert.throws(()=>runNightly(dir,dir,machine,run),/备份未完成/);
    assert.equal(state(),'failed');
  }
});

test('60 天仅清理过期且完整的自动备份和清单',t=>{
  const dir=mkdtempSync(join(tmpdir(),'p12-expire-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const now=Date.UTC(2026,11,30);
  function pair(days,id,scheduledInvocation=true){
    const date=new Date(now-days*86400000);
    const stem='vikingpm-'+date.toISOString().replace(/[-:]|\.000/g,'')+'-00000'+id;
    const backupFile=stem+'.dump',dump=join(dir,backupFile),manifest=join(dir,stem+'.json');
    writeFileSync(dump,'abc');
    writeFileSync(manifest,JSON.stringify({backupFile,sourceDatabase:'vikingpm',restoreDatabaseRetained:false,
      restoreVerified:true,exactSnapshotRowsMatched:true,tables:{schema_migrations:{}},scheduledInvocation,
      bytes:3,sha256:checksum(dump),createdAt:date.toISOString()}));
    for(const f of [dump,manifest])utimesSync(f,date,date);
    return {backupFile,dump,manifest,date};
  }
  const old=pair(61,1),boundary=pair(60,2),manual=pair(100,3,false),current=pair(62,4);
  for (const name of ['app','logs','backup-staging']) mkdirSync(join(dir,name));
  writeFileSync(join(dir,'app','enabled'),'');
  assert.throws(()=>runNightly(dir,dir,hostname(),()=>{throw Error('backup failed');},60));
  assert.ok(existsSync(old.dump) && existsSync(old.manifest));
  assert.equal(pruneScheduled(dir,current.backupFile,now),1);
  for(const p of [old,boundary,manual,current]){
    assert.equal(existsSync(p.dump),p!==old);
    assert.equal(existsSync(p.manifest),p!==old);
  }
  const bad=pair(65,5);
  writeFileSync(bad.dump,'xyz');
  utimesSync(bad.dump,bad.date,bad.date);
  assert.throws(()=>pruneScheduled(dir,current.backupFile,now));
  assert.ok(existsSync(bad.dump)&&existsSync(bad.manifest));
});
