import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { readJson } from '../app/config.mjs';
import { poolFor, migrate, digest } from '../app/database.mjs';
import { bootstrap,establishSession,authenticate,changePerson,createIdentity,logout } from '../app/security.mjs';
import { beginLogin,completeLogin } from '../app/dingtalk.mjs';
import { createApplication } from '../app/server.mjs';

test('真实 PostgreSQL：迁移、OAuth、HTTP 权限及并发保护',{skip:!process.env.VIKINGPM_TEST_CONFIG},async t=>{
  const database=readJson(process.env.VIKINGPM_TEST_CONFIG);
  assert.equal(database.database,'vikingpm_p01p02_test');assert.equal(database.host,'127.0.0.1');assert.equal(database.user,'vikingpm_migrator');
  const schema='p02_'+randomBytes(8).toString('hex');assert.match(schema,/^p02_[a-f0-9]{16}$/);
  const setup=poolFor(database);await setup.query('CREATE SCHEMA '+schema);
  const pool=poolFor({...database,options:'-c search_path='+schema});
  const dir=mkdtempSync(join(tmpdir(),'vikingpm-p02-'));writeFileSync(join(dir,'fake.env'),'DINGTALK_CLIENT_ID=FAKE_APP\nDINGTALK_CLIENT_SECRET=FAKE_SECRET');
  let server;
  try{
    await t.test('迁移重复运行不重复建表；篡改迁移记录时失败',async()=>{
      assert.equal(await migrate(pool),20);assert.equal(await migrate(pool),0);
      await pool.query("UPDATE schema_migrations SET checksum='invalid'");await assert.rejects(migrate(pool));
      await pool.query('DELETE FROM schema_migrations');
      // Recover only the checksum in this isolated schema, without re-running DDL.
      const {readFile}=await import('node:fs/promises');const sql=await readFile(new URL('../migrations/001-identity-access.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['001-identity-access.sql',digest(sql)]);
      const sql2=await readFile(new URL('../migrations/002-p-version-source.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['002-p-version-source.sql',digest(sql2)]);
      const sql3=await readFile(new URL('../migrations/003-source-binding.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['003-source-binding.sql',digest(sql3)]);
      const sql4=await readFile(new URL('../migrations/004-persistent-sync.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['004-persistent-sync.sql',digest(sql4)]);
      const sql5=await readFile(new URL('../migrations/005-management-rules.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['005-management-rules.sql',digest(sql5)]);
      const sql6=await readFile(new URL('../migrations/006-function-catalog.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['006-function-catalog.sql',digest(sql6)]);
      const sql7=await readFile(new URL('../migrations/007-calendar-intervals.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1, $2)',['007-calendar-intervals.sql',digest(sql7)]);
      const sql8=await readFile(new URL('../migrations/008-feedback-current.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['008-feedback-current.sql',digest(sql8)]);
      const sql9=await readFile(new URL('../migrations/009-notification-jobs.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['009-notification-jobs.sql',digest(sql9)]);
      const sql10=await readFile(new URL('../migrations/010-actual-time-corrections.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['010-actual-time-corrections.sql',digest(sql10)]);
      const sql11=await readFile(new URL('../migrations/011-manual-deletion.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['011-manual-deletion.sql',digest(sql11)]);
      const sql12=await readFile(new URL('../migrations/012-personnel-position.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['012-personnel-position.sql',digest(sql12)]);
      const sql13=await readFile(new URL('../migrations/013-anomaly-lifecycle.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['013-anomaly-lifecycle.sql',digest(sql13)]);
      const sql14=await readFile(new URL('../migrations/014-discarded-feedback.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['014-discarded-feedback.sql',digest(sql14)]);
      const sql15=await readFile(new URL('../migrations/015-version-lifecycle.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['015-version-lifecycle.sql',digest(sql15)]);
      const sql16=await readFile(new URL('../migrations/016-tb-sync-progress.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['016-tb-sync-progress.sql',digest(sql16)]);
      const sql17=await readFile(new URL('../migrations/017-manual-notifications.sql',import.meta.url),'utf8');
      await pool.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',['017-manual-notifications.sql',digest(sql17)]);
      const sql18=await readFile(new URL('../migrations/018-feedback-collection.sql',import.meta.url),'utf8');
      await pool.query("INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)",['018-feedback-collection.sql',digest(sql18)]);
      const sql19=await readFile(new URL('../migrations/019-escalation-review.sql',import.meta.url),'utf8');
      await pool.query("INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)",['019-escalation-review.sql',digest(sql19)]);
      const sql20=await readFile(new URL('../migrations/020-work-supplements.sql',import.meta.url),'utf8');
      await pool.query("INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)",['020-work-supplements.sql',digest(sql20)]);
      assert.equal(await migrate(pool),0);
    });
    const approval={confirmed:true,corpId:'corp-test',reason:'隔离构造数据测试',people:[{displayName:'owner A',unionId:'owner-a',role:'owner'},{displayName:'owner B',unionId:'owner-b',role:'owner'},{displayName:'viewer',unionId:'viewer',role:'viewer'},{displayName:'admin',unionId:'admin',role:'admin'},{displayName:'none',unionId:'none',role:'none'}]};
    const config={origin:'http://127.0.0.1:4310',loginEnabled:true,dingtalk:{corpId:'corp-test',envPath:join(dir,'fake.env')}};
    await t.test('初始化必须显式核对；未初始化及未启用登录均拒绝',async()=>{
      await assert.rejects(beginLogin(pool,config),{status:503});
      await assert.rejects(bootstrap(pool,{...approval,confirmed:false},'corp-test'));
      await assert.rejects(bootstrap(pool,{...approval,people:[approval.people[2]]},'corp-test'));
      await assert.rejects(bootstrap(pool,approval,'other-corp'));
      await bootstrap(pool,approval,'corp-test');await assert.rejects(bootstrap(pool,approval,'corp-test'),{status:409});
      await assert.rejects(beginLogin(pool,{...config,loginEnabled:false}),{status:503});
    });
    const persons=Object.fromEntries((await pool.query('SELECT p.id,i.union_id FROM people p JOIN identity_mappings i ON i.person_id=p.id')).rows.map(p=>[p.union_id,p.id]));
    const owner=persons['owner-a'], ownerB=persons['owner-b'];
    const session=async unionId=>(await establishSession(pool,{corpId:'corp-test',unionId})).token;
    await t.test('无授权、不同企业、未知映射拒绝；会话只存摘要且退出即时失效',async()=>{
      for(const identity of [{corpId:'corp-test',unionId:'none'},{corpId:'other',unionId:'owner-a'},{corpId:'corp-test',unionId:'unknown'}])await assert.rejects(establishSession(pool,identity),{status:403});
      const token=await session('viewer');assert.equal((await authenticate(pool,token)).role,'viewer');
      assert.equal((await pool.query('SELECT 1 FROM login_sessions WHERE digest=$1',[token])).rowCount,0);
      await logout(pool,token);assert.equal(await authenticate(pool,token),null);
    });
    await t.test('OAuth state 与浏览器绑定、五分钟有效且只能消费一次',async()=>{
      const login=await beginLogin(pool,config);assert.equal(new URL(login.url).searchParams.get('redirect_uri'),config.origin+'/auth/dingtalk/callback');
      const params=new URLSearchParams({state:login.state,authCode:'FAKE_CODE'});
      let calls=0;const resolver=async()=>{calls++;return{corpId:'corp-test',unionId:'viewer'};};
      await assert.rejects(completeLogin(pool,config,params,'wrong',resolver),{status:400});assert.equal(calls,0);
      const result=await completeLogin(pool,config,params,login.state,resolver);assert.equal((await authenticate(pool,result.token)).role,'viewer');
      await assert.rejects(completeLogin(pool,config,params,login.state,resolver),{status:400});assert.equal(calls,1);
      const expired=await beginLogin(pool,config);await pool.query("UPDATE oauth_requests SET expires_at=now()-interval '1 second'");
      await assert.rejects(completeLogin(pool,config,new URLSearchParams({state:expired.state,code:'FAKE'}),expired.state,resolver),{status:400});
      const failed=await beginLogin(pool,config);const failing=new URLSearchParams({state:failed.state,code:'FAKE'});
      await assert.rejects(completeLogin(pool,config,failing,failed.state,async()=>{throw new Error('FAKE_PROVIDER');}));
      await assert.rejects(completeLogin(pool,config,failing,failed.state,resolver),{status:400});
    });
    await t.test('HTTP 逐次鉴权：匿名拒绝、查看者不可写、管理员不可授权、来源和 CSRF 校验',async()=>{
      let failSource=false,sourceCalls=0,lastBinding;
      const source={candidates:[{projectId:'a'.repeat(24),versionIds:['b'.repeat(24)]}],
        getVersion:async(projectId,versionId)=>({projectId,versionId,projectName:'测试项目',versionName:'受控迭代'}),
        read:async binding=>{lastBinding=binding;sourceCalls++;if(failSource)throw new Error('FAKE_PROVIDER_SECRET');return {items:[{sourceTaskId:'http-task',visibleKey:'1',title:'<script>test</script>',typeName:'任务',status:'待处理'}],binding:{organizationId:'test-org',categoryFieldId:'cf-category',functionFieldId:'cf-function',typeNames:{task:'任务'},statusNames:{todo:'待处理'}}};}};
      server=createApplication(pool,config,{source});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));config.origin='http://127.0.0.1:'+server.address().port;
      const request=async(path,token,method='GET',value,headers={})=>{
        const actor=token?await authenticate(pool,token):null;
        return fetch(config.origin+path,{method,redirect:'manual',headers:{...(token?{Cookie:'vpm_session='+token}:{}),...(method!=='GET'?{Origin:config.origin,'x-csrf-token':actor?.csrf ?? '', 'Content-Type':'application/json'}:{}),...headers},...(value?{body:JSON.stringify(value)}:{})});
      };
      const view=await session('viewer'), admin=await session('admin'),own=await session('owner-a');
      assert.equal((await request('/api/status')).status,401);assert.equal((await request('/api/status',view)).status,200);
      assert.equal((await request('/api/access',view)).status,403);
      const enrollment={projectId:'a'.repeat(24),versionId:'b'.repeat(24),ownerId:persons.viewer,reason:'HTTP隔离纳入测试'};
      assert.equal((await request('/api/versions')).status,401);
      assert.equal((await request('/api/versions',view,'POST',enrollment)).status,403);
      assert.equal((await request('/api/version-people',view)).status,403);
      assert.equal((await request('/api/versions',own,'POST',{...enrollment,versionName:'forged'})).status,400);
      const created=await request('/api/versions',admin,'POST',enrollment);assert.equal(created.status,201);
      const version=await created.json();assert.equal(version.owner_id,persons.viewer);assert.equal((await authenticate(pool,view)).role,'viewer');
      const syncPath='/api/versions/'+version.id+'/sync';
      assert.equal((await request('/api/versions',own,'POST',enrollment)).status,201);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM managed_versions')).rows[0].n,1);
      assert.equal((await request(syncPath,view,'POST',{reason:'no permission'})).status,403);assert.equal(sourceCalls,0);
      assert.equal((await request(syncPath,admin,'POST',{reason:'bad csrf'},{'x-csrf-token':'wrong'})).status,403);
      const synced=await request(syncPath,admin,'POST',{reason:'同步测试'});assert.equal(synced.status,200);assert.equal((await synced.json()).status,'succeeded');assert.equal(lastBinding.includeActivities,true);
      assert.equal((await request(syncPath,admin,'POST',{reason:'非法快速同步参数',currentOnly:'yes'})).status,400);
      const current=await request(syncPath,admin,'POST',{reason:'当前事实刷新测试',currentOnly:true});assert.equal(current.status,200);assert.equal((await current.json()).status,'succeeded');assert.equal(lastBinding.includeActivities,false);
      const tasks=await request('/api/versions/'+version.id+'/tasks',view);assert.equal(tasks.status,200);
      assert.equal((await tasks.json()).total,1);
      const historyPath='/api/versions/'+version.id+'/tasks/http-task/history?kind=observations';
      assert.equal((await (await request(historyPath,view)).json()).total,1);
      assert.equal((await request(historyPath)).status,401);
      assert.equal((await request('/api/versions/'+version.id+'/tasks/unknown/history',view)).status,404);
      assert.equal((await request('/api/versions/'+version.id+'/tasks?offset=-1',view)).status,400);
      assert.equal((await request('/api/versions/'+version.id+'/tasks')).status,401);
      failSource=true;
      const failure=await request(syncPath,own,'POST',{reason:'来源故障测试'});assert.equal(failure.status,200);
      const detail=await failure.text();assert.ok(detail.includes('SOURCE_READ_FAILED'));assert.ok(!detail.includes('FAKE_PROVIDER_SECRET'));
      assert.equal((await (await request('/api/versions/'+version.id+'/tasks',view)).json()).total,1);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM source_bindings')).rows[0].n,1);
      const actions=(await pool.query("SELECT action FROM audit_events WHERE action LIKE 'version.%' ORDER BY id")).rows.map(r=>r.action);
      assert.deepEqual(actions,['version.enroll','version.sync.succeeded','version.sync.succeeded','version.sync.failed']);

      for(const token of [view,admin]) assert.equal((await request('/api/access/'+ownerB,token,'PATCH',{role:'none',reason:'test'})).status,403);
      assert.equal((await request('/api/identities/'+persons.viewer,view,'PATCH',{active:false,reason:'test'})).status,403);
      assert.equal((await request('/api/access/'+persons.viewer,own,'PATCH',{role:'viewer',reason:'test'},{Origin:'https://attacker.invalid'})).status,403);
      assert.equal((await request('/api/access/'+persons.viewer,own,'PATCH',{role:'viewer',reason:'test'},{'x-csrf-token':'wrong'})).status,403);
      const badHost=await new Promise((resolve,reject)=>{const req=httpRequest(config.origin+'/api/me',{headers:{Host:'attacker.invalid'}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);req.end();});
      assert.equal(badHost,400);
      const audit=await request('/api/audit',admin);assert.equal(audit.status,200);
      const injection=await request('/api/access/'+persons.viewer,own,'PATCH',{role:'viewer',reason:'test',active:false});assert.equal(injection.status,400);
      const state=await beginLogin(pool,config);
      const callback=await request('/auth/dingtalk/callback?state='+state.state+'&code=FAKE_CODE',null,'GET',null,{Cookie:'vpm_oauth=wrong'});
      assert.equal(callback.status,303);assert.equal(callback.headers.get('location'),'/?login=400');assert.ok(!callback.headers.get('location').includes('FAKE_CODE'));
      config.loginEnabled=false;assert.equal((await request('/api/me',view)).status,401);config.loginEnabled=true;
    });
    await t.test('撤权、停用及解除映射撤销所有旧会话；恢复不会复活旧会话',async()=>{
      for(const [kind,patch,restore] of [['access',{role:'none'},{role:'viewer'}],['identity',{active:false},{active:true}],['identity',{mappingEnabled:false},{mappingEnabled:true}]]){
        const one=await session('viewer'),two=await session('viewer');
        await changePerson(pool,owner,persons.viewer,{...patch,reason:'test revoke'},kind);
        assert.equal(await authenticate(pool,one),null);assert.equal(await authenticate(pool,two),null);
        await changePerson(pool,owner,persons.viewer,{...restore,reason:'test restore'},kind);
        assert.equal(await authenticate(pool,one),null);assert.equal((await authenticate(pool,await session('viewer'))).role,'viewer');
      }
      await assert.rejects(changePerson(pool,persons.admin,ownerB,{role:'viewer',reason:'test'},'access'),{status:403});
      await assert.rejects(changePerson(pool,persons.admin,ownerB,{active:false,reason:'test'},'identity'),{status:403});
      const created=await createIdentity(pool,persons.admin,{displayName:'new',unionId:'new-union',confirmed:true,reason:'test'},'corp-test');assert.equal(created.role,'none');
      await assert.rejects(session('new-union'),{status:403});
    });
    await t.test('并发撤权、降级与解除映射至少保留一名有效所有者；失败不留半条审计',async()=>{
      const mutations=[['access',{role:'none'}],['access',{role:'viewer'}],['identity',{active:false}],['identity',{mappingEnabled:false}]];
      let survivor=owner;
      for(let i=0;i<mutations.length;i++){
        for(const id of [owner,ownerB]){
          await changePerson(pool,survivor,id,{active:true,mappingEnabled:true,reason:'test prepare'},'identity');
          await changePerson(pool,survivor,id,{role:'owner',reason:'test prepare'},'access');
        }
        const a=mutations[i],b=mutations[(i+1)%mutations.length];
        const results=await Promise.allSettled([changePerson(pool,owner,owner,{...a[1],reason:'test parallel'},a[0]),changePerson(pool,ownerB,ownerB,{...b[1],reason:'test parallel'},b[0])]);
        assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1);
        const owners=(await pool.query("SELECT p.id FROM people p JOIN identity_mappings i ON i.person_id=p.id JOIN access_grants g ON g.person_id=p.id WHERE p.active AND i.enabled AND i.confirmed AND g.role='owner'")).rows;assert.equal(owners.length,1);survivor=owners[0].id;
        for(const [kind,patch] of mutations){const count=(await pool.query('SELECT count(*)::int n FROM audit_events')).rows[0].n;
          await assert.rejects(changePerson(pool,survivor,survivor,{...patch,reason:'test last owner'},kind),{status:409});
          assert.equal((await pool.query('SELECT count(*)::int n FROM audit_events')).rows[0].n,count);
        }
      }
    });
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));await pool.end();
    await setup.query('DROP SCHEMA '+schema+' CASCADE');await setup.end();
    // Only remove the unique directory created by this test, never an input path.
    assert.ok(dir.startsWith(join(tmpdir(),'vikingpm-p02-')));rmSync(dir,{recursive:true});
  }
});
